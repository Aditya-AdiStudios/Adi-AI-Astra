import React from "react";
import { Eye, Pin, PinOff, Trash2 } from "lucide-react";
import {
  SKILL_CATEGORY_LABELS,
  SKILL_EXPERTISE_LABELS,
  type SkillDefinition,
} from "../types/skills";
import { SkillIcon } from "./skillIcons";

interface SkillCardProps {
  skill: SkillDefinition;
  isEnabled: boolean;
  isPinned: boolean;
  isDarkMode?: boolean;
  lastUsedAt?: number;
  onToggleEnabled: (skillId: string, nextEnabled: boolean) => void;
  onTogglePinned: (skillId: string) => void;
  onViewDetails: (skill: SkillDefinition) => void;
  onDelete?: (skillId: string) => void;
}

export const SkillCard: React.FC<SkillCardProps> = ({
  skill,
  isEnabled,
  isPinned,
  isDarkMode = true,
  lastUsedAt,
  onToggleEnabled,
  onTogglePinned,
  onViewDetails,
  onDelete,
}) => {
  const cardSurface = isDarkMode
    ? "bg-zinc-900/70 border-white/10 hover:border-blue-400/35"
    : "bg-white border-slate-200 hover:border-blue-400/50 shadow-sm";
  const titleText = isDarkMode ? "text-zinc-100" : "text-slate-900";
  const mutedText = isDarkMode ? "text-zinc-400" : "text-slate-600";

  const sourceBadge =
    skill.source === "builtin"
      ? {
          label: "Built-in",
          cls: isDarkMode ? "bg-blue-500/15 text-blue-300" : "bg-blue-100 text-blue-700",
        }
      : skill.source === "imported"
      ? {
          label: "Imported",
          cls: isDarkMode ? "bg-pink-500/15 text-pink-300" : "bg-pink-100 text-pink-700",
        }
      : {
          label: "Custom",
          cls: isDarkMode ? "bg-purple-500/15 text-purple-300" : "bg-purple-100 text-purple-700",
        };

  return (
    <div
      className={`group rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-all ${cardSurface} ${
        isEnabled ? "opacity-100" : "opacity-65"
      }`}
    >
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`p-2 rounded-xl shrink-0 border ${
                isDarkMode
                  ? "bg-gradient-to-br from-blue-500/20 to-pink-500/15 border-white/10 text-blue-300"
                  : "bg-gradient-to-br from-blue-50 to-pink-50 border-blue-200/60 text-blue-700"
              }`}
            >
              <SkillIcon icon={skill.icon} className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className={`text-sm font-bold truncate ${titleText}`}>{skill.name}</div>
              <div className={`text-[11px] truncate ${mutedText}`}>
                {skill.subCategory || SKILL_CATEGORY_LABELS[skill.category]} · v{skill.version}
              </div>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={isEnabled}
            aria-label={`Toggle ${skill.name}`}
            onClick={() => onToggleEnabled(skill.id, !isEnabled)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              isEnabled
                ? "bg-gradient-to-r from-blue-600 to-pink-500"
                : isDarkMode
                ? "bg-zinc-700"
                : "bg-slate-300"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                isEnabled ? "translate-x-[18px]" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <p className={`text-xs leading-relaxed line-clamp-2 ${mutedText}`}>
          {skill.shortDescription}
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${sourceBadge.cls}`}>
            {sourceBadge.label}
          </span>
          {skill.isNewV3 && (
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                isDarkMode
                  ? "bg-gradient-to-r from-blue-500/20 to-pink-500/20 text-pink-200 border border-pink-400/25"
                  : "bg-gradient-to-r from-blue-50 to-pink-50 text-pink-700 border border-pink-200"
              }`}
            >
              New in 3.0
            </span>
          )}
          {skill.expertiseLevel && (
            <span
              className={`text-[10px] font-medium px-2 py-0.5 rounded-md ${
                isDarkMode ? "bg-white/5 text-zinc-300" : "bg-slate-100 text-slate-700"
              }`}
            >
              {SKILL_EXPERTISE_LABELS[skill.expertiseLevel]}
            </span>
          )}
          {!isEnabled && (
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                isDarkMode ? "bg-white/10 text-zinc-400" : "bg-slate-200 text-slate-600"
              }`}
            >
              Disabled
            </span>
          )}
          {isPinned && (
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                isDarkMode ? "bg-purple-500/20 text-purple-300" : "bg-purple-100 text-purple-700"
              }`}
            >
              Pinned
            </span>
          )}
          {lastUsedAt && (
            <span className={`text-[10px] ${mutedText}`}>
              Used {new Date(lastUsedAt).toLocaleDateString()}
            </span>
          )}
        </div>
      </div>

      <div
        className={`flex items-center justify-between gap-2 pt-2.5 border-t ${
          isDarkMode ? "border-white/10" : "border-slate-100"
        }`}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onViewDetails(skill)}
            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              isDarkMode
                ? "bg-white/5 hover:bg-white/10 text-zinc-200"
                : "bg-slate-100 hover:bg-slate-200 text-slate-800"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Details
          </button>
          <button
            type="button"
            onClick={() => onTogglePinned(skill.id)}
            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              isPinned
                ? isDarkMode
                  ? "bg-purple-500/20 text-purple-200 hover:bg-purple-500/30"
                  : "bg-purple-100 text-purple-800 hover:bg-purple-200"
                : isDarkMode
                ? "bg-white/5 hover:bg-white/10 text-zinc-400"
                : "bg-slate-100 hover:bg-slate-200 text-slate-600"
            }`}
            title="Pin to keep active alongside automatic routing"
          >
            {isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
            {isPinned ? "Unpin" : "Pin"}
          </button>
        </div>

        {skill.source !== "builtin" && onDelete && (
          <button
            type="button"
            onClick={() => onDelete(skill.id)}
            className="p-1.5 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer"
            title="Uninstall custom skill"
            aria-label={`Uninstall ${skill.name}`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
