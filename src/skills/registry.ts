import { DEVELOPMENT_SKILLS } from "./categories/development";
import { KNOWLEDGE_SKILLS } from "./categories/knowledge";
import { LANGUAGE_SKILLS } from "./categories/language";
import { CREATIVITY_SKILLS } from "./categories/creativity";
import type { SkillCategory, SkillDefinition } from "../types/skills";

export const BUILTIN_SKILLS: readonly SkillDefinition[] = Object.freeze([
  ...DEVELOPMENT_SKILLS,
  ...KNOWLEDGE_SKILLS,
  ...LANGUAGE_SKILLS,
  ...CREATIVITY_SKILLS,
]);

const BUILTIN_SKILL_MAP = new Map<string, SkillDefinition>(
  BUILTIN_SKILLS.map((skill) => [skill.id, skill])
);

export function getBuiltinSkills(): SkillDefinition[] {
  return [...BUILTIN_SKILLS];
}

export function getBuiltinSkillById(id: string): SkillDefinition | undefined {
  return BUILTIN_SKILL_MAP.get((id || "").trim().toLowerCase());
}

export function isBuiltinSkillId(id: string): boolean {
  return BUILTIN_SKILL_MAP.has((id || "").trim().toLowerCase());
}

export function getAllSkills(customSkills: SkillDefinition[] = []): SkillDefinition[] {
  const safeCustom = customSkills.filter(
    (s) => s && typeof s.id === "string" && s.id.trim().length > 0 && !BUILTIN_SKILL_MAP.has(s.id)
  );
  return [...BUILTIN_SKILLS, ...safeCustom];
}

export function getSkillById(
  id: string,
  customSkills: SkillDefinition[] = []
): SkillDefinition | undefined {
  const norm = (id || "").trim().toLowerCase();
  const builtin = BUILTIN_SKILL_MAP.get(norm);
  if (builtin) return builtin;
  return customSkills.find((s) => s.id.toLowerCase() === norm);
}

export function getSkillsByCategory(
  category: SkillCategory,
  customSkills: SkillDefinition[] = []
): SkillDefinition[] {
  return getAllSkills(customSkills).filter((s) => s.category === category);
}

export function getFeaturedSkills(customSkills: SkillDefinition[] = []): SkillDefinition[] {
  return getAllSkills(customSkills).filter((s) => s.featured === true);
}

export function getNewV3Skills(): SkillDefinition[] {
  return BUILTIN_SKILLS.filter((s) => s.isNewV3 === true);
}

export function getSkillSubCategories(
  category?: SkillCategory,
  customSkills: SkillDefinition[] = []
): string[] {
  const skills = category
    ? getSkillsByCategory(category, customSkills)
    : getAllSkills(customSkills);
  const unique = new Set<string>();
  for (const s of skills) {
    if (s.subCategory && s.subCategory.trim()) {
      unique.add(s.subCategory.trim());
    }
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}
