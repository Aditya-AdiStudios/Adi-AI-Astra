import crypto from "node:crypto";
import {
  TRIPO_MCP_FREE_MONTHLY_CREDITS,
  TRIPO_MCP_SERVER_URL,
  type StoredTripoMcpConnection,
  type TripoCreditBalanceInfo,
  type TripoMcpCapabilitySummary,
  type TripoMcpCapabilityTag,
  type TripoMcpToolInfo,
} from "./types.js";
import { refreshTripoAccessToken } from "./tripoMcpOAuth.js";
import {
  decryptTripoToken,
  getUserTripoConnection,
  saveUserTripoConnection,
} from "./tripoMcpVault.js";

interface ActiveTripoSession {
  sessionId?: string;
  protocolVersion: string;
  serverInfo?: Record<string, unknown>;
  connectedAt: number;
}

const g = globalThis as typeof globalThis & {
  __adiTripoMcpSessions?: Map<string, ActiveTripoSession>;
};
const activeSessions = (g.__adiTripoMcpSessions ??= new Map());

function classifyToolTags(tool: {
  name: string;
  description?: string;
  inputSchema?: any;
}): TripoMcpCapabilityTag[] {
  const hay = `${tool.name} ${tool.description || ""}`.toLowerCase();
  const propsText = JSON.stringify(tool.inputSchema?.properties || {}).toLowerCase();
  const combined = `${hay} ${propsText}`;
  const tags = new Set<TripoMcpCapabilityTag>();

  if (/text.?to.?3d|text.?to.?model|generate.*(from|by).*text|prompt.*3d|create.*3d/.test(hay)) {
    tags.add("text_to_3d");
  }
  if (/image.?to.?3d|image.?to.?model|multiview|photo.*3d|picture.*3d/.test(hay)) {
    tags.add("image_to_3d");
  }
  if (/\bhd\b|high.?detail|h3\.5|h3\.1|p2|ultra/.test(combined)) {
    tags.add("hd_model");
  }
  if (/smart.?mesh|low.?poly|retopo|quad/.test(combined)) {
    tags.add("smart_mesh");
  }
  if (/smart.?uv|\buv\b|unwrap/.test(hay)) {
    tags.add("smart_uv");
  }
  if (/textur|pbr|material|restyle|paint/.test(hay)) {
    tags.add("ai_texturing");
  }
  if (/refine|enhance|upscale|repair|remesh/.test(hay)) {
    tags.add("mesh_refinement");
  }
  if (/segment|split|part/.test(hay)) {
    tags.add("segmentation");
  }
  if (/rig(ging)?|skeleton|bone/.test(hay)) {
    tags.add("rigging");
  }
  if (/animat|motion|retarget/.test(hay)) {
    tags.add("animation");
  }
  if (/list.*asset|get.*asset|my.*asset|asset.*list|history|library|recent/.test(hay)) {
    tags.add("asset_list");
  }
  if (/cancel|abort|stop.*task/.test(hay)) {
    tags.add("task_cancel");
  }
  if (/task|status|poll|job|progress/.test(hay)) {
    tags.add("task_monitoring");
  }
  if (/export|convert|format/.test(hay)) {
    tags.add("export");
  }
  if (/download|fetch.*model|get.*url|presign/.test(hay)) {
    tags.add("download");
  }
  if (/credit|balance|billing|quota|usage|wallet|account/.test(hay)) {
    tags.add("billing");
  }
  if (/upload|presign.*put|import/.test(hay)) {
    tags.add("upload");
  }

  if (tags.size === 0) tags.add("other");
  return Array.from(tags);
}

export function buildCapabilitySummary(tools: TripoMcpToolInfo[]): TripoMcpCapabilitySummary {
  const hasTag = (tag: TripoMcpCapabilityTag) => tools.some((t) => t.capabilityTags.includes(tag));

  const exposedModels = new Set<string>();
  const exportFormats = new Set<string>();

  for (const t of tools) {
    const props = t.inputSchema?.properties || {};
    for (const [key, prop] of Object.entries(props)) {
      const k = key.toLowerCase();
      if (Array.isArray(prop?.enum)) {
        if (/model|version|engine|variant|quality/.test(k)) {
          for (const v of prop.enum) {
            if (typeof v === "string" && v.length <= 48) exposedModels.add(v);
          }
        }
        if (/format|export|type/.test(k)) {
          for (const v of prop.enum) {
            const s = String(v).toLowerCase().replace(/^\./, "");
            if (["glb", "gltf", "obj", "fbx", "usdz", "stl", "3mf"].includes(s)) {
              exportFormats.add(s);
            }
          }
        }
      }
      const desc = String(prop?.description || "");
      const modelHits = desc.match(/\b(?:H3\.5(?:\s*Preview)?|H3\.1|v3\.\d+|v2\.\d+|P2(?:\.\d+)?|Turbo)\b/gi);
      if (modelHits) modelHits.forEach((m) => exposedModels.add(m));
    }
    const tDesc = t.description || "";
    const descHits = tDesc.match(/\b(?:H3\.5(?:\s*Preview)?|H3\.1|v3\.\d+|v2\.\d+|P2(?:\.\d+)?|Turbo)\b/gi);
    if (descHits) descHits.forEach((m) => exposedModels.add(m));
  }

  return {
    textTo3D: hasTag("text_to_3d"),
    imageTo3D: hasTag("image_to_3d"),
    hdModel: hasTag("hd_model"),
    smartMesh: hasTag("smart_mesh"),
    smartUv: hasTag("smart_uv"),
    aiTexturing: hasTag("ai_texturing"),
    meshRefinement: hasTag("mesh_refinement"),
    segmentation: hasTag("segmentation"),
    rigging: hasTag("rigging"),
    animation: hasTag("animation"),
    assetList: hasTag("asset_list"),
    taskMonitoring: hasTag("task_monitoring"),
    taskCancel: hasTag("task_cancel"),
    export: hasTag("export"),
    download: hasTag("download"),
    billing: hasTag("billing"),
    upload: hasTag("upload"),
    exposedModels: Array.from(exposedModels).slice(0, 20),
    supportedExportFormats: Array.from(exportFormats),
  };
}

export function clearTripoMcpSession(userId: string): void {
  activeSessions.delete(userId);
}

async function resolveValidAccessToken(
  conn: StoredTripoMcpConnection
): Promise<{ conn: StoredTripoMcpConnection; accessToken: string }> {
  const isExpiringSoon =
    typeof conn.expiresAt === "number" && conn.expiresAt - Date.now() < 60_000;

  if (isExpiringSoon && conn.encryptedRefreshToken) {
    const refreshed = await refreshTripoAccessToken(conn);
    const token = decryptTripoToken(refreshed.userId, refreshed.encryptedAccessToken);
    if (!token) throw new Error("Failed to decrypt refreshed Tripo Studio access token.");
    return { conn: refreshed, accessToken: token };
  }

  const token = decryptTripoToken(conn.userId, conn.encryptedAccessToken);
  if (!token) {
    throw new Error("Tripo Studio credentials could not be decrypted. Please reconnect your account.");
  }
  return { conn, accessToken: token };
}

async function parseMcpResponseBody(res: Response, reqId: string): Promise<any> {
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/event-stream")) {
    const text = await res.text();
    const lines = text.split(/\r?\n/);
    let matched: any = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const candidate = JSON.parse(payload);
        if ("result" in candidate || "error" in candidate) {
          if (candidate.id === undefined || String(candidate.id) === reqId) {
            matched = candidate;
          }
        }
      } catch {
        // Ignore non-JSON SSE heartbeat lines
      }
    }
    if (!matched) {
      throw new Error("Tripo MCP SSE stream did not contain a valid JSON-RPC response.");
    }
    return matched;
  }

  const text = await res.text().catch(() => "");
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON response from Tripo MCP server: ${text.slice(0, 160)}`);
  }
}

export async function sendTripoMcpRpc(params: {
  conn: StoredTripoMcpConnection;
  method: string;
  rpcParams?: Record<string, unknown>;
  isNotification?: boolean;
  timeoutMs?: number;
  allowRefreshRetry?: boolean;
  signal?: AbortSignal;
}): Promise<{ result: any; sessionId?: string; conn: StoredTripoMcpConnection }> {
  let { conn, accessToken } = await resolveValidAccessToken(params.conn);
  const endpoint = conn.mcpServerUrl || TRIPO_MCP_SERVER_URL;
  const reqId = crypto.randomBytes(6).toString("hex");
  const existingSess = activeSessions.get(conn.userId);

  const doPost = async (token: string, sessionId?: string) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    };
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;

    const body = params.isNotification
      ? { jsonrpc: "2.0", method: params.method, params: params.rpcParams || {} }
      : { jsonrpc: "2.0", id: reqId, method: params.method, params: params.rpcParams || {} };

    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), params.timeoutMs ?? 25_000);
    const onAbort = () => ac.abort();
    if (params.signal) {
      if (params.signal.aborted) ac.abort();
      else params.signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      return await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        redirect: "error",
        signal: ac.signal,
      });
    } finally {
      clearTimeout(timeout);
      if (params.signal) params.signal.removeEventListener("abort", onAbort);
    }
  };

  let res = await doPost(accessToken, existingSess?.sessionId);

  // If MCP session expired (404/400 with session error), clear session and re-init once
  if (res.status === 404 && existingSess?.sessionId) {
    activeSessions.delete(conn.userId);
    res = await doPost(accessToken, undefined);
  }

  // On 401, attempt one refresh token renewal before marking expired/revoked
  if (res.status === 401 && params.allowRefreshRetry !== false && conn.encryptedRefreshToken) {
    try {
      conn = await refreshTripoAccessToken(conn);
      const nextToken = decryptTripoToken(conn.userId, conn.encryptedAccessToken);
      if (nextToken) {
        accessToken = nextToken;
        res = await doPost(accessToken, undefined);
      }
    } catch {
      // Refresh error already persisted status
      throw new Error("Tripo Studio authorization expired or was revoked. Please reconnect.");
    }
  }

  if (params.isNotification && (res.status === 202 || res.status === 204 || res.ok)) {
    return { result: undefined, sessionId: res.headers.get("mcp-session-id") || existingSess?.sessionId, conn };
  }

  if (res.status === 401) {
    conn.status = "expired";
    conn.lastError = "Tripo Studio returned 401 Unauthorized. Please reauthorize your account.";
    await saveUserTripoConnection(conn);
    const err: any = new Error(conn.lastError);
    err.statusCode = 401;
    err.code = "TRIPO_MCP_UNAUTHORIZED";
    throw err;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    const err: any = new Error(`Tripo Studio MCP HTTP ${res.status}: ${errText.slice(0, 240)}`);
    err.statusCode = res.status;
    throw err;
  }

  const nextSessionId = res.headers.get("mcp-session-id") || existingSess?.sessionId;
  if (nextSessionId) {
    activeSessions.set(conn.userId, {
      sessionId: nextSessionId,
      protocolVersion: existingSess?.protocolVersion || "2025-03-26",
      serverInfo: existingSess?.serverInfo,
      connectedAt: Date.now(),
    });
  }

  const rpcJson = await parseMcpResponseBody(res, reqId);
  if (rpcJson?.error) {
    const err: any = new Error(
      rpcJson.error.message || JSON.stringify(rpcJson.error)
    );
    err.code = rpcJson.error.code || "TRIPO_MCP_RPC_ERROR";
    throw err;
  }

  return { result: rpcJson?.result, sessionId: nextSessionId, conn };
}

export async function initializeTripoMcpSession(
  conn: StoredTripoMcpConnection
): Promise<{ conn: StoredTripoMcpConnection; sessionId?: string; serverInfo?: any }> {
  const initOut = await sendTripoMcpRpc({
    conn,
    method: "initialize",
    rpcParams: {
      protocolVersion: "2025-03-26",
      capabilities: {
        tools: {},
      },
      clientInfo: {
        name: "Adi AI Astra 3D Ultra",
        version: "1.0.0",
      },
    },
    timeoutMs: 20_000,
  });

  activeSessions.set(conn.userId, {
    sessionId: initOut.sessionId,
    protocolVersion: String(initOut.result?.protocolVersion || "2025-03-26"),
    serverInfo: initOut.result?.serverInfo,
    connectedAt: Date.now(),
  });

  await sendTripoMcpRpc({
    conn: initOut.conn,
    method: "notifications/initialized",
    rpcParams: {},
    isNotification: true,
    timeoutMs: 10_000,
  }).catch(() => {});

  return {
    conn: initOut.conn,
    sessionId: initOut.sessionId,
    serverInfo: initOut.result?.serverInfo,
  };
}

export function extractStructuredMcpContent(toolResult: any): {
  text: string;
  json: any;
  isError: boolean;
} {
  const isError = Boolean(toolResult?.isError);
  const contentArr = Array.isArray(toolResult?.content) ? toolResult.content : [];
  const textParts: string[] = [];
  let parsedJson: any = toolResult?.structuredContent ?? null;

  for (const item of contentArr) {
    if (item?.type === "text" && typeof item.text === "string") {
      textParts.push(item.text);
      if (parsedJson === null) {
        const trimmed = item.text.trim();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            parsedJson = JSON.parse(trimmed);
          } catch {
            // Keep as plain text
          }
        }
      }
    } else if (item?.type === "resource" && item?.resource?.text) {
      textParts.push(String(item.resource.text));
    }
  }

  return {
    text: textParts.join("\n").trim(),
    json: parsedJson,
    isError,
  };
}

function parseBalanceFromMcpPayload(parsed: { text: string; json: any }): TripoCreditBalanceInfo {
  const obj = parsed.json && typeof parsed.json === "object" ? parsed.json : null;
  let available: number | null = null;
  let allowance: number | null = null;
  let planName: string | undefined;

  if (obj) {
    const candidates = [
      obj.balance,
      obj.available_credits,
      obj.availableCredits,
      obj.credits,
      obj.remaining_credits,
      obj.remaining,
      obj.data?.balance,
      obj.data?.credits,
      obj.data?.available_credits,
      obj.wallet?.balance,
    ];
    for (const c of candidates) {
      if (typeof c === "number" && Number.isFinite(c)) {
        available = c;
        break;
      }
      if (typeof c === "string" && /^\d+(\.\d+)?$/.test(c.trim())) {
        available = Number(c.trim());
        break;
      }
    }
    const allowCandidate =
      obj.monthly_allowance ??
      obj.monthlyAllowance ??
      obj.quota ??
      obj.data?.monthly_allowance ??
      obj.data?.quota;
    if (typeof allowCandidate === "number" && Number.isFinite(allowCandidate) && allowCandidate > 0) {
      allowance = allowCandidate;
    }
    const planCandidate = obj.plan ?? obj.plan_name ?? obj.tier ?? obj.data?.plan;
    if (typeof planCandidate === "string" && planCandidate.trim()) {
      planName = planCandidate.trim();
    }
  }

  if (available === null && parsed.text) {
    const m = parsed.text.match(/(?:balance|credits?|remaining)\D{0,18}(\d{1,6}(?:\.\d+)?)/i);
    if (m) available = Number(m[1]);
  }

  return {
    verified: available !== null,
    availableCredits: available,
    monthlyAllowance: allowance,
    referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS,
    planName,
    rawSummary: parsed.text ? parsed.text.slice(0, 240) : undefined,
    fetchedAt: Date.now(),
    source: available !== null ? "mcp_tool" : "unavailable",
  };
}

export async function discoverAndPersistTripoTools(
  conn: StoredTripoMcpConnection
): Promise<StoredTripoMcpConnection> {
  const initRes = await initializeTripoMcpSession(conn);
  const toolsOut = await sendTripoMcpRpc({
    conn: initRes.conn,
    method: "tools/list",
    rpcParams: {},
    timeoutMs: 20_000,
  });

  const rawTools = Array.isArray(toolsOut.result?.tools) ? toolsOut.result.tools : [];
  const discoveredTools: TripoMcpToolInfo[] = rawTools.map((t: any) => ({
    name: String(t.name || ""),
    description: String(t.description || ""),
    inputSchema:
      t.inputSchema && typeof t.inputSchema === "object"
        ? t.inputSchema
        : { type: "object", properties: {} },
    annotations: t.annotations && typeof t.annotations === "object" ? t.annotations : undefined,
    capabilityTags: classifyToolTags({
      name: String(t.name || ""),
      description: String(t.description || ""),
      inputSchema: t.inputSchema,
    }),
  })).filter((t: TripoMcpToolInfo) => Boolean(t.name));

  const capabilities = buildCapabilitySummary(discoveredTools);

  let balance: TripoCreditBalanceInfo = {
    verified: false,
    availableCredits: null,
    monthlyAllowance: null,
    referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS,
    source: "unavailable",
  };

  // Opportunistically call a read-only billing/balance tool if exposed by the account
  const balanceTool = discoveredTools.find(
    (t) =>
      t.capabilityTags.includes("billing") &&
      /(balance|credit|quota|wallet|account|usage)/i.test(t.name) &&
      (!t.inputSchema.required || t.inputSchema.required.length === 0)
  );
  if (balanceTool) {
    try {
      const balCall = await sendTripoMcpRpc({
        conn: toolsOut.conn,
        method: "tools/call",
        rpcParams: { name: balanceTool.name, arguments: {} },
        timeoutMs: 12_000,
      });
      const parsed = extractStructuredMcpContent(balCall.result);
      if (!parsed.isError) {
        balance = parseBalanceFromMcpPayload(parsed);
      }
    } catch {
      // Leave balance honestly marked unavailable if balance tool fails
    }
  }

  const nextConn: StoredTripoMcpConnection = {
    ...toolsOut.conn,
    status: "connected",
    lastVerifiedAt: Date.now(),
    lastError: undefined,
    discoveredTools,
    capabilities,
    balance,
    updatedAt: Date.now(),
  };
  await saveUserTripoConnection(nextConn);
  return nextConn;
}

export async function callTripoMcpToolForUser(
  userId: string,
  toolName: string,
  args: Record<string, unknown>,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<{ raw: any; parsed: { text: string; json: any; isError: boolean }; conn: StoredTripoMcpConnection }> {
  const existing = await getUserTripoConnection(userId);
  if (!existing) {
    const err: any = new Error("Tripo Studio account is not connected.");
    err.statusCode = 401;
    err.code = "TRIPO_MCP_NOT_CONNECTED";
    throw err;
  }

  if (!activeSessions.has(userId)) {
    await initializeTripoMcpSession(existing);
  }

  const out = await sendTripoMcpRpc({
    conn: existing,
    method: "tools/call",
    rpcParams: {
      name: toolName,
      arguments: args,
    },
    timeoutMs: options?.timeoutMs ?? 45_000,
    signal: options?.signal,
  });

  const parsed = extractStructuredMcpContent(out.result);
  return { raw: out.result, parsed, conn: out.conn };
}

/**
 * Rechecks the user's verified Tripo Studio balance using a discovered read-only billing tool.
 * Leaves balance honestly marked unavailable if no billing tool is exposed or if the check fails.
 */
export async function refreshTripoBalanceForUser(
  conn: StoredTripoMcpConnection
): Promise<TripoCreditBalanceInfo> {
  const balanceTool = (conn.discoveredTools || []).find(
    (t) =>
      t.capabilityTags.includes("billing") &&
      /(balance|credit|quota|wallet|account|usage)/i.test(t.name) &&
      (!t.inputSchema.required || t.inputSchema.required.length === 0)
  );
  if (!balanceTool) {
    return conn.balance?.verified
      ? conn.balance
      : {
          verified: false,
          availableCredits: null,
          monthlyAllowance: null,
          referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS,
          source: "unavailable",
        };
  }
  try {
    const out = await callTripoMcpToolForUser(conn.userId, balanceTool.name, {}, { timeoutMs: 10_000 });
    if (!out.parsed.isError) {
      const fresh = parseBalanceFromMcpPayload(out.parsed);
      out.conn.balance = fresh;
      await saveUserTripoConnection(out.conn);
      return fresh;
    }
  } catch {
    // Keep prior status honestly if live recheck fails
  }
  return conn.balance?.verified
    ? conn.balance
    : {
        verified: false,
        availableCredits: null,
        monthlyAllowance: null,
        referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS,
        source: "unavailable",
      };
}

