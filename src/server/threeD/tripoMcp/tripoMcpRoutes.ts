import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { authAdmin } from "../../core/firebaseAdmin.js";
import { checkUserRateLimit, resolveCallerIdentity } from "../../security/firebaseAuth.js";
import {
  assertSafeExternalAssetUrl,
  inferFormatFromUrlOrContentType,
  validateThreeDBinary,
} from "../meshValidation.js";
import {
  getStored3DModelById,
  saveGenerated3DModel,
  updateUser3DModelTelemetry,
} from "../threeDStorage.js";
import type { ToolExecutionStep } from "../types.js";
import { runAstraDeepReasoningPlanner } from "./astraDeepReasoning.js";
import {
  buildArgumentsForDiscoveredTool,
  buildTripoModelOptions,
  extractDownloadUrlFromMcpResult,
  extractTaskIdFromMcpResult,
  findAssetListTool,
  findDownloadOrExportTool,
  findEstimateTool,
  findGenerationTool,
  findTaskCancelTool,
  findTaskStatusTool,
  inspectTripoToolInputCapabilities,
  resolveAuthoritativeModelCost,
  type LiveMcpCostQuote,
} from "./tripoCreditManager.js";
import {
  callTripoMcpToolForUser,
  clearTripoMcpSession,
  discoverAndPersistTripoTools,
  refreshTripoBalanceForUser,
} from "./tripoMcpClient.js";
import {
  buildTripoAuthorizeUrl,
  discoverTripoOAuthMetadata,
  ensureTripoDynamicClient,
  exchangeTripoAuthCode,
  generatePkcePair,
  getTripoOAuthCallbackUrl,
  parseCookieHeader,
  refreshTripoAccessToken,
  renderTripoOAuthCallbackHtml,
  revokeTripoTokens,
  selectSupportedScopes,
} from "./tripoMcpOAuth.js";
import {
  TRIPO_OAUTH_STATE_COOKIE,
  claimTripoPlanIdOnce,
  computeMonthlyCreditsUsed,
  consumeTripoOAuthState,
  createTripoOAuthState,
  defaultSpendingSettings,
  deleteUserTripoConnection,
  encryptTripoToken,
  getTripoPersistenceStatus,
  getUserTripoConnection,
  recordTripoUsageEntry,
  saveUserTripoConnection,
  signTripoGenerationPlan,
  updateTripoUsageEntry,
  verifyTripoGenerationPlanToken,
} from "./tripoMcpVault.js";
import { inspectTripoGeneratedModel } from "./tripoVisualInspector.js";
import {
  TRIPO_MCP_AUTH_RENEWAL_MS,
  TRIPO_MCP_DEFAULT_MAX_JOB_CREDITS,
  TRIPO_MCP_FREE_MONTHLY_CREDITS_REFERENCE,
  TRIPO_MCP_SERVER_URL,
  type PublicTripoMcpStatus,
  type SignedTripoGenerationPlan,
  type StoredTripoMcpConnection,
  type TripoMcpCapabilitySummary,
} from "./types.js";

const EMPTY_CAPABILITIES: TripoMcpCapabilitySummary = {
  textTo3D: false,
  imageTo3D: false,
  hdModel: false,
  smartMesh: false,
  smartUv: false,
  aiTexturing: false,
  meshRefinement: false,
  segmentation: false,
  rigging: false,
  animation: false,
  assetList: false,
  taskMonitoring: false,
  taskCancel: false,
  export: false,
  download: false,
  billing: false,
  upload: false,
  exposedModels: [],
  supportedExportFormats: [],
};

const CALLBACK_COOKIE_PATH = "/api/3d/tripo-mcp/oauth/callback";
const MAX_MODEL_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const PLAN_TTL_MS = 10 * 60 * 1000;

export interface TripoMcpRouteOptions {
  /** Strictly for isolated automated tests; production always uses Firebase Admin token verification. */
  testAuthResolver?: (req: Request) => Promise<string | null>;
}

function buildSetStateCookieHeader(nonce: string): string {
  return `${TRIPO_OAUTH_STATE_COOKIE}=${encodeURIComponent(nonce)}; Path=${CALLBACK_COOKIE_PATH}; HttpOnly; Secure; SameSite=None; Max-Age=600`;
}

function buildClearStateCookieHeader(): string {
  return `${TRIPO_OAUTH_STATE_COOKIE}=; Path=${CALLBACK_COOKIE_PATH}; HttpOnly; Secure; SameSite=None; Max-Age=0`;
}

function toPublicStatus(
  conn: StoredTripoMcpConnection | null,
  persistence?: { mode: string; durable: boolean }
): PublicTripoMcpStatus {
  const callbackUrl = getTripoOAuthCallbackUrl();
  if (!conn) {
    return {
      connected: false,
      status: "disconnected",
      mcpServerUrl: TRIPO_MCP_SERVER_URL,
      callbackUrl,
      scopes: [],
      needsRenewal: false,
      toolsCount: 0,
      tools: [],
      capabilities: EMPTY_CAPABILITIES,
      balance: {
        verified: false,
        availableCredits: null,
        monthlyAllowance: null,
        referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS_REFERENCE,
        source: "unavailable",
      },
      monthlyUsedEstimate: 0,
      settings: defaultSpendingSettings(),
      recentTasks: [],
      monthlyHistory: [],
      requiresReauth: false,
      persistenceMode: persistence?.mode,
      persistenceReady: persistence?.durable,
    };
  }

  const now = Date.now();
  const msRemaining = (conn.renewalDueAt || conn.authorizedAt + TRIPO_MCP_AUTH_RENEWAL_MS) - now;
  const expiresInDays = Math.max(0, Math.ceil(msRemaining / (24 * 60 * 60 * 1000)));
  const needsRenewal = msRemaining <= 5 * 24 * 60 * 60 * 1000;
  const monthStart = new Date(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1).getTime();
  const history = conn.usageHistory || [];
  const monthlyHistory = history.filter((h) => h.createdAt >= monthStart);

  return {
    connected: conn.status === "connected",
    status: conn.status,
    mcpServerUrl: conn.mcpServerUrl || TRIPO_MCP_SERVER_URL,
    callbackUrl,
    scopes: conn.scopes || [],
    authorizedAt: conn.authorizedAt,
    renewalDueAt: conn.renewalDueAt,
    expiresInDays,
    needsRenewal,
    lastVerifiedAt: conn.lastVerifiedAt,
    lastError: conn.lastError,
    accountLabel: conn.accountLabel,
    toolsCount: (conn.discoveredTools || []).length,
    tools: (conn.discoveredTools || []).map((t) => ({
      name: t.name,
      description: t.description,
      capabilityTags: t.capabilityTags,
      inputSchema: t.inputSchema,
    })),
    capabilities: conn.capabilities || EMPTY_CAPABILITIES,
    balance: conn.balance || {
      verified: false,
      availableCredits: null,
      monthlyAllowance: null,
      referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS_REFERENCE,
      source: "unavailable",
    },
    monthlyUsedEstimate: computeMonthlyCreditsUsed(history),
    settings: {
      ...defaultSpendingSettings(),
      ...(conn.settings || {}),
    },
    recentTasks: history.slice(0, 15),
    monthlyHistory,
    requiresReauth: conn.status === "expired" || conn.status === "revoked",
    persistenceMode: persistence?.mode,
    persistenceReady: persistence?.durable,
  };
}

async function resolveAuthedUser(
  req: Request,
  res: Response,
  opts?: TripoMcpRouteOptions
): Promise<string | null> {
  if (opts?.testAuthResolver) {
    const uid = await opts.testAuthResolver(req);
    if (!uid || uid === "guest") {
      res.status(401).json({
        error: "Please sign in to Adi AI to connect and use your personal Tripo Studio account.",
        code: "AUTH_REQUIRED",
      });
      return null;
    }
    return uid;
  }
  const caller = await resolveCallerIdentity(req, authAdmin);
  if (!caller.isAuthenticated || !caller.userId || caller.userId === "guest") {
    res.status(401).json({
      error: "Please sign in to Adi AI to connect and use your personal Tripo Studio account.",
      code: "AUTH_REQUIRED",
    });
    return null;
  }
  return caller.userId;
}

async function probeLiveMcpEstimates(
  userId: string,
  conn: StoredTripoMcpConnection,
  mode: string
): Promise<Record<string, LiveMcpCostQuote>> {
  const quotes: Record<string, LiveMcpCostQuote> = {};
  const estTool = findEstimateTool(conn.discoveredTools || []);
  if (!estTool) return quotes;

  const models =
    conn.capabilities?.exposedModels?.length > 0
      ? conn.capabilities.exposedModels.slice(0, 6)
      : ["default-mcp-model"];

  for (const modelId of models) {
    try {
      const args = buildArgumentsForDiscoveredTool(estTool, {
        model: modelId === "default-mcp-model" ? undefined : modelId,
        prompt: "estimate",
        texture: true,
      });
      const res = await callTripoMcpToolForUser(userId, estTool.name, args, { timeoutMs: 8_000 });
      if (res.parsed.isError) continue;
      const obj = res.parsed.json;
      const rawCredits =
        obj?.estimated_credits ??
        obj?.estimatedCredits ??
        obj?.credits ??
        obj?.cost ??
        obj?.data?.credits ??
        obj?.data?.cost;
      if (typeof rawCredits === "number" && Number.isFinite(rawCredits) && rawCredits >= 0) {
        quotes[modelId] = {
          credits: Math.round(rawCredits),
          timestamp: new Date().toISOString(),
          note: `Live credit estimate returned by Tripo MCP tool "${estTool.name}" (mode: ${mode}).`,
        };
      }
    } catch {
      // Leave model to fall back cleanly to policy_reference
    }
  }
  return quotes;
}

async function downloadAndStoreTripoAsset(params: {
  userId: string;
  assetUrl: string;
  title: string;
  prompt: string;
  enhancedPrompt: string;
  modelSelected?: string;
  generationMode: string;
  mcpToolExecuted: string;
  downloadToolExecuted?: string;
  estimatedCredits?: number;
  costSource?: "mcp_live_estimate" | "policy_reference";
  mode: "text-to-3d" | "image-to-3d" | "high-detail-3d";
  contentTypeHint?: string;
}) {
  const safeUrl = assertSafeExternalAssetUrl(params.assetUrl);
  const dlStart = Date.now();
  const res = await fetch(safeUrl.toString(), {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(`Failed to download completed Tripo 3D model (HTTP ${res.status}).`);
  }
  const contentLen = Number(res.headers.get("content-length") || "0");
  if (contentLen > MAX_MODEL_DOWNLOAD_BYTES) {
    throw new Error("Downloaded 3D model exceeds maximum allowed size (100 MB).");
  }
  const arrayBuf = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  if (buffer.length > MAX_MODEL_DOWNLOAD_BYTES) {
    throw new Error("Downloaded 3D model exceeds maximum allowed size (100 MB).");
  }
  const inferredFormat = inferFormatFromUrlOrContentType(
    safeUrl.toString(),
    res.headers.get("content-type") || params.contentTypeHint || "",
    "glb"
  );
  const validation = validateThreeDBinary(buffer, inferredFormat);
  if (!validation.valid) {
    throw new Error(validation.reason || "Tripo returned an invalid 3D model file.");
  }

  const toolsExecuted: ToolExecutionStep[] = [
    {
      tool: "astra_3d_planner",
      label: "Tripo Studio MCP Generation",
      status: "completed",
      detail: `Tripo MCP tool executed: ${params.mcpToolExecuted} (mode=${params.generationMode}, model=${params.modelSelected || "default"})`,
      durationMs: 0,
    },
    {
      tool: "astra_mesh_inspector",
      label: "Binary Mesh Validation",
      status: "completed",
      detail: `Binary validated: format=${validation.format}, meshes=${validation.meshCount ?? "unknown"}, vertices=${validation.vertexCount ?? "unknown"}, hasTextures=${Boolean(validation.hasTextures)}`,
      durationMs: Math.max(1, Date.now() - dlStart),
    },
  ];
  if (params.downloadToolExecuted) {
    toolsExecuted.splice(1, 0, {
      tool: "astra_export_studio",
      label: "Tripo Asset Download",
      status: "completed",
      detail: `Download tool executed: ${params.downloadToolExecuted}`,
      durationMs: 0,
    });
  }

  const costLabel =
    typeof params.estimatedCredits === "number"
      ? `${params.estimatedCredits} Tripo Studio Account Credits (${
          params.costSource === "mcp_live_estimate" ? "live MCP estimate" : "policy reference"
        })`
      : "Tripo Studio Account Credits (user-authorized)";

  return await saveGenerated3DModel({
    userId: params.userId,
    title: params.title.slice(0, 80) || "Tripo Studio Asset",
    prompt: params.prompt,
    enhancedPrompt: params.enhancedPrompt,
    provider: "tripo-mcp",
    modelId: params.modelSelected || "tripo-studio-mcp",
    quality: "ultra",
    mode: params.mode,
    format: validation.format,
    meshBuffer: buffer,
    vertexCount: validation.vertexCount,
    pipelineTelemetry: {
      selectedMethod: "gemini-tripo",
      costTier: "user-account-credits",
      costEstimateLabel: costLabel,
      routingReason: `Generated using the user's connected Tripo Studio MCP account via tool "${params.mcpToolExecuted}" (mode: ${params.generationMode}, model: ${params.modelSelected || "default"}).`,
      toolsExecuted,
      correctionAttempts: 0,
      maxCorrectionAttempts: 0,
      blenderScriptGenerated: false,
      blenderExecutedNatively: false,
      textureGenerationMode: validation.hasTextures ? "cloud-baked" : "none",
      exportFormatsReady: [validation.format],
      // Strictly false until real Gemini Vision visual inspection runs after download/render.
      inspectionPassed: false,
      semanticValidationPassed: false,
      semanticScore: 0,
      componentCount: validation.meshCount ?? 0,
      requestedProvider: "tripo-mcp",
      actualProvider: `Tripo Studio MCP (${params.mcpToolExecuted})`,
      modelId: params.modelSelected || "tripo-studio-mcp",
      qaStageStatus: "semantic_qa_unverified",
      visionVerified: false,
      technicalValidationPassed: true,
    },
  });
}

export function createTripoMcpRoutes(options?: TripoMcpRouteOptions): Router {
  const router = Router();

  // Read-only live metadata discovery probe (never exposes secrets)
  router.get("/api/3d/tripo-mcp/discovery", async (_req, res) => {
    try {
      const [discovery, persistence] = await Promise.all([
        discoverTripoOAuthMetadata(),
        getTripoPersistenceStatus(),
      ]);
      return res.json({
        ok: true,
        mcpServerUrl: discovery.mcpServerUrl,
        resource: discovery.resource,
        issuer: discovery.authServerMetadata.issuer,
        supportsDcr: Boolean(discovery.authServerMetadata.registration_endpoint),
        supportsPkceS256: Boolean(
          discovery.authServerMetadata.code_challenge_methods_supported?.includes("S256")
        ),
        supportsRefresh: Boolean(
          discovery.authServerMetadata.grant_types_supported?.includes("refresh_token")
        ),
        supportsRevocation: Boolean(discovery.authServerMetadata.revocation_endpoint),
        callbackUrl: getTripoOAuthCallbackUrl(),
        scopes: selectSupportedScopes(discovery),
        persistenceMode: persistence.mode,
        persistenceDurable: persistence.durable,
      });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        error: err?.message || "Could not discover Tripo Studio MCP OAuth metadata.",
      });
    }
  });

  router.get("/api/3d/tripo-mcp/status", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    try {
      const persistence = await getTripoPersistenceStatus();
      if (persistence.mode === "unconfigured") {
        return res.status(503).json({
          error: persistence.warning || "Durable Supabase storage is not configured.",
          code: "TRIPO_STORAGE_UNCONFIGURED",
          persistenceMode: persistence.mode,
          persistenceReady: false,
        });
      }
      const conn = await getUserTripoConnection(userId);
      return res.json(toPublicStatus(conn, persistence));
    } catch (err: any) {
      return res
        .status(err?.statusCode || 500)
        .json({ error: err?.message || "Failed to load Tripo Studio status.", code: err?.code });
    }
  });

  // Start OAuth 2.1 Authorization Code + PKCE + Dynamic Client Registration flow
  router.post("/api/3d/tripo-mcp/oauth/start", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;

    const rl = checkUserRateLimit(`tripo-mcp-oauth:${userId}`, 10, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ error: "Too many authorization attempts. Please wait a moment." });
    }

    try {
      const persistence = await getTripoPersistenceStatus();
      if (persistence.mode === "unconfigured") {
        return res.status(503).json({
          error: persistence.warning || "Durable Supabase storage is not configured.",
          code: "TRIPO_STORAGE_UNCONFIGURED",
        });
      }

      const discovery = await discoverTripoOAuthMetadata();
      const redirectUri = getTripoOAuthCallbackUrl();
      const client = await ensureTripoDynamicClient(discovery, redirectUri);
      const scopes = selectSupportedScopes(discovery);
      const { codeVerifier, codeChallenge } = generatePkcePair();

      const { state, nonce } = await createTripoOAuthState({
        userId,
        codeVerifier,
        redirectUri,
        clientId: client.clientId,
        clientSecret: client.clientSecret,
        tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
        issuer: discovery.authServerMetadata.issuer,
        resource: discovery.resource,
        scopes,
      });

      const authorizeUrl = buildTripoAuthorizeUrl({
        discovery,
        clientId: client.clientId,
        redirectUri,
        state,
        codeChallenge,
        scopes,
      });

      res.setHeader("Set-Cookie", buildSetStateCookieHeader(nonce));
      return res.json({
        url: authorizeUrl,
        callbackUrl: redirectUri,
        scopes,
        issuer: discovery.authServerMetadata.issuer,
      });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || "Failed to start Tripo Studio OAuth authorization.",
        code: err?.code || "TRIPO_OAUTH_START_FAILED",
      });
    }
  });

  // OAuth Callback — registered BOTH with and without trailing slash
  router.get(
    ["/api/3d/tripo-mcp/oauth/callback", "/api/3d/tripo-mcp/oauth/callback/"],
    async (req, res) => {
      res.setHeader("Set-Cookie", buildClearStateCookieHeader());
      const error = typeof req.query.error === "string" ? req.query.error : undefined;
      const errorDesc =
        typeof req.query.error_description === "string" ? req.query.error_description : undefined;
      const code = typeof req.query.code === "string" ? req.query.code : undefined;
      const state = typeof req.query.state === "string" ? req.query.state : undefined;

      const cookies = parseCookieHeader(req.headers.cookie);
      const nonceCookie = cookies[TRIPO_OAUTH_STATE_COOKIE];

      if (error) {
        return res
          .status(400)
          .type("html")
          .send(renderTripoOAuthCallbackHtml(false, errorDesc || error));
      }

      try {
        const pending = await consumeTripoOAuthState(state, nonceCookie);
        if (!code || !pending) {
          return res
            .status(400)
            .type("html")
            .send(
              renderTripoOAuthCallbackHtml(
                false,
                "Invalid or expired OAuth state. Please allow third-party cookies in your browser and try connecting again."
              )
            );
        }

        const discovery = await discoverTripoOAuthMetadata();
        const tokens = await exchangeTripoAuthCode({
          discovery,
          clientId: pending.clientId,
          clientSecret: pending.clientSecret,
          tokenEndpointAuthMethod: pending.tokenEndpointAuthMethod,
          code,
          redirectUri: pending.redirectUri,
          codeVerifier: pending.codeVerifier,
        });

        const existing = await getUserTripoConnection(pending.userId);
        const now = Date.now();
        let conn: StoredTripoMcpConnection = {
          userId: pending.userId,
          status: "connected",
          mcpServerUrl: TRIPO_MCP_SERVER_URL,
          resource: pending.resource,
          issuer: pending.issuer,
          clientId: pending.clientId,
          encryptedClientSecret: pending.clientSecret
            ? encryptTripoToken(pending.userId, pending.clientSecret)
            : undefined,
          tokenEndpointAuthMethod: pending.tokenEndpointAuthMethod,
          redirectUri: pending.redirectUri,
          encryptedAccessToken: encryptTripoToken(pending.userId, tokens.accessToken),
          encryptedRefreshToken: tokens.refreshToken
            ? encryptTripoToken(pending.userId, tokens.refreshToken)
            : undefined,
          tokenType: tokens.tokenType || "Bearer",
          scopes: tokens.scope ? tokens.scope.split(/\s+/).filter(Boolean) : pending.scopes,
          expiresAt: tokens.expiresIn ? now + tokens.expiresIn * 1000 : undefined,
          authorizedAt: now,
          renewalDueAt: now + TRIPO_MCP_AUTH_RENEWAL_MS,
          lastVerifiedAt: undefined,
          lastError: undefined,
          discoveredTools: existing?.discoveredTools || [],
          capabilities: existing?.capabilities || EMPTY_CAPABILITIES,
          balance: existing?.balance || {
            verified: false,
            availableCredits: null,
            monthlyAllowance: null,
            referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS_REFERENCE,
            source: "unavailable",
          },
          settings: {
            ...defaultSpendingSettings(),
            ...(existing?.settings || {}),
          },
          usageHistory: existing?.usageHistory || [],
          updatedAt: now,
        };

        await saveUserTripoConnection(conn);

        try {
          conn = await discoverAndPersistTripoTools(conn);
        } catch (discErr: any) {
          conn.lastError = `Connected, but initial tool discovery returned: ${discErr?.message || "error"}`;
          await saveUserTripoConnection(conn);
        }

        return res.status(200).type("html").send(renderTripoOAuthCallbackHtml(true));
      } catch (err: any) {
        console.error("[Tripo MCP OAuth Callback Error]:", err?.message || err);
        // Never return 502/503/504 from callback (proxy intercepts those with warmup.html)
        return res
          .status(500)
          .type("html")
          .send(
            renderTripoOAuthCallbackHtml(
              false,
              err?.message || "Token exchange with Tripo Studio failed."
            )
          );
      }
    }
  );

  router.post("/api/3d/tripo-mcp/oauth/refresh", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(404).json({ error: "Tripo Studio is not connected." });

    try {
      let updated = await refreshTripoAccessToken(conn);
      updated = await discoverAndPersistTripoTools(updated);
      const persistence = await getTripoPersistenceStatus();
      return res.json(toPublicStatus(updated, persistence));
    } catch (err: any) {
      return res.status(401).json({
        error: err?.message || "Failed to refresh Tripo Studio authorization.",
        requiresReauth: true,
      });
    }
  });

  // Read-only verification: initializes MCP, discovers tools & checks balance (0 credits spent)
  router.post("/api/3d/tripo-mcp/verify", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(404).json({ error: "Tripo Studio is not connected." });

    try {
      const updated = await discoverAndPersistTripoTools(conn);
      const persistence = await getTripoPersistenceStatus();
      return res.json({ ok: true, ...toPublicStatus(updated, persistence) });
    } catch (err: any) {
      conn.lastError = err?.message || "Connection verification failed.";
      if (err?.statusCode === 401) conn.status = "expired";
      await saveUserTripoConnection(conn);
      return res.status(err?.statusCode === 401 ? 401 : 500).json({
        ok: false,
        error: conn.lastError,
        requiresReauth: conn.status === "expired" || conn.status === "revoked",
      });
    }
  });

  router.post("/api/3d/tripo-mcp/disconnect", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (conn) {
      await revokeTripoTokens(conn);
    }
    clearTripoMcpSession(userId);
    await deleteUserTripoConnection(userId);
    return res.json({ ok: true, status: "disconnected" });
  });

  router.get("/api/3d/tripo-mcp/tools", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(404).json({ error: "Tripo Studio is not connected." });
    const pub = toPublicStatus(conn);
    return res.json({
      toolsCount: pub.toolsCount,
      tools: pub.tools,
      capabilities: pub.capabilities,
      balance: pub.balance,
    });
  });

  router.post("/api/3d/tripo-mcp/settings", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(404).json({ error: "Tripo Studio is not connected." });

    const body = req.body || {};
    const maxAuto = Number(body.autoApproveMaxCredits);
    const maxJob = Number(body.maxCreditsPerJob);
    conn.settings = {
      autoApproveEnabled: Boolean(body.autoApproveEnabled),
      autoApproveMaxCredits:
        Number.isFinite(maxAuto) && maxAuto >= 0 && maxAuto <= 500
          ? Math.round(maxAuto)
          : conn.settings?.autoApproveMaxCredits ?? 30,
      maxCreditsPerJob:
        Number.isFinite(maxJob) && maxJob >= 10 && maxJob <= 500
          ? Math.round(maxJob)
          : conn.settings?.maxCreditsPerJob ?? TRIPO_MCP_DEFAULT_MAX_JOB_CREDITS,
      preferredModel:
        typeof body.preferredModel === "string" && body.preferredModel.trim()
          ? body.preferredModel.trim().slice(0, 64)
          : undefined,
      preferHdForRealistic:
        typeof body.preferHdForRealistic === "boolean"
          ? body.preferHdForRealistic
          : conn.settings?.preferHdForRealistic ?? true,
    };
    await saveUserTripoConnection(conn);
    const persistence = await getTripoPersistenceStatus();
    return res.json(toPublicStatus(conn, persistence));
  });

  router.get("/api/3d/tripo-mcp/history", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) {
      return res.json({
        recentTasks: [],
        monthlyHistory: [],
        monthlyUsedEstimate: 0,
        monthlyAllowance: null,
      });
    }
    const pub = toPublicStatus(conn);
    return res.json({
      recentTasks: pub.recentTasks,
      monthlyHistory: pub.monthlyHistory,
      monthlyUsedEstimate: pub.monthlyUsedEstimate,
      monthlyAllowance: pub.balance.monthlyAllowance,
      balance: pub.balance,
    });
  });

  // Deep Reasoning + Model Selection + Authoritative Signed Plan (0 credits spent)
  router.post("/api/3d/tripo-mcp/plan", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const rl = checkUserRateLimit(`tripo-mcp-plan:${userId}`, 20, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ error: "Too many planning requests. Please wait a moment." });
    }

    const {
      prompt,
      mode,
      deepThinking = true,
      hasReferenceImage = false,
      referenceImageData,
      userWantsSmartMesh = false,
    } = req.body || {};

    let refImg: { mimeType: string; base64Data: string } | null = null;
    if (typeof referenceImageData === "string" && referenceImageData.startsWith("data:image/")) {
      const m = referenceImageData.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (m) refImg = { mimeType: m[1], base64Data: m[2] };
    }

    try {
      const conn = await getUserTripoConnection(userId);
      const preliminaryMode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh" =
        mode === "image-to-3d" || hasReferenceImage || refImg
          ? "image-to-3d"
          : userWantsSmartMesh || mode === "smart-mesh"
          ? "smart-mesh"
          : "text-to-3d";
      const prelimTool = conn ? findGenerationTool(conn.discoveredTools || [], preliminaryMode) : null;
      const toolInputCaps = inspectTripoToolInputCapabilities(prelimTool);

      const blueprint = await runAstraDeepReasoningPlanner({
        prompt: typeof prompt === "string" ? prompt : "",
        hasReferenceImage: Boolean(hasReferenceImage || refImg),
        deepThinking: Boolean(deepThinking),
        preferHd: conn?.settings?.preferHdForRealistic !== false,
        referenceImage: refImg,
        tripoInputCapabilities: toolInputCaps,
      });

      const resolvedMode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh" =
        mode === "image-to-3d" || hasReferenceImage || refImg
          ? "image-to-3d"
          : userWantsSmartMesh || mode === "smart-mesh"
          ? "smart-mesh"
          : blueprint.recommendedMode;

      const liveQuotes = conn
        ? await probeLiveMcpEstimates(userId, conn, resolvedMode)
        : {};

      const selection = conn
        ? buildTripoModelOptions({
            conn,
            blueprint,
            mode: resolvedMode,
            userWantsSmartMesh: Boolean(userWantsSmartMesh),
            liveQuotes,
          })
        : {
            options: [],
            recommendedOption: null,
            verifiedBalance: null,
            monthlyAllowance: null,
            monthlyUsedEstimate: 0,
            estimatedRemaining: null,
            toolFound: false,
          };

      let planToken: string | undefined;
      let planId: string | undefined;
      let planExpiresAt: number | undefined;
      const maxCreditsPerJob =
        conn?.settings?.maxCreditsPerJob ?? TRIPO_MCP_DEFAULT_MAX_JOB_CREDITS;

      if (conn && conn.status === "connected" && selection.toolFound && selection.options.length > 0) {
        planId = `tplan_${crypto.randomBytes(12).toString("base64url")}`;
        const issuedAt = Date.now();
        planExpiresAt = issuedAt + PLAN_TTL_MS;
        const allowedModels: SignedTripoGenerationPlan["allowedModels"] = {};
        for (const opt of selection.options) {
          if (opt.available && opt.toolName) {
            allowedModels[opt.id] = {
              pricingKey: opt.pricingKey,
              estimatedCredits: opt.estimatedCredits,
              costSource: opt.costSource,
              estimateTimestamp: opt.estimateTimestamp,
              toolName: opt.toolName,
            };
          }
        }
        if (Object.keys(allowedModels).length > 0) {
          planToken = signTripoGenerationPlan({
            planId,
            userId,
            mode: resolvedMode,
            maxCreditsPerJob,
            allowedModels,
            issuedAt,
            expiresAt: planExpiresAt,
          });
        }
      }

      return res.json({
        connected: Boolean(conn && conn.status === "connected"),
        blueprint,
        mode: resolvedMode,
        ...selection,
        planId,
        planToken,
        planExpiresAt,
        maxCreditsPerJob,
        referenceFreeMonthlyCredits: TRIPO_MCP_FREE_MONTHLY_CREDITS_REFERENCE,
        // Explicit confirmation stays enabled by default
        requiresConfirmation:
          !conn?.settings?.autoApproveEnabled ||
          !selection.recommendedOption ||
          selection.recommendedOption.estimatedCredits > (conn.settings.autoApproveMaxCredits || 0),
        autoApproveEnabled: Boolean(conn?.settings?.autoApproveEnabled),
        autoApproveMaxCredits: conn?.settings?.autoApproveMaxCredits ?? 30,
      });
    } catch (err: any) {
      return res
        .status(err?.statusCode || 400)
        .json({ error: err?.message || "Deep reasoning planner failed.", code: err?.code });
    }
  });

  // Execute confirmed generation strictly bound to a backend-signed generation plan
  router.post("/api/3d/tripo-mcp/generate", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const rl = checkUserRateLimit(`tripo-mcp-gen:${userId}`, 8, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ error: "Too many generation requests. Please wait a moment." });
    }

    const conn = await getUserTripoConnection(userId);
    if (!conn || conn.status !== "connected") {
      return res.status(401).json({
        error: "Connect your Tripo Studio account in Settings → Connected Services first.",
        code: "TRIPO_MCP_NOT_CONNECTED",
      });
    }

    const {
      planToken,
      prompt,
      optimizedPrompt,
      negativePrompt,
      imageUrl,
      selectedModel,
      estimatedCredits: clientSuppliedEstimate,
      confirmed = false,
      title,
    } = req.body || {};

    // 1. Verify HMAC-signed generation plan bound to this exact user
    const verifiedPlan = verifyTripoGenerationPlanToken(planToken, userId);
    if (!verifiedPlan) {
      return res.status(403).json({
        error: "Missing, expired, or invalid signed generation plan. Please re-run planning and confirm before generating.",
        code: "INVALID_PLAN_SIGNATURE",
      });
    }

    const modelId = String(selectedModel || "").trim();
    const plannedModel = verifiedPlan.allowedModels[modelId];
    if (!modelId || !plannedModel) {
      return res.status(403).json({
        error: "Selected model is not authorized by the signed generation plan.",
        code: "INVALID_PLAN_MODEL",
      });
    }

    const mode = verifiedPlan.mode;
    const cleanPrompt = String(optimizedPrompt || prompt || "").trim();
    if (!cleanPrompt && mode !== "image-to-3d") {
      return res.status(400).json({ error: "A generation prompt is required." });
    }

    // 2. Discover tool & recalculate authoritative backend cost (NEVER trust frontend estimates)
    const genTool =
      (conn.discoveredTools || []).find((t) => t.name === plannedModel.toolName) ||
      findGenerationTool(conn.discoveredTools || [], mode);
    if (!genTool) {
      return res.status(400).json({
        error: `No compatible generation tool was discovered for mode "${mode}". Run Verify Connection to refresh tools.`,
        code: "TOOL_NOT_AVAILABLE",
      });
    }

    const recomputed = resolveAuthoritativeModelCost({
      modelId,
      tool: genTool,
      liveQuotes:
        plannedModel.costSource === "mcp_live_estimate"
          ? {
              [modelId]: {
                credits: plannedModel.estimatedCredits,
                timestamp: plannedModel.estimateTimestamp,
                note: "Signed live MCP estimate from planning step.",
              },
            }
          : undefined,
    });
    const authoritativeCredits = recomputed.estimatedCredits;

    // Explicitly reject tampered frontend credit values
    if (clientSuppliedEstimate !== undefined && clientSuppliedEstimate !== null) {
      const suppliedNum = Number(clientSuppliedEstimate);
      if (!Number.isFinite(suppliedNum) || Math.round(suppliedNum) !== authoritativeCredits) {
        return res.status(400).json({
          error: `Submitted credit estimate (${clientSuppliedEstimate}) does not match backend-verified model cost (${authoritativeCredits} credits).`,
          code: "CREDIT_ESTIMATE_TAMPERED",
          authoritativeCredits,
        });
      }
    }

    // 3. Enforce per-job credit limit
    const maxJobCredits = Math.min(
      verifiedPlan.maxCreditsPerJob,
      conn.settings?.maxCreditsPerJob ?? TRIPO_MCP_DEFAULT_MAX_JOB_CREDITS
    );
    if (authoritativeCredits > maxJobCredits) {
      return res.status(403).json({
        error: `Estimated cost (${authoritativeCredits} credits) exceeds your per-job credit limit (${maxJobCredits} credits).`,
        code: "JOB_CREDIT_LIMIT_EXCEEDED",
        authoritativeCredits,
        maxJobCredits,
      });
    }

    // 4. Enforce explicit user confirmation by default
    const autoAllowed =
      Boolean(conn.settings?.autoApproveEnabled) &&
      authoritativeCredits <= (conn.settings?.autoApproveMaxCredits ?? 0);
    if (!confirmed && !autoAllowed) {
      return res.status(403).json({
        error: "Explicit user confirmation is required before spending Tripo Studio credits.",
        code: "CREDIT_CONFIRMATION_REQUIRED",
        authoritativeCredits,
        costSource: recomputed.costSource,
      });
    }

    // 5. Recheck verified balance immediately before submission when billing tool is exposed
    const latestBalance = await refreshTripoBalanceForUser(conn);
    if (
      latestBalance.verified &&
      latestBalance.availableCredits !== null &&
      latestBalance.availableCredits < authoritativeCredits
    ) {
      return res.status(402).json({
        error: `Insufficient Tripo Studio credits (verified balance: ${latestBalance.availableCredits}, required estimate: ${authoritativeCredits}).`,
        code: "INSUFFICIENT_CREDITS",
      });
    }

    // 6. Atomically claim planId to block duplicate / replayed generation requests
    const claimed = await claimTripoPlanIdOnce(userId, verifiedPlan.planId, verifiedPlan.expiresAt);
    if (!claimed) {
      return res.status(409).json({
        error: "This generation plan has already been submitted. Please create a new plan to generate again.",
        code: "DUPLICATE_GENERATION_REQUEST",
      });
    }

    const toolArgs = buildArgumentsForDiscoveredTool(genTool, {
      prompt: cleanPrompt,
      negativePrompt: typeof negativePrompt === "string" ? negativePrompt : undefined,
      imageUrl: typeof imageUrl === "string" ? imageUrl : undefined,
      model: modelId,
      texture: true,
    });

    const entryId = `tmcp_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    try {
      const callRes = await callTripoMcpToolForUser(userId, genTool.name, toolArgs, {
        timeoutMs: 60_000,
      });

      if (callRes.parsed.isError) {
        await recordTripoUsageEntry(userId, {
          id: entryId,
          planId: verifiedPlan.planId,
          prompt: String(prompt || cleanPrompt).slice(0, 200),
          operation: genTool.name,
          modelSelected: modelId,
          generationMode: mode,
          estimatedCredits: authoritativeCredits,
          costSource: recomputed.costSource,
          status: "failed",
          createdAt: now,
          updatedAt: Date.now(),
        });
        return res.status(400).json({
          error: callRes.parsed.text || "Tripo Studio MCP generation tool returned an error.",
          code: "TRIPO_MCP_TOOL_ERROR",
        });
      }

      const taskId = extractTaskIdFromMcpResult(callRes.parsed);
      const immediate = extractDownloadUrlFromMcpResult(callRes.parsed);

      let modelRecord = null;
      if (immediate.url) {
        modelRecord = await downloadAndStoreTripoAsset({
          userId,
          assetUrl: immediate.url,
          title: String(title || prompt || "Tripo Studio Model"),
          prompt: String(prompt || cleanPrompt),
          enhancedPrompt: cleanPrompt,
          modelSelected: modelId,
          generationMode: mode,
          mcpToolExecuted: genTool.name,
          estimatedCredits: authoritativeCredits,
          costSource: recomputed.costSource,
          mode: mode === "image-to-3d" ? "image-to-3d" : "text-to-3d",
        });
      }

      await recordTripoUsageEntry(userId, {
        id: entryId,
        taskId: taskId || entryId,
        planId: verifiedPlan.planId,
        prompt: String(prompt || cleanPrompt).slice(0, 200),
        operation: genTool.name,
        modelSelected: modelId,
        generationMode: mode,
        estimatedCredits: authoritativeCredits,
        costSource: recomputed.costSource,
        status: modelRecord ? "completed" : "pending",
        modelId: modelRecord?.id,
        createdAt: now,
        updatedAt: Date.now(),
      });

      return res.json({
        success: true,
        entryId,
        taskId: taskId || entryId,
        toolName: genTool.name,
        modelSelected: modelId,
        generationMode: mode,
        authoritativeCredits,
        costSource: recomputed.costSource,
        status: modelRecord ? "completed" : immediate.status || "running",
        progress: modelRecord ? 100 : immediate.progress,
        modelRecord,
        rawSummary: callRes.parsed.text.slice(0, 300),
      });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || "Failed to execute Tripo Studio MCP generation.",
        code: err?.code || "TRIPO_MCP_GENERATE_ERROR",
      });
    }
  });

  // Poll live task & immediately download + save to Adi AI private Supabase Storage when finished
  router.get("/api/3d/tripo-mcp/tasks/:taskId", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const taskId = String(req.params.taskId || "").trim();
    if (!taskId) return res.status(400).json({ error: "Missing taskId." });

    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(401).json({ error: "Tripo Studio is not connected." });

    const statusTool = findTaskStatusTool(conn.discoveredTools || []);
    if (!statusTool) {
      return res.status(400).json({
        error: "Your connected Tripo Studio MCP server did not expose a task monitoring tool.",
      });
    }

    try {
      const args = buildArgumentsForDiscoveredTool(statusTool, { taskId });
      const callRes = await callTripoMcpToolForUser(userId, statusTool.name, args, {
        timeoutMs: 25_000,
      });
      const parsedOut = extractDownloadUrlFromMcpResult(callRes.parsed);

      if (parsedOut.status === "failed") {
        await updateTripoUsageEntry(userId, taskId, {
          status: "failed",
          refundConfirmed: parsedOut.refundConfirmed,
        });
        return res.json({
          taskId,
          status: "failed",
          error: parsedOut.error || callRes.parsed.text || "Tripo generation failed.",
          refundConfirmed: parsedOut.refundConfirmed,
        });
      }

      if (parsedOut.status === "cancelled") {
        await updateTripoUsageEntry(userId, taskId, { status: "cancelled" });
        return res.json({ taskId, status: "cancelled" });
      }

      if (parsedOut.status === "completed") {
        let downloadUrl = parsedOut.url;
        let downloadToolUsed: string | undefined;
        if (!downloadUrl) {
          const dlTool = findDownloadOrExportTool(conn.discoveredTools || []);
          if (dlTool) {
            downloadToolUsed = dlTool.name;
            const dlArgs = buildArgumentsForDiscoveredTool(dlTool, {
              taskId,
              assetId: taskId,
              format: "glb",
            });
            const dlRes = await callTripoMcpToolForUser(userId, dlTool.name, dlArgs, {
              timeoutMs: 30_000,
            }).catch(() => null);
            if (dlRes) {
              downloadUrl = extractDownloadUrlFromMcpResult(dlRes.parsed).url;
            }
          }
        }

        if (!downloadUrl) {
          return res.json({
            taskId,
            status: "running",
            progress: parsedOut.progress ?? 95,
            statusMessage: "Waiting for Tripo Studio downloadable GLB link...",
          });
        }

        const historyEntry = (conn.usageHistory || []).find(
          (h) => h.taskId === taskId || h.id === taskId
        );
        const modelRecord = await downloadAndStoreTripoAsset({
          userId,
          assetUrl: downloadUrl,
          title: historyEntry?.prompt?.slice(0, 60) || "Tripo Studio Model",
          prompt: historyEntry?.prompt || "Tripo Studio MCP model",
          enhancedPrompt: historyEntry?.prompt || "Tripo Studio MCP model",
          modelSelected: historyEntry?.modelSelected,
          generationMode: historyEntry?.generationMode || "text-to-3d",
          mcpToolExecuted: historyEntry?.operation || statusTool.name,
          downloadToolExecuted: downloadToolUsed,
          estimatedCredits: historyEntry?.estimatedCredits,
          costSource: historyEntry?.costSource,
          mode: historyEntry?.generationMode === "image-to-3d" ? "image-to-3d" : "text-to-3d",
        });

        await updateTripoUsageEntry(userId, taskId, {
          status: "completed",
          modelId: modelRecord.id,
        });

        return res.json({
          taskId,
          status: "completed",
          progress: 100,
          modelRecord,
        });
      }

      return res.json({
        taskId,
        status: parsedOut.status || "running",
        progress: parsedOut.progress,
        rawSummary: callRes.parsed.text.slice(0, 240),
      });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || "Failed to poll Tripo Studio MCP task.",
      });
    }
  });

  router.post("/api/3d/tripo-mcp/tasks/:taskId/cancel", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const taskId = String(req.params.taskId || "").trim();
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(401).json({ error: "Tripo Studio is not connected." });

    const cancelTool = findTaskCancelTool(conn.discoveredTools || []);
    if (!cancelTool) {
      await updateTripoUsageEntry(userId, taskId, { status: "cancelled" });
      return res.json({
        taskId,
        cancelled: false,
        note: "Tripo MCP server did not expose a cancel tool; marked locally as cancelled.",
      });
    }

    try {
      const args = buildArgumentsForDiscoveredTool(cancelTool, { taskId });
      await callTripoMcpToolForUser(userId, cancelTool.name, args, { timeoutMs: 15_000 });
      await updateTripoUsageEntry(userId, taskId, { status: "cancelled" });
      return res.json({ taskId, cancelled: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Cancellation failed." });
    }
  });

  // Independent Gemini Vision inspection + persist honest QA status onto the saved model
  router.post("/api/3d/tripo-mcp/inspect", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const { modelId, prompt, blueprint, renderedViews, meshStats } = req.body || {};
    try {
      let existingStats = meshStats && typeof meshStats === "object" ? meshStats : undefined;
      if (typeof modelId === "string" && modelId.trim() && !existingStats) {
        const stored = await getStored3DModelById({ modelId: modelId.trim(), userId });
        if (stored) {
          existingStats = {
            vertexCount: stored.vertexCount,
            meshCount: stored.pipelineTelemetry?.componentCount,
            format: stored.format,
            hasTextures: stored.pipelineTelemetry?.textureGenerationMode === "cloud-baked",
          };
        }
      }

      const report = await inspectTripoGeneratedModel({
        prompt: String(prompt || ""),
        blueprint: blueprint || null,
        renderedViews: Array.isArray(renderedViews) ? renderedViews : [],
        meshStats: existingStats,
      });

      if (typeof modelId === "string" && modelId.trim()) {
        const qaStageStatus = !report.visionVerified
          ? "semantic_qa_unverified"
          : report.overallAssessment === "pass"
          ? "semantic_qa_passed"
          : "semantic_qa_warning";

        await updateUser3DModelTelemetry({
          modelId: modelId.trim(),
          userId,
          pipelineTelemetryPatch: {
            inspectionPassed: report.visionVerified && report.overallAssessment === "pass",
            semanticValidationPassed: report.visionVerified && report.overallAssessment === "pass",
            visionVerified: report.visionVerified,
            qaStageStatus,
            ...(typeof existingStats?.meshCount === "number"
              ? { componentCount: existingStats.meshCount }
              : {}),
          },
        }).catch(() => null);
      }

      return res.json(report);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Visual inspection failed." });
    }
  });

  router.get("/api/3d/tripo-mcp/assets", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(401).json({ error: "Tripo Studio is not connected." });

    const listTool = findAssetListTool(conn.discoveredTools || []);
    if (!listTool) {
      return res.json({ supported: false, assets: [] });
    }
    try {
      const out = await callTripoMcpToolForUser(userId, listTool.name, {}, { timeoutMs: 20_000 });
      return res.json({
        supported: true,
        toolName: listTool.name,
        data: out.parsed.json ?? out.parsed.text,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to list Tripo Studio assets." });
    }
  });

  router.post("/api/3d/tripo-mcp/assets/:assetId/import", async (req, res) => {
    const userId = await resolveAuthedUser(req, res, options);
    if (!userId) return;
    const assetId = String(req.params.assetId || "").trim();
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(401).json({ error: "Tripo Studio is not connected." });

    const dlTool = findDownloadOrExportTool(conn.discoveredTools || []);
    if (!dlTool) {
      return res.status(400).json({ error: "No download/export tool exposed by Tripo Studio MCP." });
    }
    try {
      const format = String(req.body?.format || "glb").toLowerCase();
      const args = buildArgumentsForDiscoveredTool(dlTool, { assetId, taskId: assetId, format });
      const out = await callTripoMcpToolForUser(userId, dlTool.name, args, { timeoutMs: 35_000 });
      const dl = extractDownloadUrlFromMcpResult(out.parsed);
      if (!dl.url) {
        return res.status(404).json({ error: "Could not obtain a downloadable URL for this asset." });
      }
      const modelRecord = await downloadAndStoreTripoAsset({
        userId,
        assetUrl: dl.url,
        title: String(req.body?.title || `Tripo Asset ${assetId.slice(0, 8)}`),
        prompt: String(req.body?.prompt || "Imported from Tripo Studio MCP"),
        enhancedPrompt: String(req.body?.prompt || "Imported from Tripo Studio MCP"),
        generationMode: "import",
        mcpToolExecuted: dlTool.name,
        downloadToolExecuted: dlTool.name,
        mode: "text-to-3d",
      });
      return res.json({ success: true, modelRecord });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to import Tripo asset." });
    }
  });

  return router;
}
