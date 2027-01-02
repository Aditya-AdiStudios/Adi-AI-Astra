import type { SkillCategory } from "../types/skills";

export interface SkillCategorySpec {
  id: SkillCategory;
  label: string;
  shortLabel: string;
  description: string;
  subCategories: string[];
}

export interface PlannedCategoryExtension {
  id: string;
  label: string;
  description: string;
  suggestedHostCategory: SkillCategory;
}

export const SKILL_CATEGORY_REGISTRY: readonly SkillCategorySpec[] = Object.freeze([
  {
    id: "development",
    label: "Development & Technology",
    shortLabel: "Dev & Tech",
    description: "Software engineering, web, games, security, cloud/DevOps, databases, and data analysis.",
    subCategories: [
      "Software Engineering",
      "Web Development",
      "Game Development",
      "Data & Analytics",
      "Security & AppSec",
      "Cloud & Infrastructure",
      "Databases & Data Modeling",
    ],
  },
  {
    id: "knowledge",
    label: "Knowledge & Intelligence",
    shortLabel: "Knowledge",
    description: "Live research, reasoning, math, general knowledge, astronomy/space, and academic curricula.",
    subCategories: [
      "Research & Verification",
      "Logic & Analysis",
      "Mathematics & STEM",
      "General Knowledge",
      "Astronomy & Space",
      "Academics & Exams",
    ],
  },
  {
    id: "language",
    label: "Language & Communication",
    shortLabel: "Language",
    description: "22 Indian languages, writing, summarization, tutoring, spoken English coaching, and technical docs.",
    subCategories: [
      "Translation & Localization",
      "Editorial Writing",
      "Synthesis & Summarization",
      "Coaching & Learning",
      "English Coaching",
      "Technical Writing",
    ],
  },
  {
    id: "creativity",
    label: "Creativity & Productivity",
    shortLabel: "Creative",
    description: "Creative direction, image/video/3D production, UI/UX product design, documents, and planning.",
    subCategories: [
      "Creative Direction",
      "Image & Visual Art",
      "3D & Technical Art",
      "Video & Media",
      "UI/UX & Product",
      "Documents & Publishing",
      "Planning & Strategy",
    ],
  },
  {
    id: "custom",
    label: "Custom & Imported",
    shortLabel: "Custom",
    description: "User-installed SKILL.md and .zip skills running inside strict untrusted isolation.",
    subCategories: ["Imported", "Custom"],
  },
]);

export const PLANNED_FUTURE_CATEGORIES: readonly PlannedCategoryExtension[] = Object.freeze([
  { id: "business", label: "Business & Entrepreneurship", description: "Strategy, operations, pitch decks, and go-to-market analysis.", suggestedHostCategory: "creativity" },
  { id: "science_engineering", label: "Science & Engineering", description: "Physics, chemistry, materials, and applied engineering workflows.", suggestedHostCategory: "knowledge" },
  { id: "finance", label: "Finance & Economics", description: "Personal finance education, modeling, and macroeconomics.", suggestedHostCategory: "knowledge" },
  { id: "marketing", label: "Marketing & Branding", description: "Positioning, campaigns, SEO content, and brand systems.", suggestedHostCategory: "creativity" },
  { id: "legal_info", label: "Legal Information Assistant", description: "Plain-language legal literacy and clause checklists (non-advisory).", suggestedHostCategory: "knowledge" },
  { id: "productivity", label: "Productivity & Personal Organization", description: "Workflows, time management, and personal knowledge systems.", suggestedHostCategory: "creativity" },
  { id: "creative_writing", label: "Creative Writing & Storytelling", description: "Fiction craft, character arcs, dialogue, and worldbuilding.", suggestedHostCategory: "language" },
  { id: "electronics_robotics", label: "Electronics & Robotics", description: "Embedded systems, Arduino/ESP32, circuits, and ROS fundamentals.", suggestedHostCategory: "development" },
  { id: "mobile_dev", label: "Mobile Application Development", description: "Android, iOS, Kotlin, Swift, React Native, and Flutter engineering.", suggestedHostCategory: "development" },
  { id: "math_stats", label: "Mathematics & Statistics", description: "Proofs, statistical inference, stochastic processes, and numerical methods.", suggestedHostCategory: "knowledge" },
]);

export function getCategorySpec(id: SkillCategory): SkillCategorySpec | undefined {
  return SKILL_CATEGORY_REGISTRY.find((c) => c.id === id);
}

export function isValidSkillCategory(id: string): id is SkillCategory {
  return SKILL_CATEGORY_REGISTRY.some((c) => c.id === id);
}
