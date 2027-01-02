import type { SkillKnowledgeModule } from "../../types/skills";

export interface SkillDeepSpecification {
  skillId: string;
  roleIdentity: string;
  domains: string[];
  foundationalConcepts: string[];
  advancedConcepts: string[];
  technicalTerminology: string[];
  operationalProcedures: string[];
  inputRequirements: string;
  contextInterpretation: string;
  toolStrategy: string;
  workflows: string[];
  decisionFrameworks: string[];
  qualityStandards: string[];
  errorRecovery: string;
  verificationProcedures: string[];
  outputFormatting: string[];
  practicalExamples: string[];
  limitationsAndUncertainty: string[];
  collaborationNotes: string[];
  evaluationCriteria: string[];
  specializedModules?: SkillKnowledgeModule[];
}

export interface ProgressiveKnowledgeLoadResult {
  promptText: string;
  loadedModuleIds: string[];
  charCount: number;
  truncated: boolean;
}
