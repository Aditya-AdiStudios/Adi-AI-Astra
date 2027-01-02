import {
  SKILL_LIMITS,
  type SkillDefinition,
  type SkillKnowledgeModule,
  type SkillTaskComplexity,
} from "../../types/skills";
import type { ProgressiveKnowledgeLoadResult, SkillDeepSpecification } from "./types";

const COMPLEXITY_RANK: Record<SkillTaskComplexity, number> = {
  simple: 0,
  moderate: 1,
  complex: 2,
};

const EXAMPLE_SIGNAL_REGEX =
  /\b(example|sample|template|show me|demo|boilerplate|skeleton|format|walkthrough|how do i write)\b/i;

const PROCEDURE_SIGNAL_REGEX =
  /\b(step[- ]by[- ]step|procedure|workflow|pipeline|audit|checklist|migrate|deploy|debug|troubleshoot|architecture|design|implement|plan|roadmap|review|verify)\b/i;

export function buildKnowledgeModulesFromSpec(
  spec: SkillDeepSpecification
): SkillKnowledgeModule[] {
  const coreContent = [
    `## Role & Identity\n${spec.roleIdentity}`,
    `## Domain Expertise\n${spec.domains.map((d) => `- ${d}`).join("\n")}`,
    `## Core Quality & Verification Standards\n${spec.qualityStandards.slice(0, 4).map((q) => `- ${q}`).join("\n")}`,
    `## Operational Guardrails & Limitations\n${spec.limitationsAndUncertainty.slice(0, 3).map((l) => `- ${l}`).join("\n")}`,
    `## Output Format\n${spec.outputFormatting.slice(0, 3).map((f) => `- ${f}`).join("\n")}`,
  ].join("\n\n");

  const advancedContent = [
    `## Foundational Concepts\n${spec.foundationalConcepts.map((c) => `- ${c}`).join("\n")}`,
    `## Advanced Concepts\n${spec.advancedConcepts.map((c) => `- ${c}`).join("\n")}`,
    `## Key Terminology\n${spec.technicalTerminology.join(", ")}`,
    `## Decision-Making Frameworks\n${spec.decisionFrameworks.map((f) => `- ${f}`).join("\n")}`,
    `## Context & Tool Strategy\n- Context: ${spec.contextInterpretation}\n- Tool selection: ${spec.toolStrategy}`,
  ].join("\n\n");

  const proceduresContent = [
    `## Operational Procedures\n${spec.operationalProcedures.map((p, i) => `${i + 1}. ${p}`).join("\n")}`,
    `## Multi-Step Workflows\n${spec.workflows.map((w, i) => `${i + 1}. ${w}`).join("\n")}`,
    `## Verification Procedures\n${spec.verificationProcedures.map((v) => `- ${v}`).join("\n")}`,
    `## Error Handling & Recovery\n${spec.errorRecovery}`,
    `## Evaluation Criteria\n${spec.evaluationCriteria.map((e) => `- ${e}`).join("\n")}`,
    `## Collaboration Notes\n${spec.collaborationNotes.map((c) => `- ${c}`).join("\n")}`,
  ].join("\n\n");

  const examplesContent = [
    `## Practical Examples & Patterns\n${spec.practicalExamples.map((ex, i) => `${i + 1}. ${ex}`).join("\n")}`,
  ].join("\n\n");

  return [
    {
      id: `${spec.skillId}:core`,
      title: "Core Role & Standards",
      layer: "core",
      minComplexity: "simple",
      content: coreContent,
    },
    {
      id: `${spec.skillId}:advanced`,
      title: "Domain Knowledge & Frameworks",
      layer: "advanced",
      minComplexity: "moderate",
      content: advancedContent,
    },
    {
      id: `${spec.skillId}:procedures`,
      title: "Operational Procedures & Verification",
      layer: "procedures",
      minComplexity: "moderate",
      content: proceduresContent,
    },
    {
      id: `${spec.skillId}:examples`,
      title: "Examples & Templates",
      layer: "examples",
      minComplexity: "complex",
      content: examplesContent,
    },
    ...(spec.specializedModules || []),
  ];
}

export function buildFullSpecMarkdownPreview(spec: SkillDeepSpecification): string {
  return [
    `# ${spec.roleIdentity.split(".")[0]}`,
    `\n## 1. Identity & Role\n${spec.roleIdentity}`,
    `\n## 2. Domain Expertise\n${spec.domains.map((d) => `- ${d}`).join("\n")}`,
    `\n## 3. Foundational Concepts\n${spec.foundationalConcepts.map((c) => `- ${c}`).join("\n")}`,
    `\n## 4. Advanced Concepts\n${spec.advancedConcepts.map((c) => `- ${c}`).join("\n")}`,
    `\n## 5. Technical Terminology\n${spec.technicalTerminology.join(", ")}`,
    `\n## 6. Operational Procedures\n${spec.operationalProcedures.map((p, i) => `${i + 1}. ${p}`).join("\n")}`,
    `\n## 7. Input Requirements\n${spec.inputRequirements}`,
    `\n## 8. Context Interpretation\n${spec.contextInterpretation}`,
    `\n## 9. Tool Selection Strategy\n${spec.toolStrategy}`,
    `\n## 10. Multi-Step Workflows\n${spec.workflows.map((w, i) => `${i + 1}. ${w}`).join("\n")}`,
    `\n## 11. Decision Frameworks\n${spec.decisionFrameworks.map((d) => `- ${d}`).join("\n")}`,
    `\n## 12. Quality Standards\n${spec.qualityStandards.map((q) => `- ${q}`).join("\n")}`,
    `\n## 13. Error Handling & Recovery\n${spec.errorRecovery}`,
    `\n## 14. Verification Procedures\n${spec.verificationProcedures.map((v) => `- ${v}`).join("\n")}`,
    `\n## 15. Output Formatting\n${spec.outputFormatting.map((o) => `- ${o}`).join("\n")}`,
    `\n## 16. Practical Examples\n${spec.practicalExamples.map((e, i) => `${i + 1}. ${e}`).join("\n")}`,
    `\n## 17. Limitations & Uncertainty\n${spec.limitationsAndUncertainty.map((l) => `- ${l}`).join("\n")}`,
    `\n## 18. Collaboration\n${spec.collaborationNotes.map((c) => `- ${c}`).join("\n")}`,
    `\n## 19. Evaluation Criteria\n${spec.evaluationCriteria.map((c) => `- ${c}`).join("\n")}`,
  ].join("\n");
}

export function loadProgressiveKnowledge(
  skill: SkillDefinition,
  options: {
    prompt: string;
    complexity: SkillTaskComplexity;
    maxChars?: number;
  }
): ProgressiveKnowledgeLoadResult {
  const maxChars = options.maxChars ?? SKILL_LIMITS.MAX_KNOWLEDGE_PROMPT_CHARS_PER_SKILL;
  const promptLower = (options.prompt || "").toLowerCase();
  const complexityRank = COMPLEXITY_RANK[options.complexity];
  const wantsExamples = EXAMPLE_SIGNAL_REGEX.test(options.prompt || "");
  const wantsProcedures = PROCEDURE_SIGNAL_REGEX.test(options.prompt || "");

  const modules = skill.knowledgeModules || [];
  if (modules.length === 0) {
    const trimmed = skill.instructions.slice(0, maxChars);
    return {
      promptText: trimmed,
      loadedModuleIds: ["inline:instructions"],
      charCount: trimmed.length,
      truncated: trimmed.length < skill.instructions.length,
    };
  }

  const selected: SkillKnowledgeModule[] = [];
  for (const mod of modules) {
    if (mod.layer === "core") {
      selected.push(mod);
      continue;
    }
    const triggerHit =
      Array.isArray(mod.triggerKeywords) &&
      mod.triggerKeywords.some((kw) => kw.length >= 2 && promptLower.includes(kw.toLowerCase()));
    if (triggerHit) {
      selected.push(mod);
      continue;
    }
    if (mod.layer === "examples" || mod.layer === "templates") {
      if (wantsExamples || complexityRank >= COMPLEXITY_RANK.complex) {
        selected.push(mod);
      }
      continue;
    }
    if (mod.layer === "procedures") {
      if (wantsProcedures || complexityRank >= COMPLEXITY_RANK.moderate) {
        selected.push(mod);
      }
      continue;
    }
    const minRank = COMPLEXITY_RANK[mod.minComplexity || "moderate"];
    if (complexityRank >= minRank) {
      selected.push(mod);
    }
  }

  const refBlocks: string[] = [];
  if (skill.referenceFiles && skill.referenceFiles.length > 0) {
    for (const ref of skill.referenceFiles) {
      if (refBlocks.length >= 2) break;
      const relevant =
        ref.kind === "reference" ||
        ((ref.kind === "example" || ref.kind === "template") && wantsExamples) ||
        complexityRank >= COMPLEXITY_RANK.complex;
      if (relevant) {
        refBlocks.push(`### Reference: ${ref.path}\n${ref.content}`);
      }
    }
  }

  const parts: string[] = [];
  const loadedModuleIds: string[] = [];
  let totalChars = 0;
  let truncated = false;

  for (const mod of selected) {
    const block = mod.content;
    if (totalChars + block.length + 2 <= maxChars) {
      parts.push(block);
      loadedModuleIds.push(mod.id);
      totalChars += block.length + 2;
    } else if (loadedModuleIds.length === 0) {
      const slice = block.slice(0, maxChars);
      parts.push(slice);
      loadedModuleIds.push(mod.id);
      totalChars += slice.length;
      truncated = true;
      break;
    } else {
      truncated = true;
      break;
    }
  }

  for (const refBlock of refBlocks) {
    if (totalChars + refBlock.length + 2 <= maxChars) {
      parts.push(refBlock);
      totalChars += refBlock.length + 2;
    } else {
      truncated = true;
      break;
    }
  }

  return {
    promptText: parts.join("\n\n"),
    loadedModuleIds,
    charCount: totalChars,
    truncated,
  };
}
