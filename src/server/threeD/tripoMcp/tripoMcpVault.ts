import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { decryptSecret, encryptSecret } from "../../plugins/pluginBackend.js";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  kvDelete,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../../storage/persistentStore.js";
import {
  TRIPO_MCP_FREE_MONTHLY_CREDITS,
  type StoredTripoMcpConnection,
  type TripoDynamicClientRecord,
  type TripoUsageHistoryEntry,
  type TripoUserSpendingSettings,
} from "./types.js";

const KV_NAMESPACE_CONN = "tripo_mcp_connections";
const KV_NAMESPACE_CLIENT = "tripo_mcp_dcr_clients";
const LOCAL_CONN_FILE = "tripo_mcp_connections.json";
const LOCAL_CLIENT_FILE = "tripo_mcp_dcr_clients.json";
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;
const MAX_HISTORY_ENTRIES = 100;

export const TRIPO_OAUTH_STATE_COOKIE = "adi_tripo_oauth_nonce";

interface PendingTripoOAuthState {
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
  __adiTripoMcpPendingStates?: Map<string, PendingTripoOAuthState>;
  __adiTripoMcpMemoryClients?: Map<string, TripoDynamicClientRecord>;
};

const pendingStates = (g.__adiTripoMcpPendingStates ??= new Map());
const memoryClients = (g.__adiTripoMcpMemoryClients ??= new Map());

function aadForUser(userId: string): string {
  return `tripo-mcp:${userId}`;
}

function getLocalConnFilePath(): string {
  return path.join(getPersistentDataDir(), LOCAL_CONN_FILE);
}

function getLocalClientFilePath(): string {
  return path.join(getPersistentDataDir(), LOCAL_CLIENT_FILE);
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
    // Ignore corrupt local file; callers receive fallback
  }
  return fallback;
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
    preferHdForRealistic: true,
  };
}

export function createTripoOAuthState(
  payload: Omit<PendingTripoOAuthState, "nonceHash" | "expiresAt">
): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString("base64url");
  const nonce = crypto.randomBytes(32).toString("base64url");
  pendingStates.set(state, {
    ...payload,
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeTripoOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): PendingTripoOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;

  const expected = Buffer.from(entry.nonceHash, "utf8");
  const actual = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  return entry;
}

export async function getDynamicClientRecord(
  redirectUri: string,
  issuer: string
): Promise<TripoDynamicClientRecord | null> {
  const key = sha256Hex(`${issuer}|${redirectUri}`);
  const mem = memoryClients.get(key);
  if (mem) return mem;

  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_kv") {
    const rec = await kvGet<TripoDynamicClientRecord>(KV_NAMESPACE_CLIENT, key);
    if (rec && rec.clientId) {
      memoryClients.set(key, rec);
      return rec;
    }
  }

  const localMap = readLocalJson<Record<string, TripoDynamicClientRecord>>(getLocalClientFilePath(), {});
  const local = localMap[key];
  if (local && local.clientId) {
    memoryClients.set(key, local);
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
  memoryClients.set(key, safeRecord);

  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_kv") {
    await kvSet(KV_NAMESPACE_CLIENT, key, safeRecord);
    return;
  }

  await withStoreMutex("tripo_mcp_dcr_local", async () => {
    const file = getLocalClientFilePath();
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
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_kv") {
    const found = await kvGet<StoredTripoMcpConnection>(KV_NAMESPACE_CONN, userId);
    if (found && found.userId === userId) return found;
    return null;
  }

  const localMap = readLocalJson<Record<string, StoredTripoMcpConnection>>(getLocalConnFilePath(), {});
  const found = localMap[userId];
  if (found && found.userId === userId) return found;
  return null;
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

  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_kv") {
    await kvSet(KV_NAMESPACE_CONN, conn.userId, normalized);
    return;
  }

  await withStoreMutex("tripo_mcp_conn_local", async () => {
    const file = getLocalConnFilePath();
    const map = readLocalJson<Record<string, StoredTripoMcpConnection>>(file, {});
    map[conn.userId] = normalized;
    atomicWriteFileSync(file, JSON.stringify(map, null, 2), 0o600);
  });
}

export async function deleteUserTripoConnection(userId: string): Promise<void> {
  if (!userId || userId === "guest") return;
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_kv") {
    await kvDelete(KV_NAMESPACE_CONN, userId);
    return;
  }

  await withStoreMutex("tripo_mcp_conn_local", async () => {
    const file = getLocalConnFilePath();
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

export function getEffectiveMonthlyAllowance(conn?: StoredTripoMcpConnection | null): number {
  return conn?.balance?.monthlyAllowance || TRIPO_MCP_FREE_MONTHLY_CREDITS;
}
