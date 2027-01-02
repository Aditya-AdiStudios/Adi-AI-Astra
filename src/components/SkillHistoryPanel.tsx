import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  SKILL_LIMITS,
  type SkillExecutionRecord,
  type SkillExecutionStatus,
} from "../types/skills";
import { SkillIcon } from "./skillIcons";

export type SkillHistoryFilter =
  | "all"
  | "completed"
  | "partially_completed"
  | "failed"
  | "cancelled";

interface SkillHistoryPanelProps {
  history: SkillExecutionRecord[];
  isDarkMode?: boolean;
  onClearHistory: () => void;
}

function formatDuration(ms?: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function getStatusMeta(status: SkillExecutionStatus) {
  switch (status) {
    case "completed":
      return { label: "Completed", cls: "text-emerald-500", icon: CheckCircle2 };
    case "applied":
      return { label: "Applied", cls: "text-blue-500", icon: Sparkles };
    case "partially_completed":
      return { label: "Partially completed", cls: "text-amber-500", icon: AlertTriangle };
    case "cancelled":
      return { label: "Cancelled", cls: "text-zinc-400", icon: Ban };
    case "blocked":
      return { label: "Blocked", cls: "text-orange-500", icon: AlertTriangle };
    case "failed":
    default:
      return { label: "Failed", cls: "text-rose-500", icon: XCircle };
  }
}

export const SkillHistoryPanel: React.FC<SkillHistoryPanelProps> = ({
  history,
  isDarkMode = true,
  onClearHistory,
}) => {
  const [filter, setFilter] = useState<SkillHistoryFilter>("all");

  const filtered = useMemo(() => {
    if (filter === "all") return history;
    if (filter === "completed") {
      return history.filter((r) => r.status === "completed" || r.status === "applied");
    }
    return history.filter((r) => r.status === filter);
  }, [history, filter]);

  const subSurface = isDarkMode
    ? "bg-white/[0.03] border-white/10"
    : "bg-slate-50 border-slate-200";
  const titleText = isDarkMode ? "text-zinc-100" : "text-slate-900";
  const mutedText = isDarkMode ? "text-zinc-400" : "text-slate-600";

  const filters: Array<{ id: SkillHistoryFilter; label: string }> = [
    { id: "all", label: "All" },
    { id: "completed", label: "Completed" },
    { id: "partially_completed", label: "Partial" },
    { id: "failed", label: "Failed" },
    { id: "cancelled", label: "Cancelled" },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {filters.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? "bg-gradient-to-r from-blue-600 to-pink-500 text-white"
                    : isDarkMode
                    ? "bg-white/5 text-zinc-400 hover:bg-white/10"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {history.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="text-[11px] font-medium text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 self-start sm:self-auto cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            Clear history
          </button>
        )}
      </div>

      <p className={`text-[11px] ${mutedText}`}>
        Showing verified local execution records for this profile (max{" "}
        {SKILL_LIMITS.MAX_HISTORY_RECORDS}).
      </p>

      {filtered.length === 0 ? (
        <div className={`rounded-2xl border p-6 text-center text-xs ${subSurface} ${mutedText}`}>
          {history.length === 0
            ? "No skill executions recorded yet. Send a task in chat to see real skill activity here."
            : "No execution records match this filter."}
        </div>
      ) : (
        <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
          {filtered.map((rec) => {
            const meta = getStatusMeta(rec.status);
            const StatusIcon = meta.icon;
            const duration = formatDuration(rec.durationMs);
            return (
              <div key={rec.executionId} className={`rounded-2xl border p-3 text-xs space-y-1.5 ${subSurface}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <SkillIcon icon={rec.skillIcon} className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span className={`font-semibold truncate ${titleText}`}>{rec.skillName}</span>
                    <span className={`text-[10px] hidden sm:inline ${mutedText}`}>
                      {new Date(rec.startTimestamp).toLocaleString()}
                    </span>
                  </div>
                  <div className={`inline-flex items-center gap-1 text-[10px] font-semibold shrink-0 ${meta.cls}`}>
                    {duration && (
                      <span className={`inline-flex items-center gap-0.5 mr-1 ${mutedText}`}>
                        <Clock className="w-2.5 h-2.5" />
                        {duration}
                      </span>
                    )}
                    <StatusIcon className="w-3 h-3 shrink-0" />
                    <span>{meta.label}</span>
                  </div>
                </div>

                <div className={`text-[10px] sm:hidden ${mutedText}`}>
                  {new Date(rec.startTimestamp).toLocaleString()}
                </div>

                {rec.promptExcerpt && (
                  <p className={`text-[11px] truncate ${mutedText}`}>
                    Task: {rec.promptExcerpt}
                  </p>
                )}

                {(rec.workflowStage || rec.complexity || (rec.loadedKnowledgeModules && rec.loadedKnowledgeModules.length > 0)) && (
                  <div className={`flex flex-wrap items-center gap-1.5 text-[10px] ${mutedText}`}>
                    {rec.workflowStage && (
                      <span
                        className={`px-1.5 py-0.5 rounded capitalize ${
                          isDarkMode ? "bg-white/5 text-zinc-300" : "bg-slate-200/70 text-slate-700"
                        }`}
                      >
                        Stage: {rec.workflowStage}
                      </span>
                    )}
                    {rec.complexity && (
                      <span
                        className={`px-1.5 py-0.5 rounded capitalize ${
                          isDarkMode ? "bg-white/5 text-zinc-300" : "bg-slate-200/70 text-slate-700"
                        }`}
                      >
                        {rec.complexity}
                      </span>
                    )}
                    {rec.loadedKnowledgeModules && rec.loadedKnowledgeModules.length > 0 && (
                      <span>
                        {rec.loadedKnowledgeModules.length} knowledge{" "}
                        {rec.loadedKnowledgeModules.length === 1 ? "module" : "modules"} loaded
                      </span>
                    )}
                  </div>
                )}

                {rec.actualToolCalls && rec.actualToolCalls.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {rec.actualToolCalls.map((t) => (
                      <span
                        key={t}
                        className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                          isDarkMode
                            ? "bg-blue-500/15 text-blue-300"
                            : "bg-blue-100 text-blue-700"
                        }`}
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                {rec.contributionSummary && (
                  <p className={`text-[11px] ${mutedText}`}>{rec.contributionSummary}</p>
                )}

                {(rec.error || rec.partialReason) && (
                  <p
                    className={`text-[11px] ${
                      rec.status === "failed" ? "text-rose-400" : "text-amber-500"
                    }`}
                  >
                    {rec.error || rec.partialReason}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
