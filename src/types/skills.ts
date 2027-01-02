export type SkillCategory =
  | "development"
  | "knowledge"
  | "language"
  | "creativity"
  | "custom";

export type SkillSource = "builtin" | "custom" | "imported";

export type SkillExecutionStatus =
  | "detected"
  | "selected"
  | "loading"
  | "activated"
  | "applied"
  | "running"
  | "completed"
  | "partially_completed"
  | "failed"
  | "skipped"
  | "cancelled"
  | "blocked";

export type SkillOrchestrationStage = "gather" | "analyze" | "produce" | "review";

export const SKILL_WORKFLOW_STAGES = [
  "gather",
  "analyze",
  "plan",
  "execute",
  "review",
  "verify",
  "respond",
] as const;

export type SkillWorkflowStage = (typeof SKILL_WORKFLOW_STAGES)[number];

export type SkillExecutionMode = "sequential" | "parallel";

export type SkillExecutionKind = "instruction" | "tool_workflow" | "hybrid";

export type SkillTaskComplexity = "simple" | "moderate" | "complex";

export type SkillExpertiseLevel = "core" | "intermediate" | "advanced" | "specialist";

export type SkillKnowledgeLayer =
  | "core"
  | "advanced"
  | "procedures"
  | "examples"
  | "templates";

export interface SkillKnowledgeModule {
  id: string;
  title: string;
  layer: SkillKnowledgeLayer;
  minComplexity?: SkillTaskComplexity;
  triggerKeywords?: string[];
  content: string;
}

export interface SkillReferenceFile {
  path: string;
  title?: string;
  kind: "reference" | "example" | "template";
  content: string;
  sizeBytes?: number;
  truncated?: boolean;
}

export type SkillCompletionPolicyId =
  | "research"
  | "document"
  | "image"
  | "game"
  | "data"
  | "multilingual"
  | "codex"
  | "web"
  | "academic"
  | "security"
  | "three_d"
  | "video"
  | "database"
  | "cloud"
  | "coaching"
  | "design"
  | "docs"
  | "instruction"
  | "custom";

export type SkillCapabilityId =
  | "web_search"
  | "file_read"
  | "file_write"
  | "code_generation"
  | "code_execution"
  | "image_generation"
  | "image_editing"
  | "video_generation"
  | "audio_generation"
  | "audio_tts"
  | "speech_recognition"
  | "three_d"
  | "plugins"
  | "data_analysis"
  | "document_generation"
  | "none";

export type CapabilityStatus =
  | "configured"
  | "connected"
  | "available"
  | "unavailable"
  | "temporarily_failing";

export interface CapabilityDetail {
  id: SkillCapabilityId;
  status: CapabilityStatus;
  available: boolean;
  handlerRegistered: boolean;
  provider?: string;
  reason: string;
}

export interface RuntimeCapabilityReport {
  engine: "adi_ai" | "gemini" | "puter";
  modelId: string;
  capabilities: Record<SkillCapabilityId, CapabilityDetail>;
  availabilityMap: Record<SkillCapabilityId, boolean>;
  degradedCapabilities: SkillCapabilityId[];
  resolvedAt: number;
}

export type SkillToolPermission =
  | "web_search"
  | "file_read"
  | "code_generation"
  | "image_generation"
  | "audio_tts"
  | "three_d"
  | "plugins"
  | "none";

export const SENSITIVE_SKILL_TOOL_PERMISSIONS: ReadonlySet<SkillToolPermission> = new Set([
  "web_search",
  "file_read",
  "image_generation",
  "plugins",
]);

export const SENSITIVE_SKILL_CAPABILITIES: ReadonlySet<SkillCapabilityId> = new Set([
  "web_search",
  "file_read",
  "file_write",
  "code_execution",
  "image_generation",
  "image_editing",
  "plugins",
]);

export interface SkillDefinition {
  id: string;
  name: string;
  shortDescription: string;
  description: string;
  icon: string;
  category: SkillCategory;
  subCategory?: string;
  expertiseLevel?: SkillExpertiseLevel;
  featured?: boolean;
  isNewV3?: boolean;
  version: string;
  source: SkillSource;
  instructions: string;
  keywords: string[];
  intentPatterns: string[];
  semanticConcepts?: string[];
  toolPermissions: SkillToolPermission[];
  requiresAnyTool?: SkillToolPermission[];
  requiredCapabilities?: SkillCapabilityId[];
  optionalCapabilities?: SkillCapabilityId[];
  exampleTasks?: string[];
  completionPolicyId?: SkillCompletionPolicyId;
  executionKind?: SkillExecutionKind;
  inputExpectations: string;
  outputExpectations: string;
  errorHandling: string;
  priority: number;
  stage: SkillOrchestrationStage;
  workflowStage?: SkillWorkflowStage;
  dependencies?: string[];
  collaboratesWith?: string[];
  knowledgeDomains?: string[];
  knowledgeModules?: SkillKnowledgeModule[];
  workflowSteps?: string[];
  limitations?: string[];
  referenceFiles?: SkillReferenceFile[];
  enabledByDefault?: boolean;
  trusted: boolean;
  approvedToolPermissions?: SkillToolPermission[];
  validationWarnings?: string[];
  author?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface SkillExecutionRecord {
  executionId: string;
  requestId?: string;
  skillId: string;
  skillName: string;
  skillIcon: string;
  skillVersion: string;
  source: SkillSource;
  stage: SkillOrchestrationStage;
  workflowStage?: SkillWorkflowStage;
  mode: SkillExecutionMode;
  executionKind?: SkillExecutionKind;
  complexity?: SkillTaskComplexity;
  status: SkillExecutionStatus;
  startTimestamp: number;
  endTimestamp?: number;
  durationMs?: number;
  requiredCapabilities?: SkillCapabilityId[];
  availableCapabilities?: SkillCapabilityId[];
  loadedKnowledgeModules?: string[];
  actualToolCalls?: string[];
  verifiedOutputs?: string[];
  contributionSummary?: string;
  partialReason?: string;
  error?: string;
  toolCheckNote?: string;
  manual?: boolean;
  sessionId?: string;
  messageId?: string;
  promptExcerpt?: string;
}

export interface SkillPreferences {
  autoSkillsEnabled: boolean;
  showActivityIndicator: boolean;
  maxActiveSkills: number;
  disabledSkillIds: string[];
  pinnedManualSkillIds: string[];
  updatedAt: number;
}

export const DEFAULT_SKILL_PREFERENCES: SkillPreferences = {
  autoSkillsEnabled: true,
  showActivityIndicator: true,
  maxActiveSkills: 3,
  disabledSkillIds: [],
  pinnedManualSkillIds: [],
  updatedAt: 0,
};

export interface SkillToolAvailability {
  web_search: boolean;
  file_read: boolean;
  code_generation: boolean;
  image_generation: boolean;
  audio_tts: boolean;
  three_d: boolean;
  plugins: boolean;
  none: boolean;
  file_write?: boolean;
  code_execution?: boolean;
  image_editing?: boolean;
  video_generation?: boolean;
  audio_generation?: boolean;
  speech_recognition?: boolean;
  data_analysis?: boolean;
  document_generation?: boolean;
}

export interface SelectedSkillPlanItem {
  skill: SkillDefinition;
  score: number;
  semanticScore?: number;
  reason: string;
  manual: boolean;
  stage: SkillOrchestrationStage;
  workflowStage: SkillWorkflowStage;
  mode: SkillExecutionMode;
  dependsOn?: string[];
  loadedKnowledgeModules?: string[];
  missingRequiredTools: SkillToolPermission[];
  missingRequiredCapabilities: SkillCapabilityId[];
  availableCapabilities: SkillCapabilityId[];
  blockedByPermission?: boolean;
}

export interface SkillRoutingPlan {
  requestId: string;
  isSimpleGreetingOrBasic: boolean;
  complexity?: SkillTaskComplexity;
  routingMethod?: "deterministic" | "hybrid" | "hybrid_model";
  orchestrationMode: "none" | "single" | "parallel" | "sequential" | "hybrid";
  workflowStages?: SkillWorkflowStage[];
  selectedSkills: SelectedSkillPlanItem[];
  skippedReasons: Array<{ skillId: string; reason: string; code?: string }>;
  toolAvailability: SkillToolAvailability;
  capabilityReport?: RuntimeCapabilityReport;
}

export interface SkillImportValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  securityFindings?: string[];
  requiresApprovalFor: SkillToolPermission[];
  missingDependencies?: string[];
  duplicateOfSkillId?: string;
  parsedSkill?: SkillDefinition;
  sourceType?: "markdown" | "zip";
  packageFiles?: string[];
  ignoredFiles?: string[];
  blockedFiles?: string[];
  referenceFiles?: SkillReferenceFile[];
}

export const SKILL_SYSTEM_VERSION = "3.0.0";
export const SKILL_LIMITS = {
  MIN_ACTIVE_SKILLS: 1,
  MAX_ACTIVE_SKILLS_HARD: 5,
  DEFAULT_MAX_ACTIVE_SKILLS: 3,
  MAX_CUSTOM_SKILLS: 40,
  MAX_HISTORY_RECORDS: 120,
  MAX_IMPORTED_INSTRUCTION_CHARS: 12000,
  MAX_KNOWLEDGE_PROMPT_CHARS_PER_SKILL: 3400,
  MAX_REFERENCE_FILES: 8,
  MAX_REFERENCE_FILE_CHARS: 3000,
  MAX_SKILL_NAME_LEN: 64,
  MAX_SKILL_DESC_LEN: 320,
  MAX_ZIP_BYTES: 2 * 1024 * 1024,
  MAX_ZIP_UNCOMPRESSED_BYTES: 4 * 1024 * 1024,
  MAX_ZIP_ENTRIES: 40,
} as const;

export const SKILL_TOOL_LABELS: Record<SkillToolPermission, string> = {
  web_search: "Live Web Search",
  file_read: "File & Document Reading",
  code_generation: "Code Generation",
  image_generation: "Image Generation",
  audio_tts: "Voice & TTS",
  three_d: "3D Creation",
  plugins: "Connected Plugins",
  none: "Reasoning Only",
};

export const SKILL_CAPABILITY_LABELS: Record<SkillCapabilityId, string> = {
  web_search: "Live Web Search",
  file_read: "File & Document Reading",
  file_write: "File Writing / Export",
  code_generation: "Code Generation",
  code_execution: "Code Execution / Sandbox",
  image_generation: "Image Generation",
  image_editing: "Image Editing",
  video_generation: "Video Generation",
  audio_generation: "Audio / Music Generation",
  audio_tts: "Text-to-Speech (TTS)",
  speech_recognition: "Speech Recognition (STT)",
  three_d: "3D Creation",
  plugins: "Connected Plugins",
  data_analysis: "Dataset Processing",
  document_generation: "Document Generation",
  none: "Reasoning Only",
};

export const SKILL_CATEGORY_LABELS: Record<SkillCategory, string> = {
  development: "Development & Technology",
  knowledge: "Knowledge & Intelligence",
  language: "Language & Communication",
  creativity: "Creativity & Productivity",
  custom: "Custom & Imported",
};

export const SKILL_EXPERTISE_LABELS: Record<SkillExpertiseLevel, string> = {
  core: "Core",
  intermediate: "Intermediate",
  advanced: "Advanced",
  specialist: "Specialist",
};

export const SKILL_WORKFLOW_STAGE_LABELS: Record<SkillWorkflowStage, string> = {
  gather: "Gather",
  analyze: "Analyze",
  plan: "Plan",
  execute: "Execute",
  review: "Review",
  verify: "Verify",
  respond: "Respond",
};

export const ALL_SKILL_CAPABILITY_IDS: readonly SkillCapabilityId[] = Object.freeze([
  "web_search",
  "file_read",
  "file_write",
  "code_generation",
  "code_execution",
  "image_generation",
  "image_editing",
  "video_generation",
  "audio_generation",
  "audio_tts",
  "speech_recognition",
  "three_d",
  "plugins",
  "data_analysis",
  "document_generation",
  "none",
]);
