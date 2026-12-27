import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ExternalLink,
  History,
  RotateCcw,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  SKILL_LIMITS,
  type SkillDefinition,
  type SkillExecutionRecord,
  type SkillPreferences,
} from "../types/skills";
import { getAllSkills } from "../skills/registry";
import {
  clearSkillExecutionHistory,
  loadCustomSkills,
  loadSkillExecutionHistory,
  loadSkillPreferences,
  resetSkillPreferences,
  saveSkillPreferences,
} from "../services/skillStorage";
import { SkillImportDialog } from "./SkillImportDialog";
import { SkillHistoryPanel } from "./SkillHistoryPanel";

interface SkillsSettingsCardProps {
  userId?: string | null;
  isDarkMode?: boolean;
}

type SettingsView = "overview" | "history" | "import";

export const SkillsSettingsCard: React.FC<SkillsSettingsCardProps> = ({
  userId,
  isDarkMode = true,
}) => {
  const [prefs, setPrefs] = useState<SkillPreferences>(() => loadSkillPreferences(userId));
  const [customSkills, setCustomSkills] = useState<SkillDefinition[]>(() => loadCustomSkills(userId));
  const [history, setHistory] = useState<SkillExecutionRecord[]>(() =>
    loadSkillExecutionHistory(userId)
  );
  const [view, setView] = useState<SettingsView>("overview");

  const reloadAll = useCallback(() => {
    setPrefs(loadSkillPreferences(userId));
    setCustomSkills(loadCustomSkills(userId));
    setHistory(loadSkillExecutionHistory(userId));
  }, [userId]);

  useEffect(() => {
    reloadAll();
    const onChanged = () => reloadAll();
    if (typeof window !== "undefined") {
      window.addEventListener("adi-skills-changed", onChanged);
      return () => window.removeEventListener("adi-skills-changed", onChanged);
    }
  }, [reloadAll]);

  const allSkills = useMemo(() => getAllSkills(customSkills), [customSkills]);
  const activeCount = allSkills.filter((s) => !prefs.disabledSkillIds.includes(s.id)).length;

  const openLibrary = (section: "discover" | "all" | "my_skills" | "import" | "history" = "discover") => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("adi-open-skills-library", { detail: { section } })
      );
    }
  };

  const cardBg = isDarkMode
    ? "bg-zinc-900/70 border-white/10"
    : "bg-white border-slate-200 shadow-sm";
  const subCardBg = isDarkMode
    ? "bg-white/[0.03] border-white/10"
    : "bg-slate-50 border-slate-200";
  const titleText = isDarkMode ? "text-zinc-100" : "text-slate-900";
  const dimText = isDarkMode ? "text-zinc-400" : "text-slate-600";

  return (
    <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-500" />
            <h3 className={`text-lg font-bold ${titleText}`}>Adi Astra Skills</h3>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                isDarkMode ? "bg-blue-500/15 text-blue-300" : "bg-blue-100 text-blue-700"
              }`}
            >
              {activeCount}/{allSkills.length} enabled
            </span>
          </div>
          <p className={`text-xs sm:text-sm mt-1 leading-relaxed ${dimText}`}>
            Enabled skills are available to Adi AI when relevant. Adi AI automatically selects
            suitable skills for your request.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openLibrary("discover")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-pink-500 text-white text-xs font-semibold hover:opacity-95 transition-opacity cursor-pointer shadow-sm"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Explore Skills
          </button>
          <button
            type="button"
            onClick={() => {
              resetSkillPreferences(userId);
              reloadAll();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              isDarkMode
                ? "border-white/10 text-zinc-300 hover:bg-white/5"
                : "border-slate-300 text-slate-700 hover:bg-slate-100"
            }`}
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5">
        <div className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 ${subCardBg}`}>
          <div className="min-w-0">
            <div className={`text-xs font-semibold ${titleText}`}>Automatic skills</div>
            <div className={`text-[11px] ${dimText}`}>Route relevant skills automatically</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.autoSkillsEnabled}
            onClick={() => {
              setPrefs(
                saveSkillPreferences({ ...prefs, autoSkillsEnabled: !prefs.autoSkillsEnabled }, userId)
              );
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              prefs.autoSkillsEnabled
                ? "bg-gradient-to-r from-blue-600 to-pink-500"
                : isDarkMode
                ? "bg-zinc-700"
                : "bg-slate-300"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                prefs.autoSkillsEnabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 ${subCardBg}`}>
          <div className="min-w-0">
            <div className={`text-xs font-semibold ${titleText}`}>Activity indicator</div>
            <div className={`text-[11px] ${dimText}`}>Show skill pill on responses</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.showActivityIndicator}
            onClick={() => {
              setPrefs(
                saveSkillPreferences(
                  { ...prefs, showActivityIndicator: !prefs.showActivityIndicator },
                  userId
                )
              );
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              prefs.showActivityIndicator
                ? "bg-gradient-to-r from-blue-600 to-pink-500"
                : isDarkMode
                ? "bg-zinc-700"
                : "bg-slate-300"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                prefs.showActivityIndicator ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className={`rounded-2xl border p-3.5 flex flex-col justify-center gap-1.5 ${subCardBg}`}>
          <div className="flex items-center justify-between">
            <span className={`text-xs font-semibold ${titleText}`}>Max active skills</span>
            <span className="text-xs font-bold text-blue-500">{prefs.maxActiveSkills}</span>
          </div>
          <input
            type="range"
            min={SKILL_LIMITS.MIN_ACTIVE_SKILLS}
            max={SKILL_LIMITS.MAX_ACTIVE_SKILLS_HARD}
            step={1}
            value={prefs.maxActiveSkills}
            onChange={(e) => {
              setPrefs(
                saveSkillPreferences({ ...prefs, maxActiveSkills: Number(e.target.value) }, userId)
              );
            }}
            className="w-full accent-blue-600"
            aria-label="Maximum active skills per request"
          />
        </div>
      </div>

      <div
        className={`flex flex-wrap gap-2 mb-4 border-b pb-3 ${
          isDarkMode ? "border-white/10" : "border-slate-200"
        }`}
      >
        {(
          [
            { id: "overview", label: "Overview", icon: Sparkles },
            { id: "history", label: `History (${history.length})`, icon: History },
            { id: "import", label: "Import (.md / .zip)", icon: Upload },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = view === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setView(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                isActive
                  ? "bg-gradient-to-r from-blue-600 to-pink-500 text-white"
                  : isDarkMode
                  ? "text-zinc-400 hover:text-zinc-200 hover:bg-white/5"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {view === "overview" && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className={`rounded-2xl border p-4 ${subCardBg}`}>
            <div className={`text-lg font-bold ${titleText}`}>{allSkills.length}</div>
            <div className={dimText}>Total skills ({customSkills.length} custom/imported)</div>
          </div>
          <div className={`rounded-2xl border p-4 ${subCardBg}`}>
            <div className={`text-lg font-bold ${titleText}`}>
              {prefs.pinnedManualSkillIds.length}
            </div>
            <div className={dimText}>Manually pinned skills</div>
          </div>
          <div className={`rounded-2xl border p-4 ${subCardBg}`}>
            <div className={`text-lg font-bold ${titleText}`}>{history.length}</div>
            <div className={dimText}>Recorded executions</div>
          </div>
        </div>
      )}

      {view === "history" && (
        <SkillHistoryPanel
          history={history}
          isDarkMode={isDarkMode}
          onClearHistory={() => {
            clearSkillExecutionHistory(userId);
            reloadAll();
          }}
        />
      )}

      {view === "import" && (
        <SkillImportDialog
          userId={userId}
          isDarkMode={isDarkMode}
          onImported={() => reloadAll()}
        />
      )}
    </div>
  );
};
