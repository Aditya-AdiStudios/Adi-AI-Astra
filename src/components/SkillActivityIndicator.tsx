import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  SkipForward,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { SkillExecutionRecord, SkillExecutionStatus } from "../types/skills";
import { loadSkillPreferences } from "../services/skillStorage";
import { SkillIcon } from "./skillIcons";

interface SkillActivityIndicatorProps {
  skills?: SkillExecutionRecord[];
  isGenerating?: boolean;
  isDarkMode?: boolean;
  visible?: boolean;
  userId?: string | null;
}

const ACTIVE_STATUSES = new Set<SkillExecutionStatus>([
  "detected",
  "selected",
  "loading",
  "activated",
  "running",
]);

const USED_STATUSES = new Set<SkillExecutionStatus>([
  "completed",
  "applied",
  "partially_completed",
]);

function formatDuration(ms?: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function getStatusBadge(status: SkillExecutionStatus, isDarkMode: boolean) {
  switch (status) {
    case "completed":
      return {
        label: "Completed",
        icon: <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />,
        className: isDarkMode ? "text-emerald-300" : "text-emerald-700",
      };
    case "applied":
      return {
        label: "Applied",
        icon: <Sparkles className="w-3 h-3 text-blue-500 shrink-0" />,
        className: isDarkMode ? "text-blue-300" : "text-blue-700",
      };
    case "activated":
      return {
        label: "Activated",
        icon: <Sparkles className="w-3 h-3 text-cyan-500 shrink-0" />,
        className: isDarkMode ? "text-cyan-300" : "text-cyan-700",
      };
    case "partially_completed":
      return {
        label: "Partially completed",
        icon: <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />,
        className: isDarkMode ? "text-amber-300" : "text-amber-700",
      };
    case "blocked":
      return {
        label: "Blocked",
        icon: <AlertTriangle className="w-3 h-3 text-orange-500 shrink-0" />,
        className: isDarkMode ? "text-orange-300" : "text-orange-700",
      };
    case "cancelled":
      return {
        label: "Cancelled",
        icon: <Ban className="w-3 h-3 text-zinc-400 shrink-0" />,
        className: isDarkMode ? "text-zinc-300" : "text-slate-600",
      };
    case "skipped":
      return {
        label: "Skipped",
        icon: <SkipForward className="w-3 h-3 text-zinc-400 shrink-0" />,
        className: isDarkMode ? "text-zinc-400" : "text-slate-500",
      };
    case "failed":
      return {
        label: "Failed",
        icon: <XCircle className="w-3 h-3 text-rose-500 shrink-0" />,
        className: isDarkMode ? "text-rose-300" : "text-rose-700",
      };
    case "running":
    case "loading":
    case "selected":
    case "detected":
    default:
      return {
        label:
          status === "loading"
            ? "Loading"
            : status === "selected"
            ? "Selected"
            : status === "detected"
            ? "Detected"
            : "Running",
        icon: <Loader2 className="w-3 h-3 animate-spin text-blue-500 shrink-0" />,
        className: isDarkMode ? "text-blue-300" : "text-blue-700",
      };
  }
}

export const SkillActivityIndicator: React.FC<SkillActivityIndicatorProps> = ({
  skills,
  isGenerating = false,
  isDarkMode = true,
  visible = true,
  userId,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [prefVisible, setPrefVisible] = useState(() => {
    if (!visible) return false;
    return loadSkillPreferences(userId).showActivityIndicator;
  });

  useEffect(() => {
    let active = true;
    const syncPref = async (explicitUid?: string | null) => {
      if (!visible) {
        if (active) setPrefVisible(false);
        return;
      }
      let resolvedUid = explicitUid ?? userId ?? null;
      if (!resolvedUid) {
        try {
          const { auth } = await import("../services/firebase");
          resolvedUid = auth?.currentUser?.uid || null;
        } catch {
          resolvedUid = null;
        }
      }
      if (active) {
        setPrefVisible(loadSkillPreferences(resolvedUid).showActivityIndicator);
      }
    };
    void syncPref();
    const handleSkillsChanged = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (!detail || detail.type === "preferences") {
        void syncPref(detail?.userId);
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("adi-skills-changed", handleSkillsChanged);
      return () => {
        active = false;
        window.removeEventListener("adi-skills-changed", handleSkillsChanged);
      };
    }
    return () => {
      active = false;
    };
  }, [visible, userId]);

  const summary = useMemo(() => {
    if (!skills || skills.length === 0) return null;
    const active = skills.filter((s) => ACTIVE_STATUSES.has(s.status)).length;
    const used = skills.filter((s) => USED_STATUSES.has(s.status)).length;
    const partial = skills.filter((s) => s.status === "partially_completed").length;
    const failed = skills.filter((s) => s.status === "failed").length;
    const blocked = skills.filter((s) => s.status === "blocked").length;
    const cancelled = skills.filter((s) => s.status === "cancelled").length;
    const isActive = isGenerating && active > 0;

    let label = "";
    let tone: "active" | "completed" | "partial" | "failed" | "cancelled" = "completed";

    if (isActive) {
      tone = "active";
      label = "Using Skills";
    } else if (used > 0) {
      tone = failed > 0 || partial > 0 || blocked > 0 ? "partial" : "completed";
      const base = used === 1 ? "Used 1 skill" : `Used ${used} skills`;
      const extras: string[] = [];
      if (failed > 0) extras.push(`${failed} failed`);
      if (blocked > 0) extras.push(`${blocked} blocked`);
      label = extras.length > 0 ? `${base} · ${extras.join(" · ")}` : base;
    } else if (cancelled > 0) {
      tone = "cancelled";
      label = cancelled === 1 ? "1 skill cancelled" : `${cancelled} skills cancelled`;
    } else if (blocked > 0) {
      tone = "partial";
      label = blocked === 1 ? "1 skill blocked" : `${blocked} skills blocked`;
    } else if (failed > 0) {
      tone = "failed";
      label = failed === 1 ? "1 skill failed" : `${failed} skills failed`;
    } else {
      return null;
    }

    return { label, tone, isActive };
  }, [skills, isGenerating]);

  if (!prefVisible || !skills || skills.length === 0 || !summary) return null;

  const pillClasses =
    summary.tone === "active"
      ? isDarkMode
        ? "bg-blue-500/10 border-blue-400/25 text-blue-200 hover:bg-blue-500/15"
        : "bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100/80"
      : summary.tone === "partial"
      ? isDarkMode
        ? "bg-amber-500/10 border-amber-400/25 text-amber-200 hover:bg-amber-500/15"
        : "bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100/80"
      : summary.tone === "failed"
      ? isDarkMode
        ? "bg-rose-500/10 border-rose-400/25 text-rose-200 hover:bg-rose-500/15"
        : "bg-rose-50 border-rose-200 text-rose-800 hover:bg-rose-100/80"
      : summary.tone === "cancelled"
      ? isDarkMode
        ? "bg-white/[0.04] border-white/10 text-zinc-400 hover:bg-white/[0.07]"
        : "bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200/70"
      : isDarkMode
      ? "bg-white/[0.04] border-white/10 text-zinc-200 hover:bg-white/[0.07]"
      : "bg-slate-100/90 border-slate-200 text-slate-700 hover:bg-slate-200/70";

  const panelClasses = isDarkMode
    ? "bg-zinc-900/90 border-white/10 text-zinc-200"
    : "bg-white border-slate-200 text-slate-800 shadow-sm";

  const rowBorder = isDarkMode ? "border-white/5" : "border-slate-100";
  const mutedText = isDarkMode ? "text-zinc-400" : "text-slate-500";

  return (
    <div
      className="mb-2 max-w-2xl"
      onClick={(e) => e.stopPropagation()}
      data-testid="skill-activity-indicator"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${pillClasses}`}
      >
        {summary.isActive ? (
          <Sparkles className="w-3 h-3 text-blue-400 animate-pulse shrink-0" />
        ) : summary.tone === "failed" ? (
          <XCircle className="w-3 h-3 text-rose-500 shrink-0" />
        ) : summary.tone === "partial" ? (
          <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
        ) : summary.tone === "cancelled" ? (
          <Ban className="w-3 h-3 text-zinc-400 shrink-0" />
        ) : (
          <Sparkles
            className={`w-3 h-3 shrink-0 ${isDarkMode ? "text-blue-400" : "text-blue-600"}`}
          />
        )}
        <span>{summary.label}</span>
        {expanded ? (
          <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 opacity-70 shrink-0" />
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className={`mt-1.5 rounded-xl border p-2.5 space-y-1.5 ${panelClasses}`}>
              {skills.map((record) => {
                const badge = getStatusBadge(record.status, isDarkMode);
                const duration = formatDuration(record.durationMs);
                return (
                  <div
                    key={record.executionId}
                    className={`rounded-lg border px-2.5 py-2 text-[11px] ${rowBorder} ${
                      isDarkMode ? "bg-white/[0.02]" : "bg-slate-50/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`p-1 rounded-md shrink-0 ${
                            isDarkMode
                              ? "bg-white/5 text-zinc-200"
                              : "bg-slate-200/70 text-slate-700"
                          }`}
                        >
                          <SkillIcon icon={record.skillIcon} className="w-3 h-3" />
                        </span>
                        <span className="font-semibold truncate">{record.skillName}</span>
                        {record.manual && (
                          <span
                            className={`text-[9px] px-1 py-0.5 rounded font-medium ${
                              isDarkMode
                                ? "bg-purple-500/20 text-purple-300"
                                : "bg-purple-100 text-purple-700"
                            }`}
                          >
                            Pinned
                          </span>
                        )}
                        {record.source !== "builtin" && (
                          <span
                            className={`text-[9px] px-1 py-0.5 rounded font-medium ${
                              isDarkMode
                                ? "bg-pink-500/20 text-pink-300"
                                : "bg-pink-100 text-pink-700"
                            }`}
                          >
                            {record.source === "imported" ? "Imported" : "Custom"}
                          </span>
                        )}
                      </div>
                      <div className={`flex items-center gap-1.5 shrink-0 ${badge.className}`}>
                        {duration && <span className={`text-[10px] ${mutedText}`}>{duration}</span>}
                        {badge.icon}
                        <span className="text-[10px] font-medium">{badge.label}</span>
                      </div>
                    </div>

                    {record.actualToolCalls && record.actualToolCalls.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {record.actualToolCalls.map((t) => (
                          <span
                            key={t}
                            className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                              isDarkMode
                                ? "bg-blue-500/15 text-blue-300"
                                : "bg-blue-100 text-blue-700"
                            }`}
                          >
                            tool: {t}
                          </span>
                        ))}
                      </div>
                    )}

                    {record.contributionSummary && (
                      <p className={`mt-1 leading-snug ${mutedText}`}>
                        {record.contributionSummary}
                      </p>
                    )}
                    {record.partialReason && record.partialReason !== record.error && (
                      <p
                        className={`mt-1 leading-snug ${
                          isDarkMode ? "text-amber-300/90" : "text-amber-700"
                        }`}
                      >
                        {record.partialReason}
                      </p>
                    )}
                    {record.toolCheckNote && record.status !== "completed" && !record.partialReason && (
                      <p
                        className={`mt-1 leading-snug ${
                          isDarkMode ? "text-amber-300/90" : "text-amber-700"
                        }`}
                      >
                        {record.toolCheckNote}
                      </p>
                    )}
                    {record.error && (
                      <p
                        className={`mt-1 leading-snug ${
                          isDarkMode ? "text-rose-300" : "text-rose-700"
                        }`}
                      >
                        {record.error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
