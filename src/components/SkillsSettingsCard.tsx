import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  History,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  SENSITIVE_SKILL_TOOL_PERMISSIONS,
  SKILL_CATEGORY_LABELS,
  SKILL_LIMITS,
  SKILL_TOOL_LABELS,
  type SkillCategory,
  type SkillDefinition,
  type SkillExecutionRecord,
  type SkillPreferences,
  type SkillToolPermission,
} from "../types/skills";
import { getAllSkills } from "../skills/registry";
import {
  buildSampleSkillTemplate,
  parseAndValidateSkillMarkdown,
} from "../skills/skillImporter";
import {
  clearSkillExecutionHistory,
  deleteCustomSkill,
  loadCustomSkills,
  loadSkillExecutionHistory,
  loadSkillPreferences,
  resetSkillPreferences,
  saveCustomSkill,
  saveSkillPreferences,
  toggleManualPinnedSkill,
  toggleSkillEnabled,
  updateCustomSkillApprovedTools,
} from "../services/skillStorage";
import { SkillIcon } from "./skillIcons";

interface SkillsSettingsCardProps {
  userId?: string | null;
  isDarkMode?: boolean;
}

type ActiveTab = "library" | "history" | "import";

export const SkillsSettingsCard: React.FC<SkillsSettingsCardProps> = ({
  userId,
  isDarkMode = true,
}) => {
  const [prefs, setPrefs] = useState<SkillPreferences>(() => loadSkillPreferences(userId));
  const [customSkills, setCustomSkills] = useState<SkillDefinition[]>(() => loadCustomSkills(userId));
  const [history, setHistory] = useState<SkillExecutionRecord[]>(() =>
    loadSkillExecutionHistory(userId)
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>("library");
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<SkillCategory | "all">("all");
  const [inspectedSkill, setInspectedSkill] = useState<SkillDefinition | null>(null);

  const [importText, setImportText] = useState("");
  const [approvedImportTools, setApprovedImportTools] = useState<SkillToolPermission[]>([]);
  const [importFeedback, setImportFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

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

  const filteredSkills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allSkills.filter((s) => {
      if (categoryFilter !== "all" && s.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.shortDescription.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [allSkills, categoryFilter, searchQuery]);

  const liveImportValidation = useMemo(() => {
    if (!importText.trim()) return null;
    return parseAndValidateSkillMarkdown(importText, {
      source: "imported",
      approvedToolPermissions: approvedImportTools,
    });
  }, [importText, approvedImportTools]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS * 2) {
      setImportFeedback({
        type: "error",
        message: "Selected file is too large for a SKILL.md definition.",
      });
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(typeof reader.result === "string" ? reader.result : "");
      setApprovedImportTools([]);
      setImportFeedback(null);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleImportSkill = () => {
    if (!liveImportValidation?.valid || !liveImportValidation.parsedSkill) {
      setImportFeedback({
        type: "error",
        message: liveImportValidation?.errors?.[0] || "Fix validation errors before importing.",
      });
      return;
    }
    try {
      saveCustomSkill(liveImportValidation.parsedSkill, userId);
      setImportFeedback({
        type: "success",
        message: `Imported "${liveImportValidation.parsedSkill.name}" as an isolated custom skill.`,
      });
      setImportText("");
      setApprovedImportTools([]);
      reloadAll();
    } catch (err: any) {
      setImportFeedback({
        type: "error",
        message: err?.message || "Failed to save custom skill.",
      });
    }
  };

  const handleToggleInspectedToolApproval = (skill: SkillDefinition, tool: SkillToolPermission) => {
    const current = new Set(skill.approvedToolPermissions || []);
    if (current.has(tool)) current.delete(tool);
    else current.add(tool);
    const updatedList = updateCustomSkillApprovedTools(skill.id, Array.from(current), userId);
    const nextSkill = updatedList.find((s) => s.id === skill.id) || null;
    setInspectedSkill(nextSkill);
  };

  const cardBg = isDarkMode
    ? "bg-zinc-900/70 border-white/10"
    : "bg-white border-slate-200 shadow-sm";
  const subCardBg = isDarkMode
    ? "bg-white/[0.03] border-white/10"
    : "bg-slate-50 border-slate-200";
  const titleText = isDarkMode ? "text-zinc-100" : "text-slate-900";
  const dimText = isDarkMode ? "text-zinc-400" : "text-slate-600";
  const inputBg = isDarkMode
    ? "bg-zinc-950/70 border-white/10 text-zinc-100 placeholder-zinc-500"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-400";

  const activeCount = allSkills.filter((s) => !prefs.disabledSkillIds.includes(s.id)).length;

  return (
    <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-5">
        <div>
          <div className="flex items-center gap-2">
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
            Adi AI automatically selects the right built-in and approved custom skills for each
            request. Manage defaults, inspect instructions, review history, or import SKILL.md files.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            resetSkillPreferences(userId);
            reloadAll();
          }}
          className={`inline-flex items-center gap-1.5 self-start px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
            isDarkMode
              ? "border-white/10 text-zinc-300 hover:bg-white/5"
              : "border-slate-300 text-slate-700 hover:bg-slate-100"
          }`}
        >
          <RotateCcw className="w-3 h-3" />
          Reset defaults
        </button>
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
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              prefs.autoSkillsEnabled ? "bg-blue-600" : isDarkMode ? "bg-zinc-700" : "bg-slate-300"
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
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              prefs.showActivityIndicator
                ? "bg-blue-600"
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

      <div className="flex flex-wrap gap-2 mb-4 border-b pb-3 border-white/10">
        {(
          [
            { id: "library", label: `Skills Library (${allSkills.length})`, icon: Sparkles },
            { id: "history", label: `History (${history.length})`, icon: History },
            { id: "import", label: "Import SKILL.md", icon: Upload },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                isActive
                  ? "bg-blue-600 text-white"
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

      {activeTab === "library" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${dimText}`} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search skills by name or keyword..."
                className={`w-full rounded-xl border pl-8 pr-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as SkillCategory | "all")}
              className={`rounded-xl border px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
            >
              <option value="all">All categories</option>
              {(Object.keys(SKILL_CATEGORY_LABELS) as SkillCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {SKILL_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto pr-1">
            {filteredSkills.map((skill) => {
              const isEnabled = !prefs.disabledSkillIds.includes(skill.id);
              const isPinned = prefs.pinnedManualSkillIds.includes(skill.id);
              return (
                <div
                  key={skill.id}
                  className={`rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5 transition-opacity ${subCardBg} ${
                    isEnabled ? "opacity-100" : "opacity-60"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`p-1.5 rounded-lg shrink-0 ${
                            isDarkMode ? "bg-blue-500/15 text-blue-300" : "bg-blue-100 text-blue-700"
                          }`}
                        >
                          <SkillIcon icon={skill.icon} className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className={`text-xs font-bold truncate ${titleText}`}>{skill.name}</div>
                          <div className={`text-[10px] truncate ${dimText}`}>
                            {SKILL_CATEGORY_LABELS[skill.category]} · v{skill.version}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        aria-label={`Toggle ${skill.name}`}
                        onClick={() => {
                          setPrefs(toggleSkillEnabled(skill.id, !isEnabled, userId));
                        }}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          isEnabled ? "bg-blue-600" : isDarkMode ? "bg-zinc-700" : "bg-slate-300"
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            isEnabled ? "translate-x-4.5" : "translate-x-1"
                          }`}
                        />
                      </button>
                    </div>
                    <p className={`text-[11px] mt-2 leading-relaxed line-clamp-2 ${dimText}`}>
                      {skill.shortDescription}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInspectedSkill(skill)}
                        className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-1 rounded-md transition-colors ${
                          isDarkMode
                            ? "bg-white/5 hover:bg-white/10 text-zinc-300"
                            : "bg-slate-200/70 hover:bg-slate-200 text-slate-700"
                        }`}
                      >
                        <Eye className="w-3 h-3" />
                        Inspect
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrefs(toggleManualPinnedSkill(skill.id, userId))}
                        className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-1 rounded-md transition-colors ${
                          isPinned
                            ? "bg-purple-600/20 text-purple-300 border border-purple-500/30"
                            : isDarkMode
                            ? "bg-white/5 hover:bg-white/10 text-zinc-400"
                            : "bg-slate-200/70 hover:bg-slate-200 text-slate-600"
                        }`}
                        title="Pin skill to supplement automatic routing"
                      >
                        {isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                        {isPinned ? "Pinned" : "Pin"}
                      </button>
                    </div>

                    {skill.source !== "builtin" && (
                      <button
                        type="button"
                        onClick={() => {
                          deleteCustomSkill(skill.id, userId);
                          if (inspectedSkill?.id === skill.id) setInspectedSkill(null);
                          reloadAll();
                        }}
                        className="text-rose-400 hover:text-rose-300 p-1 rounded-md"
                        title="Delete custom skill"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredSkills.length === 0 && (
              <div className={`col-span-full text-center py-6 text-xs ${dimText}`}>
                No skills match your search filter.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "history" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className={`text-xs ${dimText}`}>
              Real execution records saved locally for this profile (last{" "}
              {SKILL_LIMITS.MAX_HISTORY_RECORDS} entries).
            </span>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearSkillExecutionHistory(userId);
                  reloadAll();
                }}
                className="text-[11px] font-medium text-rose-400 hover:text-rose-300 inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                Clear history
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <div className={`rounded-2xl border p-6 text-center text-xs ${subCardBg} ${dimText}`}>
              No skill executions recorded yet. Send a task in chat to see real skill activity here.
            </div>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {history.map((rec) => (
                <div key={rec.executionId} className={`rounded-xl border p-3 text-xs ${subCardBg}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <SkillIcon icon={rec.skillIcon} className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span className={`font-semibold truncate ${titleText}`}>{rec.skillName}</span>
                      <span className={`text-[10px] ${dimText}`}>
                        {new Date(rec.startTimestamp).toLocaleString()}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold shrink-0 ${
                        rec.status === "completed"
                          ? "text-emerald-400"
                          : rec.status === "partially_completed"
                          ? "text-amber-400"
                          : "text-rose-400"
                      }`}
                    >
                      {rec.status === "completed" ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : rec.status === "partially_completed" ? (
                        <AlertTriangle className="w-3 h-3" />
                      ) : (
                        <XCircle className="w-3 h-3" />
                      )}
                      {rec.status.replace("_", " ")}
                    </span>
                  </div>
                  {rec.promptExcerpt && (
                    <p className={`text-[11px] mt-1 truncate ${dimText}`}>
                      Prompt: {rec.promptExcerpt}
                    </p>
                  )}
                  {(rec.contributionSummary || rec.error) && (
                    <p className={`text-[11px] mt-1 ${rec.error ? "text-rose-400" : dimText}`}>
                      {rec.error || rec.contributionSummary}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "import" && (
        <div className="space-y-4">
          <div className={`rounded-2xl border p-3.5 text-xs ${subCardBg} ${dimText}`}>
            <div className={`flex items-center gap-1.5 font-semibold mb-1 ${titleText}`}>
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              Untrusted Skill Isolation
            </div>
            Imported <code className="text-[11px]">SKILL.md</code> files are sanitized, cannot overwrite
            built-in Adi Astra skills, never execute scripts automatically, and run inside isolated
            instruction blocks. Sensitive tools require your explicit checkbox approval below.
          </div>

          <div className="flex flex-wrap gap-2">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                isDarkMode
                  ? "border-white/15 bg-white/5 hover:bg-white/10 text-zinc-200"
                  : "border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800"
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Upload SKILL.md
              <input
                type="file"
                accept=".md,.txt,text/markdown,text/plain"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setImportText(buildSampleSkillTemplate());
                setApprovedImportTools([]);
                setImportFeedback(null);
              }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium ${
                isDarkMode
                  ? "border-white/10 text-zinc-300 hover:bg-white/5"
                  : "border-slate-300 text-slate-700 hover:bg-slate-100"
              }`}
            >
              Load sample template
            </button>
          </div>

          <textarea
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value);
              setImportFeedback(null);
            }}
            rows={9}
            placeholder="Paste SKILL.md content with YAML frontmatter (name, description, keywords, tools)..."
            className={`w-full rounded-xl border p-3 font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
          />

          {liveImportValidation && (
            <div className={`rounded-2xl border p-3.5 space-y-2.5 text-xs ${subCardBg}`}>
              {liveImportValidation.errors.length > 0 && (
                <div className="space-y-1 text-rose-400">
                  {liveImportValidation.errors.map((err, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{err}</span>
                    </div>
                  ))}
                </div>
              )}

              {liveImportValidation.warnings.length > 0 && (
                <div className="space-y-1 text-amber-400">
                  {liveImportValidation.warnings.map((warn, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{warn}</span>
                    </div>
                  ))}
                </div>
              )}

              {liveImportValidation.requiresApprovalFor.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className={`font-semibold text-[11px] ${titleText}`}>
                    Approve requested sensitive tool permissions:
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {liveImportValidation.requiresApprovalFor.map((tool) => {
                      const checked = approvedImportTools.includes(tool);
                      return (
                        <label
                          key={tool}
                          className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setApprovedImportTools((prev) =>
                                e.target.checked ? [...prev, tool] : prev.filter((t) => t !== tool)
                              );
                            }}
                            className="rounded accent-blue-600"
                          />
                          <span className={titleText}>{SKILL_TOOL_LABELS[tool]}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {liveImportValidation.valid && liveImportValidation.parsedSkill && (
                <div className="flex items-center gap-1.5 text-emerald-400 text-[11px]">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Ready to import: <strong>{liveImportValidation.parsedSkill.name}</strong> (ID:{" "}
                  <code>{liveImportValidation.parsedSkill.id}</code>)
                </div>
              )}
            </div>
          )}

          {importFeedback && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs ${
                importFeedback.type === "success"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
            >
              {importFeedback.message}
            </div>
          )}

          <button
            type="button"
            disabled={!liveImportValidation?.valid}
            onClick={handleImportSkill}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold transition-colors"
          >
            Import Custom Skill
          </button>
        </div>
      )}

      <AnimatePresence>
        {inspectedSkill && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setInspectedSkill(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className={`w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl border p-6 space-y-4 ${
                isDarkMode
                  ? "bg-zinc-900 border-white/15 text-zinc-100"
                  : "bg-white border-slate-200 text-slate-900"
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className={`p-2 rounded-xl ${
                      isDarkMode ? "bg-blue-500/15 text-blue-300" : "bg-blue-100 text-blue-700"
                    }`}
                  >
                    <SkillIcon icon={inspectedSkill.icon} className="w-5 h-5" />
                  </span>
                  <div>
                    <h4 className="text-base font-bold">{inspectedSkill.name}</h4>
                    <p className={`text-xs ${dimText}`}>
                      {inspectedSkill.id} · v{inspectedSkill.version} ·{" "}
                      {inspectedSkill.trusted ? "Built-in trusted" : "Custom (isolated)"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedSkill(null)}
                  className={`p-1.5 rounded-lg ${isDarkMode ? "hover:bg-white/10" : "hover:bg-slate-100"}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className={`text-xs leading-relaxed ${dimText}`}>{inspectedSkill.description}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className={`rounded-xl border p-3 ${subCardBg}`}>
                  <div className="font-semibold mb-1">Input expectations</div>
                  <p className={dimText}>{inspectedSkill.inputExpectations}</p>
                </div>
                <div className={`rounded-xl border p-3 ${subCardBg}`}>
                  <div className="font-semibold mb-1">Output expectations</div>
                  <p className={dimText}>{inspectedSkill.outputExpectations}</p>
                </div>
              </div>

              <div className={`rounded-xl border p-3 text-xs ${subCardBg}`}>
                <div className="font-semibold mb-1.5">Tool permissions</div>
                <div className="flex flex-wrap gap-2">
                  {inspectedSkill.toolPermissions.map((tool) => {
                    const isSensitive = SENSITIVE_SKILL_TOOL_PERMISSIONS.has(tool);
                    const isApproved =
                      inspectedSkill.trusted ||
                      !isSensitive ||
                      (inspectedSkill.approvedToolPermissions || []).includes(tool);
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
                        {!inspectedSkill.trusted && isSensitive ? (
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isApproved}
                              onChange={() =>
                                handleToggleInspectedToolApproval(inspectedSkill, tool)
                              }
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
                  className={`rounded-xl border p-3 text-[11px] leading-relaxed whitespace-pre-wrap font-mono max-h-60 overflow-y-auto ${inputBg}`}
                >
                  {inspectedSkill.instructions}
                </pre>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
