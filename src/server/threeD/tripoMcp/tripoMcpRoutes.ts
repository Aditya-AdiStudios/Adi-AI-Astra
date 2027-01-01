import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { authAdmin } from "../../core/firebaseAdmin.js";
import { checkUserRateLimit, resolveCallerIdentity } from "../../security/firebaseAuth.js";
import { assertSafePublicUrl } from "../../security/ssrfGuard.js";
import { inferFormatFromUrlOrContentType, validateThreeDBinary } from "../meshValidation.js";
import { saveGenerated3DModel } from "../threeDStorage.js";
import { runAstraDeepReasoningPlanner } from "./astraDeepReasoning.js";
import {
  buildArgumentsForDiscoveredTool,
  buildTripoModelOptions,
  extractDownloadUrlFromMcpResult,
  extractTaskIdFromMcpResult,
  findAssetListTool,
  findDownloadOrExportTool,
  findGenerationTool,
  findTaskCancelTool,
  findTaskStatusTool,
} from "./tripoCreditManager.js";
import {
  callTripoMcpToolForUser,
  clearTripoMcpSession,
  discoverAndPersistTripoTools,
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
  computeMonthlyCreditsUsed,
  consumeTripoOAuthState,
  createTripoOAuthState,
  defaultSpendingSettings,
  deleteUserTripoConnection,
  encryptTripoToken,
  getEffectiveMonthlyAllowance,
  getUserTripoConnection,
  recordTripoUsageEntry,
  saveUserTripoConnection,
  updateTripoUsageEntry,
} from "./tripoMcpVault.js";
import { inspectTripoGeneratedModel } from "./tripoVisualInspector.js";
import {
  TRIPO_MCP_AUTH_RENEWAL_MS,
  TRIPO_MCP_FREE_MONTHLY_CREDITS,
  TRIPO_MCP_SERVER_URL,
  type PublicTripoMcpStatus,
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

function buildSetStateCookieHeader(nonce: string): string {
  return `${TRIPO_OAUTH_STATE_COOKIE}=${encodeURIComponent(nonce)}; Path=${CALLBACK_COOKIE_PATH}; HttpOnly; Secure; SameSite=None; Max-Age=600`;
}

function buildClearStateCookieHeader(): string {
  return `${TRIPO_OAUTH_STATE_COOKIE}=; Path=${CALLBACK_COOKIE_PATH}; HttpOnly; Secure; SameSite=None; Max-Age=0`;
}

function toPublicStatus(conn: StoredTripoMcpConnection | null): PublicTripoMcpStatus {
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
        monthlyAllowance: TRIPO_MCP_FREE_MONTHLY_CREDITS,
        source: "unavailable",
      },
      monthlyUsedEstimate: 0,
      settings: defaultSpendingSettings(),
      recentTasks: [],
      monthlyHistory: [],
      requiresReauth: false,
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
      monthlyAllowance: getEffectiveMonthlyAllowance(conn),
      source: "unavailable",
    },
    monthlyUsedEstimate: computeMonthlyCreditsUsed(history),
    settings: conn.settings || defaultSpendingSettings(),
    recentTasks: history.slice(0, 15),
    monthlyHistory,
    requiresReauth: conn.status === "expired" || conn.status === "revoked",
  };
}

async function requireAuthenticatedUser(req: Request, res: Response): Promise<string | null> {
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

async function downloadAndStoreTripoAsset(params: {
  userId: string;
  assetUrl: string;
  title: string;
  prompt: string;
  enhancedPrompt: string;
  modelSelected?: string;
  mode: "text-to-3d" | "image-to-3d" | "high-detail-3d";
  contentTypeHint?: string;
}) {
  const safeUrl = await assertSafePublicUrl(params.assetUrl);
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
      costTier: "free-local",
      costEstimateLabel: "Tripo Studio Account Credits",
      routingReason: "Generated using the user's connected Tripo Studio MCP account via OAuth 2.1.",
      toolsExecuted: [],
      correctionAttempts: 0,
      maxCorrectionAttempts: 0,
      blenderScriptGenerated: false,
      blenderExecutedNatively: false,
      textureGenerationMode: "cloud-baked",
      exportFormatsReady: [validation.format],
      inspectionPassed: true,
      semanticValidationPassed: false,
      semanticScore: 0,
      componentCount: 0,
      requestedProvider: "tripo-mcp",
      actualProvider: "Tripo Studio MCP (Connected Account)",
      modelId: params.modelSelected || "tripo-studio-mcp",
      qaStageStatus: "semantic_qa_unverified",
      visionVerified: false,
      technicalValidationPassed: true,
    },
  });
}

export function createTripoMcpRoutes(): Router {
  const router = Router();

  // Read-only live metadata discovery probe (never exposes secrets)
  router.get("/api/3d/tripo-mcp/discovery", async (_req, res) => {
    try {
      const discovery = await discoverTripoOAuthMetadata();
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
      });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        error: err?.message || "Could not discover Tripo Studio MCP OAuth metadata.",
      });
    }
  });

  router.get("/api/3d/tripo-mcp/status", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;
    try {
      const conn = await getUserTripoConnection(userId);
      return res.json(toPublicStatus(conn));
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to load Tripo Studio status." });
    }
  });

  // Start OAuth 2.1 Authorization Code + PKCE + Dynamic Client Registration flow
  router.post("/api/3d/tripo-mcp/oauth/start", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;

    const rl = checkUserRateLimit(`tripo-mcp-oauth:${userId}`, 10, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ error: "Too many authorization attempts. Please wait a moment." });
    }

    try {
      const discovery = await discoverTripoOAuthMetadata();
      const redirectUri = getTripoOAuthCallbackUrl();
      const client = await ensureTripoDynamicClient(discovery, redirectUri);
      const scopes = selectSupportedScopes(discovery);
      const { codeVerifier, codeChallenge } = generatePkcePair();

      const { state, nonce } = createTripoOAuthState({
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
      return res.status(500).json({
        error: err?.message || "Failed to start Tripo Studio OAuth authorization.",
        code: "TRIPO_OAUTH_START_FAILED",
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

      const pending = consumeTripoOAuthState(state, nonceCookie);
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

      try {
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
            monthlyAllowance: TRIPO_MCP_FREE_MONTHLY_CREDITS,
            source: "unavailable",
          },
          settings: existing?.settings || defaultSpendingSettings(),
          usageHistory: existing?.usageHistory || [],
          updatedAt: now,
        };

        await saveUserTripoConnection(conn);

        // Immediately initialize MCP session & discover runtime tools + balance
        try {
          conn = await discoverAndPersistTripoTools(conn);
        } catch (discErr: any) {
          conn.lastError = `Connected, but initial tool discovery returned: ${discErr?.message || "error"}`;
          await saveUserTripoConnection(conn);
        }

        return res.status(200).type("html").send(renderTripoOAuthCallbackHtml(true));
      } catch (err: any) {
        console.error("[Tripo MCP OAuth Callback Error]:", err?.message || err);
        // Never return 502/503/504 from callback (AI Studio proxy intercepts them with warmup.html)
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
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(404).json({ error: "Tripo Studio is not connected." });

    try {
      let updated = await refreshTripoAccessToken(conn);
      updated = await discoverAndPersistTripoTools(updated);
      return res.json(toPublicStatus(updated));
    } catch (err: any) {
      return res.status(401).json({
        error: err?.message || "Failed to refresh Tripo Studio authorization.",
        requiresReauth: true,
      });
    }
  });

  // Read-only verification: initializes MCP, discovers tools & checks balance (0 credits spent)
  router.post("/api/3d/tripo-mcp/verify", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(404).json({ error: "Tripo Studio is not connected." });

    try {
      const updated = await discoverAndPersistTripoTools(conn);
      return res.json({
        ok: true,
        ...toPublicStatus(updated),
      });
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
    const userId = await requireAuthenticatedUser(req, res);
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
    const userId = await requireAuthenticatedUser(req, res);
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
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.status(404).json({ error: "Tripo Studio is not connected." });

    const body = req.body || {};
    const maxCredits = Number(body.autoApproveMaxCredits);
    conn.settings = {
      autoApproveEnabled: Boolean(body.autoApproveEnabled),
      autoApproveMaxCredits:
        Number.isFinite(maxCredits) && maxCredits >= 0 && maxCredits <= 500
          ? Math.round(maxCredits)
          : conn.settings?.autoApproveMaxCredits ?? 30,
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
    return res.json(toPublicStatus(conn));
  });

  router.get("/api/3d/tripo-mcp/history", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;
    const conn = await getUserTripoConnection(userId);
    if (!conn) return res.json({ recentTasks: [], monthlyHistory: [], monthlyUsedEstimate: 0 });
    const pub = toPublicStatus(conn);
    return res.json({
      recentTasks: pub.recentTasks,
      monthlyHistory: pub.monthlyHistory,
      monthlyUsedEstimate: pub.monthlyUsedEstimate,
      monthlyAllowance: pub.balance.monthlyAllowance,
      balance: pub.balance,
    });
  });

  // Phase 3 + Phase 4 + Phase 5: Deep Reasoning + Model Selection + Credit Estimate (0 credits spent)
  router.post("/api/3d/tripo-mcp/plan", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;
    const rl = checkUserRateLimit(`tripo-mcp-plan:${userId}`, 20, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ error: "Too many planning requests. Please wait a moment." });
    }

    const { prompt, mode, deepThinking = true, hasReferenceImage = false, referenceImageData, userWantsSmartMesh = false } =
      req.body || {};

    let refImg: { mimeType: string; base64Data: string } | null = null;
    if (typeof referenceImageData === "string" && referenceImageData.startsWith("data:image/")) {
      const m = referenceImageData.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (m) refImg = { mimeType: m[1], base64Data: m[2] };
    }

    try {
      const conn = await getUserTripoConnection(userId);
      const blueprint = await runAstraDeepReasoningPlanner({
        prompt: typeof prompt === "string" ? prompt : "",
        hasReferenceImage: Boolean(hasReferenceImage || refImg),
        deepThinking: Boolean(deepThinking),
        preferHd: conn?.settings?.preferHdForRealistic !== false,
        referenceImage: refImg,
      });

      const resolvedMode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh" =
        mode === "image-to-3d" || hasReferenceImage || refImg
          ? "image-to-3d"
          : userWantsSmartMesh || mode === "smart-mesh"
          ? "smart-mesh"
          : blueprint.recommendedMode;

      const selection = conn
        ? buildTripoModelOptions({
            conn,
            blueprint,
            mode: resolvedMode,
            userWantsSmartMesh: Boolean(userWantsSmartMesh),
          })
        : {
            options: [],
            recommendedOption: null,
            verifiedBalance: null,
            monthlyAllowance: TRIPO_MCP_FREE_MONTHLY_CREDITS,
            monthlyUsedEstimate: 0,
            estimatedRemaining: null,
            toolFound: false,
          };

      return res.json({
        connected: Boolean(conn && conn.status === "connected"),
        blueprint,
        mode: resolvedMode,
        ...selection,
        requiresConfirmation:
          !conn?.settings?.autoApproveEnabled ||
          !selection.recommendedOption ||
          selection.recommendedOption.estimatedCredits > (conn.settings.autoApproveMaxCredits || 0),
        autoApproveEnabled: Boolean(conn?.settings?.autoApproveEnabled),
        autoApproveMaxCredits: conn?.settings?.autoApproveMaxCredits ?? 30,
      });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Deep reasoning planner failed." });
    }
  });

  // Execute confirmed generation via the user's connected Tripo Studio MCP account
  router.post("/api/3d/tripo-mcp/generate", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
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
      prompt,
      optimizedPrompt,
      negativePrompt,
      imageUrl,
      mode = "text-to-3d",
      selectedModel,
      estimatedCredits = 30,
      confirmed = false,
      title,
    } = req.body || {};

    const cleanPrompt = String(optimizedPrompt || prompt || "").trim();
    if (!cleanPrompt && mode !== "image-to-3d") {
      return res.status(400).json({ error: "A generation prompt is required." });
    }

    const estCost = Math.max(0, Number(estimatedCredits) || 20);
    const autoAllowed =
      Boolean(conn.settings?.autoApproveEnabled) &&
      estCost <= (conn.settings?.autoApproveMaxCredits ?? 0);

    if (!confirmed && !autoAllowed) {
      return res.status(403).json({
        error: "Explicit user confirmation is required before spending Tripo Studio credits.",
        code: "CREDIT_CONFIRMATION_REQUIRED",
        estimatedCredits: estCost,
      });
    }

    if (conn.balance?.verified && conn.balance.availableCredits !== null && conn.balance.availableCredits < estCost) {
      return res.status(402).json({
        error: `Insufficient Tripo Studio credits (verified balance: ${conn.balance.availableCredits}, estimated cost: ${estCost}).`,
        code: "INSUFFICIENT_CREDITS",
      });
    }

    const genTool = findGenerationTool(conn.discoveredTools || [], mode);
    if (!genTool) {
      return res.status(400).json({
        error: `No compatible generation tool was discovered for mode "${mode}" on your Tripo Studio account. Run Verify Connection to refresh tools.`,
        code: "TOOL_NOT_AVAILABLE",
      });
    }

    const toolArgs = buildArgumentsForDiscoveredTool(genTool, {
      prompt: cleanPrompt,
      negativePrompt: typeof negativePrompt === "string" ? negativePrompt : undefined,
      imageUrl: typeof imageUrl === "string" ? imageUrl : undefined,
      model: typeof selectedModel === "string" ? selectedModel : undefined,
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
          prompt: String(prompt || cleanPrompt).slice(0, 200),
          operation: genTool.name,
          modelSelected: typeof selectedModel === "string" ? selectedModel : genTool.name,
          estimatedCredits: estCost,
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

      // If the MCP tool immediately returned a download URL, persist right away
      let modelRecord = null;
      if (immediate.url) {
        modelRecord = await downloadAndStoreTripoAsset({
          userId,
          assetUrl: immediate.url,
          title: String(title || prompt || "Tripo Studio Model"),
          prompt: String(prompt || cleanPrompt),
          enhancedPrompt: cleanPrompt,
          modelSelected: typeof selectedModel === "string" ? selectedModel : genTool.name,
          mode: mode === "image-to-3d" ? "image-to-3d" : "text-to-3d",
        });
      }

      await recordTripoUsageEntry(userId, {
        id: entryId,
        taskId: taskId || entryId,
        prompt: String(prompt || cleanPrompt).slice(0, 200),
        operation: genTool.name,
        modelSelected: typeof selectedModel === "string" ? selectedModel : genTool.name,
        estimatedCredits: estCost,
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
    const userId = await requireAuthenticatedUser(req, res);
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
        if (!downloadUrl) {
          const dlTool = findDownloadOrExportTool(conn.discoveredTools || []);
          if (dlTool) {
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
          mode: "text-to-3d",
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
    const userId = await requireAuthenticatedUser(req, res);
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

  // Independent Gemini Vision inspection (no invented numerical scores)
  router.post("/api/3d/tripo-mcp/inspect", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
    if (!userId) return;
    const { prompt, blueprint, renderedViews } = req.body || {};
    try {
      const report = await inspectTripoGeneratedModel({
        prompt: String(prompt || ""),
        blueprint: blueprint || null,
        renderedViews: Array.isArray(renderedViews) ? renderedViews : [],
      });
      return res.json(report);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Visual inspection failed." });
    }
  });

  router.get("/api/3d/tripo-mcp/assets", async (req, res) => {
    const userId = await requireAuthenticatedUser(req, res);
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
    const userId = await requireAuthenticatedUser(req, res);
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
        mode: "text-to-3d",
      });
      return res.json({ success: true, modelRecord });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to import Tripo asset." });
    }
  });

  return router;
}
