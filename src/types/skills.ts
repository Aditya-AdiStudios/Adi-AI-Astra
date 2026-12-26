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
  | "running"
  | "completed"
  | "failed"
  | "partially_completed";

export type SkillOrchestrationStage = "gather" | "analyze" | "produce" | "review";

export type SkillExecutionMode = "sequential" | "parallel";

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

export interface SkillDefinition {
  id: string;
  name: string;
  shortDescription: string;
  description: string;
  icon: string;
  category: SkillCategory;
  version: string;
  source: SkillSource;
  instructions: string;
  keywords: string[];
  intentPatterns: string[];
  toolPermissions: SkillToolPermission[];
  requiresAnyTool?: SkillToolPermission[];
  inputExpectations: string;
  outputExpectations: string;
  errorHandling: string;
  priority: number;
  stage: SkillOrchestrationStage;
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
  skillId: string;
  skillName: string;
  skillIcon: string;
  skillVersion: string;
  source: SkillSource;
  stage: SkillOrchestrationStage;
  mode: SkillExecutionMode;
  status: SkillExecutionStatus;
  startTimestamp: number;
  endTimestamp?: number;
  durationMs?: number;
  contributionSummary?: string;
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
}

export interface SelectedSkillPlanItem {
  skill: SkillDefinition;
  score: number;
  reason: string;
  manual: boolean;
  stage: SkillOrchestrationStage;
  mode: SkillExecutionMode;
  missingRequiredTools: SkillToolPermission[];
}

export interface SkillRoutingPlan {
  requestId: string;
  isSimpleGreetingOrBasic: boolean;
  orchestrationMode: "none" | "single" | "parallel" | "sequential" | "hybrid";
  selectedSkills: SelectedSkillPlanItem[];
  skippedReasons: Array<{ skillId: string; reason: string }>;
  toolAvailability: SkillToolAvailability;
}

export interface SkillImportValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  requiresApprovalFor: SkillToolPermission[];
  parsedSkill?: SkillDefinition;
}

export const SKILL_SYSTEM_VERSION = "1.0.0";
export const SKILL_LIMITS = {
  MIN_ACTIVE_SKILLS: 1,
  MAX_ACTIVE_SKILLS_HARD: 5,
  DEFAULT_MAX_ACTIVE_SKILLS: 3,
  MAX_CUSTOM_SKILLS: 40,
  MAX_HISTORY_RECORDS: 120,
  MAX_IMPORTED_INSTRUCTION_CHARS: 12000,
  MAX_SKILL_NAME_LEN: 64,
  MAX_SKILL_DESC_LEN: 320,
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

export const SKILL_CATEGORY_LABELS: Record<SkillCategory, string> = {
  development: "Development & Technology",
  knowledge: "Knowledge & Intelligence",
  language: "Language & Communication",
  creativity: "Creativity & Productivity",
  custom: "Custom & Imported",
};
