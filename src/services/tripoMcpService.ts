import { auth } from "./firebase";
import type { StoredThreeDModel } from "./threeDGeneration";

export type TripoMcpCapabilityTag =
  | "text_to_3d"
  | "image_to_3d"
  | "hd_model"
  | "smart_mesh"
  | "smart_uv"
  | "ai_texturing"
  | "mesh_refinement"
  | "segmentation"
  | "rigging"
  | "animation"
  | "asset_list"
  | "task_monitoring"
  | "task_cancel"
  | "export"
  | "download"
  | "billing"
  | "upload"
  | "other";

export interface TripoMcpCapabilitySummary {
  textTo3D: boolean;
  imageTo3D: boolean;
  hdModel: boolean;
  smartMesh: boolean;
  smartUv: boolean;
  aiTexturing: boolean;
  meshRefinement: boolean;
  segmentation: boolean;
  rigging: boolean;
  animation: boolean;
  assetList: boolean;
  taskMonitoring: boolean;
  taskCancel: boolean;
  export: boolean;
  download: boolean;
  billing: boolean;
  upload: boolean;
  exposedModels: string[];
  supportedExportFormats: string[];
}

export interface TripoUsageHistoryEntry {
  id: string;
  taskId?: string;
  prompt: string;
  operation: string;
  modelSelected?: string;
  estimatedCredits: number;
  actualCredits?: number;
  status: "pending" | "completed" | "failed" | "cancelled";
  refundConfirmed?: boolean;
  modelId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TripoMcpStatusResponse {
  connected: boolean;
  status: "disconnected" | "connected" | "expired" | "revoked" | "error";
  mcpServerUrl: string;
  callbackUrl: string;
  scopes: string[];
  authorizedAt?: number;
  renewalDueAt?: number;
  expiresInDays?: number;
  needsRenewal: boolean;
  lastVerifiedAt?: number;
  lastError?: string;
  accountLabel?: string;
  toolsCount: number;
  tools: Array<{
    name: string;
    description: string;
    capabilityTags: TripoMcpCapabilityTag[];
    inputSchema: Record<string, unknown>;
  }>;
  capabilities: TripoMcpCapabilitySummary;
  balance: {
    verified: boolean;
    availableCredits: number | null;
    monthlyAllowance: number | null;
    referenceFreeMonthlyCredits?: number;
    planName?: string;
    rawSummary?: string;
    fetchedAt?: number;
    source: "mcp_tool" | "unavailable";
  };
  monthlyUsedEstimate: number;
  settings: {
    autoApproveEnabled: boolean;
    autoApproveMaxCredits: number;
    maxCreditsPerJob?: number;
    preferredModel?: string;
    preferHdForRealistic: boolean;
  };
  recentTasks: TripoUsageHistoryEntry[];
  monthlyHistory: TripoUsageHistoryEntry[];
  requiresReauth: boolean;
  persistenceMode?: string;
  persistenceReady?: boolean;
}

export interface TripoDeepReasoningBlueprint {
  title: string;
  category: string;
  domainType: "organic" | "mechanical" | "architectural" | "abstract";
  realWorldStructure: string;
  overallProportions: string;
  mainAssembly: string[];
  secondaryComponents: string[];
  surfaceMaterials: string[];
  geometricCharacteristics: string;
  recommendedMode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh";
  optimizedPrompt: string;
  negativeConstraints: string;
  validationNotes: string[];
  stages: Array<{ stage: number; name: string; status: "completed" | "fallback"; output: string }>;
  reasoningModel: string;
  deepThinkingUsed: boolean;
  executionMode: "ai_single_pass" | "deterministic_fallback";
  thinkingLevelUsed: "high" | "medium" | "low" | "none";
  aiCallCount: number;
  promptMaxLengthUsed?: number;
  modelAvailabilityVerified?: boolean;
}

export interface TripoModelOption {
  id: string;
  label: string;
  description: string;
  pricingKey: "h3.5-preview" | "h3.1" | "smart-mesh-p1" | "smart-mesh-p2" | "mcp-default" | "unknown";
  tier: "hd" | "standard" | "smart_mesh";
  estimatedCredits: number;
  costSource: "mcp_live_estimate" | "policy_reference";
  estimateTimestamp: string;
  estimateNote: string;
  isGuaranteedQuote: boolean;
  available: boolean;
  affordable: boolean | null;
  recommended: boolean;
  reason: string;
  toolName?: string;
}

export interface TripoPlanResponse {
  connected: boolean;
  blueprint: TripoDeepReasoningBlueprint;
  mode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh";
  options: TripoModelOption[];
  recommendedOption: TripoModelOption | null;
  verifiedBalance: number | null;
  monthlyAllowance: number | null;
  monthlyUsedEstimate: number;
  estimatedRemaining: number | null;
  toolFound: boolean;
  planId?: string;
  planToken?: string;
  planExpiresAt?: number;
  maxCreditsPerJob?: number;
  referenceFreeMonthlyCredits?: number;
  requiresConfirmation: boolean;
  autoApproveEnabled: boolean;
  autoApproveMaxCredits: number;
}

export interface TripoVisualInspectionReport {
  inspected: boolean;
  visionVerified: boolean;
  visionModel?: string;
  overallAssessment: "pass" | "needs_improvement" | "unverified";
  summary: string;
  objectIdentity: string;
  silhouetteCheck: string;
  componentPresence: string;
  proportionsCheck: string;
  geometryQuality: string;
  surfaceAndMaterials: string;
  missingOrDisconnectedParts: string[];
  defects: string[];
  targetedImprovements: Array<{
    action: string;
    reason: string;
    estimatedAdditionalCredits: number;
    requiresConfirmation: true;
  }>;
  viewsAnalyzed: string[];
  meshStats?: {
    vertexCount?: number;
    meshCount?: number;
    format?: string;
    hasTextures?: boolean;
  };
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const user = auth?.currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Let backend return 401 cleanly
  }
  return headers;
}

async function parseJsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
  const text = await res.text().catch(() => "");
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err: any = new Error(data?.error || fallbackMsg || `HTTP ${res.status}`);
    err.statusCode = res.status;
    err.code = data?.code;
    throw err;
  }
  return data as T;
}

export async function getTripoMcpStatus(): Promise<TripoMcpStatusResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/status", {
    method: "GET",
    headers,
    credentials: "include",
  });
  return parseJsonOrThrow<TripoMcpStatusResponse>(res, "Unable to fetch Tripo Studio status.");
}

export async function startTripoMcpOAuth(): Promise<{
  url: string;
  callbackUrl: string;
  scopes: string[];
  issuer: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/oauth/start", {
    method: "POST",
    headers,
    credentials: "include",
  });
  return parseJsonOrThrow(res, "Unable to start Tripo Studio OAuth.");
}

export async function verifyTripoMcpConnection(): Promise<TripoMcpStatusResponse & { ok: boolean }> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/verify", {
    method: "POST",
    headers,
    credentials: "include",
  });
  return parseJsonOrThrow(res, "Tripo Studio connection check failed.");
}

export async function refreshTripoMcpOAuth(): Promise<TripoMcpStatusResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/oauth/refresh", {
    method: "POST",
    headers,
    credentials: "include",
  });
  return parseJsonOrThrow(res, "Failed to renew Tripo Studio authorization.");
}

export async function disconnectTripoMcp(): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/disconnect", {
    method: "POST",
    headers,
    credentials: "include",
  });
  await parseJsonOrThrow(res, "Failed to disconnect Tripo Studio.");
}

export async function updateTripoMcpSettings(settings: {
  autoApproveEnabled: boolean;
  autoApproveMaxCredits: number;
  preferHdForRealistic?: boolean;
  preferredModel?: string;
}): Promise<TripoMcpStatusResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/settings", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(settings),
  });
  return parseJsonOrThrow(res, "Failed to update Tripo Studio settings.");
}

export async function planTripoMcpGeneration(input: {
  prompt: string;
  mode?: string;
  deepThinking?: boolean;
  hasReferenceImage?: boolean;
  referenceImageData?: string | null;
  userWantsSmartMesh?: boolean;
}): Promise<TripoPlanResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/plan", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to run Astra Deep Reasoning planner.");
}

export async function startTripoMcpGeneration(input: {
  planToken?: string;
  prompt: string;
  optimizedPrompt: string;
  negativePrompt?: string;
  imageUrl?: string;
  mode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh";
  selectedModel?: string;
  estimatedCredits?: number;
  confirmed: boolean;
  title?: string;
}): Promise<{
  success: boolean;
  entryId: string;
  taskId: string;
  toolName: string;
  modelSelected?: string;
  authoritativeCredits?: number;
  costSource?: "mcp_live_estimate" | "policy_reference";
  status: string;
  progress: number | null;
  modelRecord?: StoredThreeDModel | null;
  rawSummary?: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/generate", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Tripo Studio generation failed.");
}

export async function pollTripoMcpTask(taskId: string): Promise<{
  taskId: string;
  status: string;
  progress?: number | null;
  statusMessage?: string;
  modelRecord?: StoredThreeDModel | null;
  error?: string;
  refundConfirmed?: boolean;
  rawSummary?: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/3d/tripo-mcp/tasks/${encodeURIComponent(taskId)}`, {
    method: "GET",
    headers,
    credentials: "include",
  });
  return parseJsonOrThrow(res, "Failed to poll Tripo Studio task.");
}

export async function cancelTripoMcpTask(taskId: string): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch(`/api/3d/tripo-mcp/tasks/${encodeURIComponent(taskId)}/cancel`, {
    method: "POST",
    headers,
    credentials: "include",
  }).catch(() => {});
}

export async function inspectTripoMcpModel(input: {
  modelId?: string;
  prompt: string;
  blueprint?: TripoDeepReasoningBlueprint | null;
  renderedViews: Array<{ angle: string; dataUri: string }>;
  meshStats?: {
    vertexCount?: number;
    meshCount?: number;
    format?: string;
    hasTextures?: boolean;
  };
}): Promise<TripoVisualInspectionReport> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/3d/tripo-mcp/inspect", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Visual inspection failed.");
}

export function isTrustedTripoOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}
