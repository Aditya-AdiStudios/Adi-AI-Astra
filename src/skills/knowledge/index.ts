import type { SkillDefinition } from "../../types/skills";
import { buildFullSpecMarkdownPreview, buildKnowledgeModulesFromSpec } from "./loader";
import type { SkillDeepSpecification } from "./types";
import { DEVELOPMENT_KNOWLEDGE_PACKS } from "./packs/developmentPacks";
import { KNOWLEDGE_PACKS } from "./packs/knowledgePacks";
import { LANGUAGE_KNOWLEDGE_PACKS } from "./packs/languagePacks";
import { CREATIVITY_KNOWLEDGE_PACKS } from "./packs/creativityPacks";

export const ALL_KNOWLEDGE_PACKS: Record<string, SkillDeepSpecification> = {
  ...DEVELOPMENT_KNOWLEDGE_PACKS,
  ...KNOWLEDGE_PACKS,
  ...LANGUAGE_KNOWLEDGE_PACKS,
  ...CREATIVITY_KNOWLEDGE_PACKS,
};

export function getKnowledgePack(skillId: string): SkillDeepSpecification | undefined {
  return ALL_KNOWLEDGE_PACKS[skillId];
}

/**
 * Hydrates a built-in skill definition with its deep modular knowledge pack,
 * progressive knowledge layers, workflow steps, and full 20-point Markdown preview
 * while preserving existing IDs, routing fields, and custom instructions.
 */
export function hydrateSkillWithKnowledge(skill: SkillDefinition): SkillDefinition {
  const spec = ALL_KNOWLEDGE_PACKS[skill.id];
  if (!spec) return skill;

  const knowledgeModules =
    skill.knowledgeModules && skill.knowledgeModules.length > 0
      ? skill.knowledgeModules
      : buildKnowledgeModulesFromSpec(spec);

  const previewInstructions = buildFullSpecMarkdownPreview(spec);

  return {
    ...skill,
    knowledgeDomains: skill.knowledgeDomains?.length ? skill.knowledgeDomains : spec.domains,
    knowledgeModules,
    workflowSteps: skill.workflowSteps?.length ? skill.workflowSteps : spec.workflows,
    limitations: skill.limitations?.length ? skill.limitations : spec.limitationsAndUncertainty,
    collaboratesWith: skill.collaboratesWith ?? [],
    instructions:
      skill.instructions && skill.instructions.length >= previewInstructions.length
        ? skill.instructions
        : previewInstructions,
    inputExpectations: skill.inputExpectations || spec.inputRequirements,
    outputExpectations: skill.outputExpectations || spec.outputFormatting.join(" "),
    errorHandling: skill.errorHandling || spec.errorRecovery,
  };
}

export {
  buildKnowledgeModulesFromSpec,
  buildFullSpecMarkdownPreview,
  loadProgressiveKnowledge,
} from "./loader";
export type { SkillDeepSpecification, ProgressiveKnowledgeLoadResult } from "./types";
