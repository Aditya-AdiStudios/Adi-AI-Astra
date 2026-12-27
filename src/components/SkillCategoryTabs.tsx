import React from "react";
import { SKILL_CATEGORY_LABELS, type SkillCategory } from "../types/skills";

export type SkillCategoryTabValue = SkillCategory | "all";

interface SkillCategoryTabsProps {
  activeCategory: SkillCategoryTabValue;
  onChange: (category: SkillCategoryTabValue) => void;
  counts: Record<SkillCategoryTabValue, number>;
  isDarkMode?: boolean;
}

const ORDERED_CATEGORIES: SkillCategoryTabValue[] = [
  "all",
  "development",
  "knowledge",
  "language",
  "creativity",
  "custom",
];

export const SkillCategoryTabs: React.FC<SkillCategoryTabsProps> = ({
  activeCategory,
  onChange,
  counts,
  isDarkMode = true,
}) => {
  return (
    <div
      className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar"
      role="tablist"
      aria-label="Skill categories"
    >
      {ORDERED_CATEGORIES.map((cat) => {
        const isActive = activeCategory === cat;
        const label = cat === "all" ? "All Skills" : SKILL_CATEGORY_LABELS[cat];
        const count = counts[cat] || 0;
        return (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(cat)}
            className={`inline-flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all border cursor-pointer ${
              isActive
                ? "bg-gradient-to-r from-blue-600 to-pink-500 text-white border-transparent shadow-sm"
                : isDarkMode
                ? "bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.07]"
                : "bg-slate-100/90 border-slate-200 text-slate-700 hover:bg-slate-200/70"
            }`}
          >
            <span>{label}</span>
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                isActive
                  ? "bg-white/20 text-white"
                  : isDarkMode
                  ? "bg-white/10 text-zinc-400"
                  : "bg-slate-200 text-slate-600"
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
};
