export const TRIPO_MCP_SERVER_URL = "https://msapi.tripo3d.ai/mcp";
export const TRIPO_MCP_PROTECTED_RESOURCE_URL =
  "https://msapi.tripo3d.ai/.well-known/oauth-protected-resource/mcp";
export const TRIPO_MCP_FREE_MONTHLY_CREDITS_REFERENCE = 200;
/** Kept as alias for backwards compatibility; represents unverified informational reference only. */
export const TRIPO_MCP_FREE_MONTHLY_CREDITS = TRIPO_MCP_FREE_MONTHLY_CREDITS_REFERENCE;
export const TRIPO_MCP_AUTH_RENEWAL_DAYS = 30;
export const TRIPO_MCP_AUTH_RENEWAL_MS = TRIPO_MCP_AUTH_RENEWAL_DAYS * 24 * 60 * 60 * 1000;
export const TRIPO_MCP_DEFAULT_MAX_JOB_CREDITS = 150;
export const TRIPO_PRICING_POLICY_VERIFIED_AT = "2027-01-01T00:00:00.000Z";
export const TRIPO_PRICING_POLICY_SOURCE_URL = "https://www.tripo3d.ai/pricing";

export type TripoPricingModelKey =
  | "h3.5-preview"
  | "h3.1"
  | "smart-mesh-p1"
  | "smart-mesh-p2"
  | "mcp-default"
  | "unknown";

export interface TripoProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  scopes_supported?: string[];
}

export interface TripoAuthServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  userinfo_endpoint?: string;
  jwks_uri?: string;
  scopes_supported?: string[];
  response_types_supported?: string[];
  grant_types_supported?: string[];
  code_challenge_methods_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
}

export interface TripoOAuthDiscoveryResult {
  mcpServerUrl: string;
  resource: string;
  protectedResourceMetadata: TripoProtectedResourceMetadata;
  authServerMetadata: TripoAuthServerMetadata;
  discoveredAt: number;
}

export interface TripoDynamicClientRecord {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  registeredAt: number;
  issuer: string;
}

export interface TripoMcpToolSchemaProperty {
  type?: string | string[];
  description?: string;
  enum?: Array<string | number | boolean>;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  items?: Record<string, unknown>;
}

export interface TripoMcpToolInfo {
  name: string;
  description: string;
  inputSchema: {
    type?: string;
    properties?: Record<string, TripoMcpToolSchemaProperty>;
    required?: string[];
    additionalProperties?: boolean;
  };
  annotations?: Record<string, unknown>;
  capabilityTags: TripoMcpCapabilityTag[];
}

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

export interface TripoCreditBalanceInfo {
  verified: boolean;
  availableCredits: number | null;
  /** Verified monthly allowance ONLY when reported by Tripo; null when unverified. */
  monthlyAllowance: number | null;
  /** Informational baseline for Free plan accounts (never treated as a verified balance). */
  referenceFreeMonthlyCredits?: number;
  planName?: string;
  rawSummary?: string;
  fetchedAt?: number;
  source: "mcp_tool" | "unavailable";
}

export interface TripoUsageHistoryEntry {
  id: string;
  taskId?: string;
  planId?: string;
  prompt: string;
  operation: string;
  modelSelected?: string;
  generationMode?: string;
  estimatedCredits: number;
  costSource?: "mcp_live_estimate" | "policy_reference";
  actualCredits?: number;
  status: "pending" | "completed" | "failed" | "cancelled";
  refundConfirmed?: boolean;
  modelId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TripoUserSpendingSettings {
  autoApproveEnabled: boolean;
  autoApproveMaxCredits: number;
  maxCreditsPerJob: number;
  preferredModel?: string;
  preferHdForRealistic: boolean;
}

export interface StoredTripoMcpConnection {
  userId: string;
  status: "connected" | "expired" | "revoked" | "error";
  mcpServerUrl: string;
  resource: string;
  issuer: string;
  clientId: string;
  encryptedClientSecret?: string;
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  redirectUri: string;
  encryptedAccessToken: string;
  encryptedRefreshToken?: string;
  tokenType: string;
  scopes: string[];
  expiresAt?: number;
  authorizedAt: number;
  renewalDueAt: number;
  lastVerifiedAt?: number;
  lastError?: string;
  accountLabel?: string;
  discoveredTools: TripoMcpToolInfo[];
  capabilities: TripoMcpCapabilitySummary;
  balance: TripoCreditBalanceInfo;
  settings: TripoUserSpendingSettings;
  usageHistory: TripoUsageHistoryEntry[];
  updatedAt: number;
}

export interface PublicTripoMcpStatus {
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
    inputSchema: TripoMcpToolInfo["inputSchema"];
  }>;
  capabilities: TripoMcpCapabilitySummary;
  balance: TripoCreditBalanceInfo;
  monthlyUsedEstimate: number;
  settings: TripoUserSpendingSettings;
  recentTasks: TripoUsageHistoryEntry[];
  monthlyHistory: TripoUsageHistoryEntry[];
  requiresReauth: boolean;
  persistenceMode?: string;
  persistenceReady?: boolean;
}

export interface DeepReasoningStage {
  stage: number;
  name: string;
  status: "completed" | "fallback";
  output: string;
}

export interface DeepReasoningBlueprint {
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
  /** Structured analysis sections produced in a single AI call (or local template fallback). */
  stages: DeepReasoningStage[];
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
  pricingKey: TripoPricingModelKey;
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

export interface SignedTripoGenerationPlan {
  planId: string;
  userId: string;
  mode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh";
  maxCreditsPerJob: number;
  allowedModels: Record<
    string,
    {
      pricingKey: TripoPricingModelKey;
      estimatedCredits: number;
      costSource: "mcp_live_estimate" | "policy_reference";
      estimateTimestamp: string;
      toolName: string;
    }
  >;
  issuedAt: number;
  expiresAt: number;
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
