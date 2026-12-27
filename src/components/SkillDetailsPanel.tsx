import React from "react";
import { motion } from "motion/react";
import {
  CheckCircle2,
  Pin,
  PinOff,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  SENSITIVE_SKILL_TOOL_PERMISSIONS,
  SKILL_CAPABILITY_LABELS,
  SKILL_CATEGORY_LABELS,
  SKILL_TOOL_LABELS,
  type RuntimeCapabilityReport,
  type SkillCapabilityId,
  type SkillDefinition,
  type SkillToolPermission,
} from "../types/skills";
import { SkillIcon } from "./skillIcons";

interface SkillDetailsPanelProps {
  skill: SkillDefinition;
  isEnabled: boolean;
  isPinned: boolean;
  capabilityReport?: RuntimeCapabilityReport;
  isDarkMode?: boolean;
  onClose: () => void;
  onToggleEnabled: (skillId: string, nextEnabled: boolean) => void;
  onTogglePinned: (skillId: string) => void;
  onToggleApprovedTool?: (skill: SkillDefinition, tool: SkillToolPermission) => void;
  onDelete?: (skillId: string) => void;
}

export const SkillDetailsPanel: React.FC<SkillDetailsPanelProps> = ({
  skill,
  isEnabled,
  isPinned,
  capabilityReport,
  isDarkMode = true,
  onClose,
  onToggleEnabled,
  onTogglePinned,
  onToggleApprovedTool,
  onDelete,
}) => {
  const surface = isDarkMode
    ? "bg-zinc-900 border-white/15 text-zinc-100"
    : "bg-white border-slate-200 text-slate-900";
  const subSurface = isDarkMode
    ? "bg-white/[0.03] border-white/10"
    : "bg-slate-50 border-slate-200";
  const muted = isDarkMode ? "text-zinc-400" : "text-slate-600";
  const codeBg = isDarkMode
    ? "bg-zinc-950/80 border-white/10 text-zinc-200"
    : "bg-slate-100 border-slate-200 text-slate-800";

  const requiredCaps: SkillCapabilityId[] =
    skill.requiredCapabilities && skill.requiredCapabilities.length > 0
      ? skill.requiredCapabilities
      : (skill.toolPermissions as SkillCapabilityId[]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[140] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        className={`w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-3xl border p-5 sm:p-6 space-y-4 ${surface}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`p-2.5 rounded-2xl shrink-0 border ${
                isDarkMode
                  ? "bg-gradient-to-br from-blue-500/20 to-pink-500/15 border-white/10 text-blue-300"
                  : "bg-gradient-to-br from-blue-50 to-pink-50 border-blue-200 text-blue-700"
              }`}
            >
              <SkillIcon icon={skill.icon} className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h4 className="text-base sm:text-lg font-bold truncate">{skill.name}</h4>
              <p className={`text-xs truncate ${muted}`}>
                {SKILL_CATEGORY_LABELS[skill.category]} · v{skill.version}
                {skill.author ? ` · by ${skill.author}` : ""} ·{" "}
                {skill.trusted ? "Built-in trusted" : `${skill.source} (isolated)`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close skill details"
            className={`p-1.5 rounded-lg cursor-pointer ${
              isDarkMode ? "hover:bg-white/10" : "hover:bg-slate-100"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className={`text-xs sm:text-sm leading-relaxed ${muted}`}>{skill.description}</p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleEnabled(skill.id, !isEnabled)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              isEnabled
                ? "bg-gradient-to-r from-blue-600 to-pink-500 text-white"
                : isDarkMode
                ? "bg-white/10 text-zinc-200 hover:bg-white/15"
                : "bg-slate-200 text-slate-800 hover:bg-slate-300"
            }`}
          >
            {isEnabled ? "Enabled" : "Enable skill"}
          </button>
          <button
            type="button"
            onClick={() => onTogglePinned(skill.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
              isPinned
                ? isDarkMode
                  ? "border-purple-400/40 bg-purple-500/20 text-purple-200"
                  : "border-purple-300 bg-purple-100 text-purple-800"
                : isDarkMode
                ? "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            {isPinned ? "Unpin manual skill" : "Pin for manual activation"}
          </button>
          {skill.source !== "builtin" && onDelete && (
            <button
              type="button"
              onClick={() => onDelete(skill.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 text-xs font-semibold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Uninstall
            </button>
          )}
        </div>

        {!skill.trusted && (
          <div className={`rounded-2xl border p-3 text-xs flex items-start gap-2 ${subSurface}`}>
            <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div className={muted}>
              Isolated custom/imported skill. Runs strictly inside an untrusted guidance block,
              never executes scripts, and cannot access unapproved sensitive tools.
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className={`rounded-2xl border p-3 ${subSurface}`}>
            <div className="font-semibold mb-1">Input expectations</div>
            <p className={`leading-relaxed ${muted}`}>{skill.inputExpectations}</p>
          </div>
          <div className={`rounded-2xl border p-3 ${subSurface}`}>
            <div className="font-semibold mb-1">Output expectations</div>
            <p className={`leading-relaxed ${muted}`}>{skill.outputExpectations}</p>
          </div>
        </div>

        {skill.exampleTasks && skill.exampleTasks.length > 0 && (
          <div className={`rounded-2xl border p-3 text-xs ${subSurface}`}>
            <div className="font-semibold mb-1.5">Example tasks</div>
            <ul className={`space-y-1 list-disc list-inside ${muted}`}>
              {skill.exampleTasks.map((task, idx) => (
                <li key={idx}>{task}</li>
              ))}
            </ul>
          </div>
        )}

        <div className={`rounded-2xl border p-3 text-xs space-y-2 ${subSurface}`}>
          <div className="font-semibold">Required capabilities &amp; live status</div>
          <div className="flex flex-wrap gap-2">
            {requiredCaps.map((cap) => {
              const detail = capabilityReport?.capabilities[cap];
              const isOk = detail ? detail.available : cap === "none";
              return (
                <div
                  key={cap}
                  title={detail?.reason || ""}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] ${
                    isOk
                      ? isDarkMode
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : isDarkMode
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                      : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  {isOk ? (
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                  ) : (
                    <XCircle className="w-3 h-3 shrink-0" />
                  )}
                  <span>{SKILL_CAPABILITY_LABELS[cap]}</span>
                  {detail && (
                    <span className="opacity-75 text-[10px]">({detail.status.replace("_", " ")})</span>
                  )}
                </div>
              );
            })}
          </div>
          {skill.optionalCapabilities && skill.optionalCapabilities.length > 0 && (
            <div className="pt-1">
              <div className={`text-[11px] font-medium mb-1 ${muted}`}>Optional capabilities</div>
              <div className="flex flex-wrap gap-1.5">
                {skill.optionalCapabilities.map((cap) => (
                  <span
                    key={cap}
                    className={`px-2 py-0.5 rounded-md text-[10px] border ${
                      isDarkMode
                        ? "border-white/10 text-zinc-400"
                        : "border-slate-200 text-slate-600"
                    }`}
                  >
                    {SKILL_CAPABILITY_LABELS[cap]}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className={`rounded-2xl border p-3 text-xs ${subSurface}`}>
          <div className="font-semibold mb-1.5">Tool permissions</div>
          <div className="flex flex-wrap gap-2">
            {skill.toolPermissions.map((tool) => {
              const isSensitive = SENSITIVE_SKILL_TOOL_PERMISSIONS.has(tool);
              const isApproved =
                skill.trusted ||
                !isSensitive ||
                (skill.approvedToolPermissions || []).includes(tool);
              return (
                <div
                  key={tool}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] ${
                    isApproved
                      ? isDarkMode
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : isDarkMode
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                      : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  {!skill.trusted && isSensitive && onToggleApprovedTool ? (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isApproved}
                        onChange={() => onToggleApprovedTool(skill, tool)}
                        className="rounded accent-blue-600"
                      />
                      <span>{SKILL_TOOL_LABELS[tool]}</span>
                    </label>
                  ) : (
                    <span>{SKILL_TOOL_LABELS[tool]}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold mb-1.5">SKILL.md Instructions</div>
          <pre
            className={`rounded-2xl border p-3 text-[11px] leading-relaxed whitespace-pre-wrap font-mono max-h-56 overflow-y-auto ${codeBg}`}
          >
            {skill.instructions}
          </pre>
        </div>
      </motion.div>
    </motion.div>
  );
};
