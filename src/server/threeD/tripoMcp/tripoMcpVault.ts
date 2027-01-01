import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "../../plugins/pluginBackend.js";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  isProductionRuntime,
  kvDelete,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../../storage/persistentStore.js";
import {
  TRIPO_MCP_DEFAULT_MAX_JOB_CREDITS,
  type SignedTripoGenerationPlan,
  type StoredTripoMcpConnection,
  type TripoDynamicClientRecord,
  type TripoUsageHistoryEntry,
  type TripoUserSpendingSettings,
} from "./types.js";

const KV_NAMESPACE_CONN = "tripo_mcp_connections";
const KV_NAMESPACE_CLIENT = "tripo_mcp_dcr_clients";
const KV_NAMESPACE_OAUTH_STATE = "tripo_mcp_oauth_states";
const KV_NAMESPACE_USED_PLANS = "tripo_mcp_used_plans";
const LOCAL_CONN_FILE = "tripo_mcp_connections.json";
const LOCAL_CLIENT_FILE = "tripo_mcp_dcr_clients.json";
const LOCAL_STATE_FILE = "tripo_mcp_oauth_states.json";
const LOCAL_USED_PLANS_FILE = "tripo_mcp_used_plans.json";
const OAUTH_PLUGIN_ID = "tripo-mcp";
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_HISTORY_ENTRIES = 100;

export const TRIPO_OAUTH_STATE_COOKIE = "adi_tripo_oauth_nonce";

export interface PendingTripoOAuthState {
  userId: string;
  nonceHash: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  issuer: string;
  resource: string;
  scopes: string[];
  expiresAt: number;
}

const g = globalThis as typeof globalThis & {
  __adiTripoMcpMemoryClients?: Map<string, TripoDynamicClientRecord>;
  __adiTripoMcpTestSupabase?: SupabaseClient | null;
  __adiTripoMcpTestDevKey?: string | null;
};

function getMemoryClients(): Map<string, TripoDynamicClientRecord> {
  return (g.__adiTripoMcpMemoryClients ??= new Map());
}

/** Test-only helper to clear all in-process caches and simulate a brand-new serverless instance. */
export function resetTripoMcpVaultMemoryCache(): void {
  g.__adiTripoMcpMemoryClients = new Map();
}

/** Test-only helper to inject a mock Supabase admin client for cross-instance & atomic-state tests. */
export function setTripoVaultSupabaseClientForTests(client: SupabaseClient | null): void {
  g.__adiTripoMcpTestSupabase = client;
}

function getEffectiveSupabase(): SupabaseClient | null {
  if (g.__adiTripoMcpTestSupabase !== undefined && g.__adiTripoMcpTestSupabase !== null) {
    return g.__adiTripoMcpTestSupabase;
  }
  return getSupabaseAdminClient();
}

export function isTripoProductionRuntime(): boolean {
  return isProductionRuntime() || process.env.VERCEL === "1";
}

export function isSupabaseServiceRoleConfigured(): boolean {
  if (g.__adiTripoMcpTestSupabase) return true;
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return Boolean(url && serviceKey);
}

export type TripoPersistenceMode = "supabase_tables" | "supabase_kv" | "local_disk" | "unconfigured";

export async function getTripoPersistenceStatus(): Promise<{
  mode: TripoPersistenceMode;
  durable: boolean;
  supabaseServiceRoleConfigured: boolean;
  warning?: string;
}> {
  if (g.__adiTripoMcpTestSupabase) {
    const sb = g.__adiTripoMcpTestSupabase;
    const { error: tblErr } = await sb.from("adi_oauth_states").select("nonce").limit(1);
    if (!tblErr) {
      return {
        mode: "supabase_tables",
        durable: true,
        supabaseServiceRoleConfigured: true,
      };
    }
    const { error: kvErr } = await sb.from("user_settings").select("user_id").limit(1);
    if (!kvErr) {
      return {
        mode: "supabase_kv",
        durable: true,
        supabaseServiceRoleConfigured: true,
        warning: "Using Supabase user_settings KV fallback; run supabase_schema.sql for adi_oauth_states.",
      };
    }
    return {
      mode: "unconfigured",
      durable: false,
      supabaseServiceRoleConfigured: true,
      warning: "Injected Supabase client has neither adi_oauth_states nor user_settings table.",
    };
  }

  const serviceOk = isSupabaseServiceRoleConfigured();
  const detected = await detectPersistentBackendMode();
  if ((detected === "supabase_tables" || detected === "supabase_kv") && serviceOk) {
    return {
      mode: detected,
      durable: true,
      supabaseServiceRoleConfigured: true,
      warning:
        detected === "supabase_kv"
          ? "Using Supabase user_settings KV fallback; apply supabase_schema.sql to enable dedicated adi_oauth_states table."
          : undefined,
    };
  }

  if (isTripoProductionRuntime()) {
    return {
      mode: "unconfigured",
      durable: false,
      supabaseServiceRoleConfigured: serviceOk,
      warning:
        "Tripo Studio MCP requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in production for durable OAuth state and encrypted credential storage.",
    };
  }

  return {
    mode: "local_disk",
    durable: false,
    supabaseServiceRoleConfigured: serviceOk,
    warning: "Development local disk fallback active (non-durable across serverless instances).",
  };
}

async function resolveBackendOrThrow(): Promise<{
  mode: "supabase_tables" | "supabase_kv" | "local_disk";
  sb: SupabaseClient | null;
}> {
  const status = await getTripoPersistenceStatus();
  if (status.mode === "supabase_tables" || status.mode === "supabase_kv") {
    return { mode: status.mode, sb: getEffectiveSupabase() };
  }
  if (isTripoProductionRuntime() || status.mode === "unconfigured") {
    const err: any = new Error(
      status.warning ||
        "Durable Supabase persistence (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) is required for Tripo Studio MCP in production."
    );
    err.statusCode = 503;
    err.code = "TRIPO_STORAGE_UNCONFIGURED";
    throw err;
  }
  return { mode: "local_disk", sb: null };
}

function aadForUser(userId: string): string {
  return `tripo-mcp:${userId}`;
}

function aadForOAuthState(stateKey: string): string {
  return `tripo-oauth-state:${stateKey}`;
}

function getLocalFilePath(name: string): string {
  return path.join(getPersistentDataDir(), name);
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function readLocalJson<T>(filePath: string, fallback: T): T {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      return (parsed ?? fallback) as T;
    }
  } catch {
    // Corrupt local dev file ignored
  }
  return fallback;
}

function getPlanSigningKey(): Buffer {
  const envSecret = (process.env.ADI_VAULT_SECRET || process.env.OAUTH_STATE_SECRET || "").trim();
  if (envSecret.length >= 16) {
    return Buffer.from(
      crypto.hkdfSync(
        "sha256",
        Buffer.from(envSecret, "utf8"),
        Buffer.from("adi-tripo-plan-signing-v1", "utf8"),
        Buffer.from("hmac-sha256", "utf8"),
        32
      )
    );
  }
  if (isTripoProductionRuntime()) {
    const err: any = new Error(
      "ADI_VAULT_SECRET (or OAUTH_STATE_SECRET >= 16 chars) is required in production to sign Tripo generation plans."
    );
    err.statusCode = 503;
    err.code = "TRIPO_SIGNING_SECRET_MISSING";
    throw err;
  }
  const keyFile = getLocalFilePath(".adi_dev_vault.key");
  let devSecret = g.__adiTripoMcpTestDevKey || null;
  if (!devSecret) {
    try {
      if (fs.existsSync(keyFile)) {
        devSecret = fs.readFileSync(keyFile, "utf8").trim();
      }
      if (!devSecret || devSecret.length < 32) {
        devSecret = crypto.randomBytes(32).toString("hex");
        atomicWriteFileSync(keyFile, devSecret, 0o600);
      }
    } catch {
      devSecret = crypto.randomBytes(32).toString("hex");
    }
    g.__adiTripoMcpTestDevKey = devSecret;
  }
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(devSecret, "utf8"),
      Buffer.from("adi-tripo-plan-signing-v1", "utf8"),
      Buffer.from("hmac-sha256", "utf8"),
      32
    )
  );
}

export function encryptTripoToken(userId: string, plainValue: string): string {
  return encryptSecret(plainValue, aadForUser(userId));
}

export function decryptTripoToken(userId: string, cipherText?: string): string | null {
  if (!cipherText) return null;
  try {
    return decryptSecret(cipherText, aadForUser(userId));
  } catch {
    return null;
  }
}

export function defaultSpendingSettings(): TripoUserSpendingSettings {
  return {
    autoApproveEnabled: false,
    autoApproveMaxCredits: 30,
    maxCreditsPerJob: TRIPO_MCP_DEFAULT_MAX_JOB_CREDITS,
    preferHdForRealistic: true,
  };
}

export async function createTripoOAuthState(
  payload: Omit<PendingTripoOAuthState, "nonceHash" | "expiresAt">
): Promise<{ state: string; nonce: string; expiresAt: number }> {
  const { mode, sb } = await resolveBackendOrThrow();
  const now = Date.now();
  const expiresAt = now + STATE_TTL_MS;
  const state = crypto.randomBytes(32).toString("base64url");
  const nonce = crypto.randomBytes(32).toString("base64url");
  const stateKey = sha256Hex(state);
  const nonceHash = sha256Hex(nonce);

  const envelope: PendingTripoOAuthState = {
    ...payload,
    nonceHash,
    expiresAt,
  };
  const encryptedEnvelope = encryptSecret(JSON.stringify(envelope), aadForOAuthState(stateKey));

  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_oauth_states").insert({
      nonce: stateKey,
      user_id: payload.userId,
      plugin_id: OAUTH_PLUGIN_ID,
      redirect_uri: payload.redirectUri,
      code_verifier: encryptedEnvelope,
      state_hmac: nonceHash,
      expires_at: expiresAt,
      consumed_at: null,
      created_at: now,
    });
    if (error) {
      throw new Error(`Failed to persist Tripo OAuth state in Supabase: ${error.message}`);
    }
    return { state, nonce, expiresAt };
  }

  if (sb && mode === "supabase_kv") {
    const compositeKey = `adi-ps:${KV_NAMESPACE_OAUTH_STATE}:${stateKey}`;
    const { error } = await sb.from("user_settings").upsert(
      {
        user_id: compositeKey,
        settings: {
          __adiKv: true,
          ns: KV_NAMESPACE_OAUTH_STATE,
          k: stateKey,
          v: {
            pluginId: OAUTH_PLUGIN_ID,
            encryptedEnvelope,
            stateHmac: nonceHash,
            expiresAt,
            createdAt: now,
          },
        },
        updated_at: new Date(now).toISOString(),
      },
      { onConflict: "user_id" }
    );
    if (error) {
      throw new Error(`Failed to persist Tripo OAuth state in Supabase KV: ${error.message}`);
    }
    return { state, nonce, expiresAt };
  }

  // Dev-only durable local file fallback (so simulated separate instances sharing ADI_PERSISTENT_DATA_DIR work)
  await withStoreMutex("tripo_mcp_oauth_state_local", async () => {
    const file = getLocalFilePath(LOCAL_STATE_FILE);
    const map = readLocalJson<
      Record<string, { encryptedEnvelope: string; stateHmac: string; expiresAt: number }>
    >(file, {});
    for (const [k, v] of Object.entries(map)) {
      if (!v || v.expiresAt <= now) delete map[k];
    }
    map[stateKey] = { encryptedEnvelope, stateHmac: nonceHash, expiresAt };
    atomicWriteFileSync(file, JSON.stringify(map, null, 2), 0o600);
  });

  return { state, nonce, expiresAt };
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Atomically consumes a pending OAuth state across all server instances.
 * Prevents replay attacks even under concurrent callback requests.
 */
export async function consumeTripoOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): Promise<PendingTripoOAuthState | null> {
  if (!incomingState || !cookieNonce) return null;
  const { mode, sb } = await resolveBackendOrThrow();
  const stateKey = sha256Hex(incomingState);
  const actualNonceHash = sha256Hex(cookieNonce);
  const now = Date.now();

  let encryptedEnvelope: string | null = null;
  let storedNonceHash = "";
  let expiresAt = 0;

  if (sb && mode === "supabase_tables") {
    // Atomic row-level conditional update: only ONE caller ever receives the row.
    const { data, error } = await sb
      .from("adi_oauth_states")
      .update({ consumed_at: now })
      .eq("nonce", stateKey)
      .eq("plugin_id", OAUTH_PLUGIN_ID)
      .is("consumed_at", null)
      .gt("expires_at", now)
      .select("code_verifier, state_hmac, expires_at")
      .maybeSingle();
    if (error || !data) return null;
    encryptedEnvelope = typeof data.code_verifier === "string" ? data.code_verifier : null;
    storedNonceHash = typeof data.state_hmac === "string" ? data.state_hmac : "";
    expiresAt = Number(data.expires_at || 0);
  } else if (sb && mode === "supabase_kv") {
    // Atomic delete-and-return: only ONE caller ever receives the deleted row.
    const compositeKey = `adi-ps:${KV_NAMESPACE_OAUTH_STATE}:${stateKey}`;
    const { data, error } = await sb
      .from("user_settings")
      .delete()
      .eq("user_id", compositeKey)
      .select("settings")
      .maybeSingle();
    if (error || !data?.settings) return null;
    const raw = data.settings as any;
    const val = raw && raw.__adiKv === true ? raw.v : raw;
    if (!val || val.pluginId !== OAUTH_PLUGIN_ID) return null;
    encryptedEnvelope = typeof val.encryptedEnvelope === "string" ? val.encryptedEnvelope : null;
    storedNonceHash = typeof val.stateHmac === "string" ? val.stateHmac : "";
    expiresAt = Number(val.expiresAt || 0);
  } else {
    const picked = await withStoreMutex("tripo_mcp_oauth_state_local", async () => {
      const file = getLocalFilePath(LOCAL_STATE_FILE);
      const map = readLocalJson<
        Record<string, { encryptedEnvelope: string; stateHmac: string; expiresAt: number }>
      >(file, {});
      const entry = map[stateKey];
      if (!entry) return null;
      delete map[stateKey];
      atomicWriteFileSync(file, JSON.stringify(map, null, 2), 0o600);
      return entry;
    });
    if (!picked) return null;
    encryptedEnvelope = picked.encryptedEnvelope;
    storedNonceHash = picked.stateHmac;
    expiresAt = picked.expiresAt;
  }

  if (!encryptedEnvelope || !expiresAt || expiresAt <= now) return null;
  if (!constantTimeHexEqual(storedNonceHash, actualNonceHash)) return null;

  try {
    const plain = decryptSecret(encryptedEnvelope, aadForOAuthState(stateKey));
    const parsed = JSON.parse(plain) as PendingTripoOAuthState;
    if (!parsed?.userId || !parsed?.codeVerifier || parsed.expiresAt <= now) return null;
    if (!constantTimeHexEqual(parsed.nonceHash, actualNonceHash)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Signs a backend-authoritative generation plan bound to a single user and exact allowed model prices.
 */
export function signTripoGenerationPlan(plan: SignedTripoGenerationPlan): string {
  const payloadB64 = Buffer.from(JSON.stringify(plan), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getPlanSigningKey())
    .update(payloadB64, "utf8")
    .digest("base64url");
  return `${payloadB64}.${sig}`;
}

export function verifyTripoGenerationPlanToken(
  token: unknown,
  expectedUserId: string
): SignedTripoGenerationPlan | null {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getPlanSigningKey())
    .update(payloadB64, "utf8")
    .digest("base64url");
  if (!constantTimeHexEqual(expectedSig, providedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as SignedTripoGenerationPlan;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.userId !== expectedUserId) return null;
    if (!parsed.planId || typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now()) {
      return null;
    }
    if (!parsed.allowedModels || typeof parsed.allowedModels !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Atomically claims a planId so duplicate clicks or replayed signed plans cannot trigger double spend.
 */
export async function claimTripoPlanIdOnce(
  userId: string,
  planId: string,
  expiresAt: number
): Promise<boolean> {
  const { mode, sb } = await resolveBackendOrThrow();
  const claimKey = sha256Hex(`${userId}|${planId}`);
  const now = Date.now();

  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    const compositeKey = `adi-ps:${KV_NAMESPACE_USED_PLANS}:${claimKey}`;
    // Use INSERT (not upsert) so PostgreSQL unique primary key enforces atomic single-claim.
    const { error } = await sb.from("user_settings").insert({
      user_id: compositeKey,
      settings: {
        __adiKv: true,
        ns: KV_NAMESPACE_USED_PLANS,
        k: claimKey,
        v: { userId, planId, claimedAt: now, expiresAt },
      },
      updated_at: new Date(now).toISOString(),
    });
    if (error) {
      // Unique constraint conflict -> already claimed
      return false;
    }
    return true;
  }

  return await withStoreMutex("tripo_mcp_used_plans_local", async () => {
    const file = getLocalFilePath(LOCAL_USED_PLANS_FILE);
    const map = readLocalJson<Record<string, { expiresAt: number; claimedAt: number }>>(file, {});
    for (const [k, v] of Object.entries(map)) {
      if (!v || v.expiresAt <= now) delete map[k];
    }
    if (map[claimKey]) return false;
    map[claimKey] = { claimedAt: now, expiresAt };
    atomicWriteFileSync(file, JSON.stringify(map, null, 2), 0o600);
    return true;
  });
}

export async function getDynamicClientRecord(
  redirectUri: string,
  issuer: string
): Promise<TripoDynamicClientRecord | null> {
  const key = sha256Hex(`${issuer}|${redirectUri}`);
  const mem = getMemoryClients().get(key);
  if (mem) return mem;

  const { mode, sb } = await resolveBackendOrThrow();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    if (g.__adiTripoMcpTestSupabase) {
      const { data } = await sb
        .from("user_settings")
        .select("settings")
        .eq("user_id", `adi-ps:${KV_NAMESPACE_CLIENT}:${key}`)
        .maybeSingle();
      const raw = data?.settings as any;
      const rec = raw && raw.__adiKv === true ? (raw.v as TripoDynamicClientRecord) : (raw as TripoDynamicClientRecord);
      if (rec && rec.clientId) {
        getMemoryClients().set(key, rec);
        return rec;
      }
      return null;
    }
    const rec = await kvGet<TripoDynamicClientRecord>(KV_NAMESPACE_CLIENT, key);
    if (rec && rec.clientId) {
      getMemoryClients().set(key, rec);
      return rec;
    }
    return null;
  }

  const localMap = readLocalJson<Record<string, TripoDynamicClientRecord>>(
    getLocalFilePath(LOCAL_CLIENT_FILE),
    {}
  );
  const local = localMap[key];
  if (local && local.clientId) {
    getMemoryClients().set(key, local);
    return local;
  }
  return null;
}

export async function saveDynamicClientRecord(record: TripoDynamicClientRecord): Promise<void> {
  const key = sha256Hex(`${record.issuer}|${record.redirectUri}`);
  const safeRecord: TripoDynamicClientRecord = {
    ...record,
    clientSecret: record.clientSecret ? encryptSecret(record.clientSecret, `tripo-dcr:${key}`) : undefined,
  };
  getMemoryClients().set(key, safeRecord);

  const { mode, sb } = await resolveBackendOrThrow();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    if (g.__adiTripoMcpTestSupabase) {
      const { error } = await sb.from("user_settings").upsert(
        {
          user_id: `adi-ps:${KV_NAMESPACE_CLIENT}:${key}`,
          settings: { __adiKv: true, ns: KV_NAMESPACE_CLIENT, k: key, v: safeRecord },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
      if (error) throw new Error(`Failed to persist Tripo DCR client: ${error.message}`);
      return;
    }
    await kvSet(KV_NAMESPACE_CLIENT, key, safeRecord);
    return;
  }

  await withStoreMutex("tripo_mcp_dcr_local", async () => {
    const file = getLocalFilePath(LOCAL_CLIENT_FILE);
    const map = readLocalJson<Record<string, TripoDynamicClientRecord>>(file, {});
    map[key] = safeRecord;
    atomicWriteFileSync(file, JSON.stringify(map, null, 2), 0o600);
  });
}

export function decryptDynamicClientSecret(record: TripoDynamicClientRecord): string | undefined {
  if (!record.clientSecret) return undefined;
  if (!record.clientSecret.startsWith("v2:")) return record.clientSecret;
  const key = sha256Hex(`${record.issuer}|${record.redirectUri}`);
  try {
    return decryptSecret(record.clientSecret, `tripo-dcr:${key}`);
  } catch {
    return undefined;
  }
}

export async function getUserTripoConnection(
  userId: string
): Promise<StoredTripoMcpConnection | null> {
  if (!userId || userId === "guest") return null;
  const { mode, sb } = await resolveBackendOrThrow();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    if (g.__adiTripoMcpTestSupabase) {
      const { data } = await sb
        .from("user_settings")
        .select("settings")
        .eq("user_id", `adi-ps:${KV_NAMESPACE_CONN}:${userId}`)
        .maybeSingle();
      const raw = data?.settings as any;
      const found = raw && raw.__adiKv === true ? (raw.v as StoredTripoMcpConnection) : (raw as StoredTripoMcpConnection);
      return found && found.userId === userId ? found : null;
    }
    const found = await kvGet<StoredTripoMcpConnection>(KV_NAMESPACE_CONN, userId);
    return found && found.userId === userId ? found : null;
  }

  const localMap = readLocalJson<Record<string, StoredTripoMcpConnection>>(
    getLocalFilePath(LOCAL_CONN_FILE),
    {}
  );
  const found = localMap[userId];
  return found && found.userId === userId ? found : null;
}

export async function saveUserTripoConnection(conn: StoredTripoMcpConnection): Promise<void> {
  if (!conn.userId || conn.userId === "guest") {
    throw new Error("Authenticated user is required to store Tripo Studio credentials.");
  }
  const normalized: StoredTripoMcpConnection = {
    ...conn,
    usageHistory: (conn.usageHistory || []).slice(0, MAX_HISTORY_ENTRIES),
    updatedAt: Date.now(),
  };

  const { mode, sb } = await resolveBackendOrThrow();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    if (g.__adiTripoMcpTestSupabase) {
      const { error } = await sb.from("user_settings").upsert(
        {
          user_id: `adi-ps:${KV_NAMESPACE_CONN}:${conn.userId}`,
          settings: { __adiKv: true, ns: KV_NAMESPACE_CONN, k: conn.userId, v: normalized },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
      if (error) throw new Error(`Failed to persist Tripo connection: ${error.message}`);
      return;
    }
    await kvSet(KV_NAMESPACE_CONN, conn.userId, normalized);
    return;
  }

  await withStoreMutex("tripo_mcp_conn_local", async () => {
    const file = getLocalFilePath(LOCAL_CONN_FILE);
    const map = readLocalJson<Record<string, StoredTripoMcpConnection>>(file, {});
    map[conn.userId] = normalized;
    atomicWriteFileSync(file, JSON.stringify(map, null, 2), 0o600);
  });
}

export async function deleteUserTripoConnection(userId: string): Promise<void> {
  if (!userId || userId === "guest") return;
  const { mode, sb } = await resolveBackendOrThrow();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    if (g.__adiTripoMcpTestSupabase) {
      await sb
        .from("user_settings")
        .delete()
        .eq("user_id", `adi-ps:${KV_NAMESPACE_CONN}:${userId}`);
      return;
    }
    await kvDelete(KV_NAMESPACE_CONN, userId);
    return;
  }

  await withStoreMutex("tripo_mcp_conn_local", async () => {
    const file = getLocalFilePath(LOCAL_CONN_FILE);
    const map = readLocalJson<Record<string, StoredTripoMcpConnection>>(file, {});
    delete map[userId];
    atomicWriteFileSync(file, JSON.stringify(map, null, 2), 0o600);
  });
}

export async function recordTripoUsageEntry(
  userId: string,
  entry: TripoUsageHistoryEntry
): Promise<TripoUsageHistoryEntry[]> {
  const conn = await getUserTripoConnection(userId);
  if (!conn) return [];
  const next = [entry, ...(conn.usageHistory || []).filter((h) => h.id !== entry.id)].slice(
    0,
    MAX_HISTORY_ENTRIES
  );
  conn.usageHistory = next;
  await saveUserTripoConnection(conn);
  return next;
}

export async function updateTripoUsageEntry(
  userId: string,
  taskIdOrId: string,
  patch: Partial<TripoUsageHistoryEntry>
): Promise<TripoUsageHistoryEntry | null> {
  const conn = await getUserTripoConnection(userId);
  if (!conn) return null;
  const list = [...(conn.usageHistory || [])];
  const idx = list.findIndex((h) => h.id === taskIdOrId || h.taskId === taskIdOrId);
  if (idx === -1) return null;
  const updated: TripoUsageHistoryEntry = {
    ...list[idx],
    ...patch,
    updatedAt: Date.now(),
  };
  list[idx] = updated;
  conn.usageHistory = list;
  await saveUserTripoConnection(conn);
  return updated;
}

export function computeMonthlyCreditsUsed(history: TripoUsageHistoryEntry[]): number {
  const now = new Date();
  const monthStart = new Date(now.getUTCFullYear(), now.getUTCMonth(), 1).getTime();
  return history
    .filter((entry) => entry.createdAt >= monthStart && entry.status !== "cancelled")
    .filter((entry) => !(entry.status === "failed" && entry.refundConfirmed))
    .reduce((sum, entry) => sum + (Number(entry.actualCredits ?? entry.estimatedCredits) || 0), 0);
}

/** Returns verified allowance ONLY if confirmed by Tripo; otherwise null. */
export function getVerifiedMonthlyAllowance(conn?: StoredTripoMcpConnection | null): number | null {
  if (!conn?.balance?.verified) return null;
  const v = conn.balance.monthlyAllowance;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

export function getEffectiveMonthlyAllowance(conn?: StoredTripoMcpConnection | null): number | null {
  return getVerifiedMonthlyAllowance(conn);
}
