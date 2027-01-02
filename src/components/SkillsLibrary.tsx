import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  History,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  SKILL_CATEGORY_LABELS,
  SKILL_LIMITS,
  SKILL_SYSTEM_VERSION,
  type SkillCategory,
  type SkillDefinition,
  type SkillExecutionRecord,
  type SkillPreferences,
  type SkillToolPermission,
} from "../types/skills";
import { getAllSkills, getSkillSubCategories } from "../skills/registry";
import { resolveRuntimeCapabilities } from "../services/capabilityResolver";
import {
  clearSkillExecutionHistory,
  deleteCustomSkill,
  loadCustomSkills,
  loadSkillExecutionHistory,
  loadSkillPreferences,
  saveSkillPreferences,
  toggleManualPinnedSkill,
  toggleSkillEnabled,
  updateCustomSkillApprovedTools,
} from "../services/skillStorage";
import { SkillCategoryTabs, type SkillCategoryTabValue } from "./SkillCategoryTabs";
import { SkillCard } from "./SkillCard";
import { SkillDetailsPanel } from "./SkillDetailsPanel";
import { SkillImportDialog } from "./SkillImportDialog";
import { SkillHistoryPanel } from "./SkillHistoryPanel";

export type SkillLibrarySection =
  | "discover"
  | "all"
  | "my_skills"
  | "history"
  | "import";

export type SkillLibraryFilter =
  | "all"
  | "enabled"
  | "disabled"
  | "new_v3"
  | "builtin"
  | "imported"
  | "custom";

export type SkillLibrarySort = "recommended" | "alphabetical" | "recently_used" | "category";

export interface SkillFilterOptions {
  query: string;
  category: SkillCategoryTabValue;
  subCategory?: string;
  filter: SkillLibraryFilter;
  sort: SkillLibrarySort;
  disabledIds: ReadonlySet<string>;
  lastUsedMap: Map<string, number>;
  preferredCategories?: ReadonlySet<SkillCategory>;
}

/**
 * Pure reusable search/filter/sort helper for the Skills Library.
 * Also directly tested by scripts/test-skills.ts.
 */
export function filterAndSortSkills(
  skills: SkillDefinition[],
  opts: SkillFilterOptions
): SkillDefinition[] {
  const q = (opts.query || "").trim().toLowerCase();
  const sub = (opts.subCategory || "").trim().toLowerCase();
  const filtered = skills.filter((s) => {
    if (opts.category !== "all" && s.category !== opts.category) return false;
    if (sub && sub !== "all" && (s.subCategory || "").toLowerCase() !== sub) return false;
    const isEnabled = !opts.disabledIds.has(s.id);
    if (opts.filter === "enabled" && !isEnabled) return false;
    if (opts.filter === "disabled" && isEnabled) return false;
    if (opts.filter === "new_v3" && !s.isNewV3) return false;
    if (opts.filter === "builtin" && s.source !== "builtin") return false;
    if (opts.filter === "imported" && s.source !== "imported") return false;
    if (opts.filter === "custom" && s.source !== "custom" && s.category !== "custom") return false;
    if (!q) return true;
    const capText = [
      ...(s.requiredCapabilities || []),
      ...(s.optionalCapabilities || []),
      ...s.toolPermissions,
    ]
      .join(" ")
      .toLowerCase();
    const domainText = (s.knowledgeDomains || []).join(" ").toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.shortDescription.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      (s.subCategory || "").toLowerCase().includes(q) ||
      SKILL_CATEGORY_LABELS[s.category].toLowerCase().includes(q) ||
      s.keywords.some((k) => k.toLowerCase().includes(q)) ||
      domainText.includes(q) ||
      capText.includes(q)
    );
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (opts.sort) {
      case "alphabetical":
        return a.name.localeCompare(b.name);
      case "recently_used": {
        const ta = opts.lastUsedMap.get(a.id) || 0;
        const tb = opts.lastUsedMap.get(b.id) || 0;
        if (tb !== ta) return tb - ta;
        return a.priority - b.priority;
      }
      case "category": {
        const cmp = a.category.localeCompare(b.category);
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      }
      case "recommended":
      default: {
        const aPref = opts.preferredCategories?.has(a.category) ? 1 : 0;
        const bPref = opts.preferredCategories?.has(b.category) ? 1 : 0;
        if (bPref !== aPref) return bPref - aPref;
        const aFeat = a.featured ? 1 : 0;
        const bFeat = b.featured ? 1 : 0;
        if (bFeat !== aFeat) return bFeat - aFeat;
        const aRecent = opts.lastUsedMap.get(a.id) ? 1 : 0;
        const bRecent = opts.lastUsedMap.get(b.id) ? 1 : 0;
        if (bRecent !== aRecent) return bRecent - aRecent;
        return a.priority - b.priority || a.name.localeCompare(b.name);
      }
    }
  });
  return sorted;
}

interface SkillsLibraryProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string | null;
  isDarkMode?: boolean;
  activeEngine?: "adi_ai" | "gemini" | "puter";
  activeModelId?: string;
  initialSection?: SkillLibrarySection;
}

export const SkillsLibrary: React.FC<SkillsLibraryProps> = ({
  isOpen,
  onClose,
  userId,
  isDarkMode = true,
  activeEngine = "adi_ai",
  activeModelId = "auto",
  initialSection = "discover",
}) => {
  const [section, setSection] = useState<SkillLibrarySection>(initialSection);
  const [prefs, setPrefs] = useState<SkillPreferences>(() => loadSkillPreferences(userId));
  const [customSkills, setCustomSkills] = useState<SkillDefinition[]>(() => loadCustomSkills(userId));
  const [history, setHistory] = useState<SkillExecutionRecord[]>(() =>
    loadSkillExecutionHistory(userId)
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryTab, setCategoryTab] = useState<SkillCategoryTabValue>("all");
  const [subCategoryFilter, setSubCategoryFilter] = useState<string>("all");
  const [filter, setFilter] = useState<SkillLibraryFilter>("all");
  const [sort, setSort] = useState<SkillLibrarySort>("recommended");
  const [inspectedSkill, setInspectedSkill] = useState<SkillDefinition | null>(null);

  const reloadAll = useCallback(() => {
    setPrefs(loadSkillPreferences(userId));
    setCustomSkills(loadCustomSkills(userId));
    setHistory(loadSkillExecutionHistory(userId));
  }, [userId]);

  useEffect(() => {
    if (!isOpen) return;
    setSection(initialSection);
    reloadAll();
    const onChanged = () => reloadAll();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (inspectedSkill) setInspectedSkill(null);
        else onClose();
      }
    };
    window.addEventListener("adi-skills-changed", onChanged);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("adi-skills-changed", onChanged);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, initialSection, reloadAll, onClose, inspectedSkill]);

  const allSkills = useMemo(() => getAllSkills(customSkills), [customSkills]);
  const disabledSet = useMemo(() => new Set(prefs.disabledSkillIds), [prefs.disabledSkillIds]);
  const pinnedSet = useMemo(
    () => new Set(prefs.pinnedManualSkillIds),
    [prefs.pinnedManualSkillIds]
  );

  const lastUsedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const rec of history) {
      const prev = map.get(rec.skillId) || 0;
      if (rec.startTimestamp > prev) map.set(rec.skillId, rec.startTimestamp);
    }
    return map;
  }, [history]);

  const preferredCategories = useMemo(() => {
    const counts = new Map<SkillCategory, number>();
    const skillById = new Map(allSkills.map((s) => [s.id, s]));
    for (const rec of history) {
      const skill = skillById.get(rec.skillId);
      if (!skill) continue;
      counts.set(skill.category, (counts.get(skill.category) || 0) + 1);
    }
    const top = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([cat]) => cat);
    return new Set<SkillCategory>(top);
  }, [allSkills, history]);

  const availableSubCategories = useMemo(
    () =>
      getSkillSubCategories(
        categoryTab === "all" ? undefined : categoryTab,
        customSkills
      ),
    [categoryTab, customSkills]
  );

  const liveCapabilityReport = useMemo(() => {
    return resolveRuntimeCapabilities({
      engine: activeEngine,
      modelId: activeModelId,
      webSearchConfigured: true,
      fileReaderAvailable: true,
      fileWriteHandlerAvailable: true,
      documentGenerationHandlerAvailable: true,
      imageGenerationHandlerAvailable: true,
      threeDHandlerAvailable: true,
    });
  }, [activeEngine, activeModelId]);

  const categoryCounts = useMemo(() => {
    const counts: Record<SkillCategoryTabValue, number> = {
      all: allSkills.length,
      development: 0,
      knowledge: 0,
      language: 0,
      creativity: 0,
      custom: 0,
    };
    for (const s of allSkills) counts[s.category] = (counts[s.category] || 0) + 1;
    return counts;
  }, [allSkills]);

  const filteredSkills = useMemo(
    () =>
      filterAndSortSkills(allSkills, {
        query: searchQuery,
        category: categoryTab,
        subCategory: subCategoryFilter,
        filter,
        sort,
        disabledIds: disabledSet,
        lastUsedMap,
        preferredCategories,
      }),
    [
      allSkills,
      searchQuery,
      categoryTab,
      subCategoryFilter,
      filter,
      sort,
      disabledSet,
      lastUsedMap,
      preferredCategories,
    ]
  );

  const newV3Skills = useMemo(
    () => allSkills.filter((s) => s.isNewV3),
    [allSkills]
  );

  const featuredSkills = useMemo(
    () => allSkills.filter((s) => s.featured && !s.isNewV3),
    [allSkills]
  );

  const recentlyUsedSkills = useMemo(() => {
    return allSkills
      .filter((s) => lastUsedMap.has(s.id))
      .sort((a, b) => (lastUsedMap.get(b.id) || 0) - (lastUsedMap.get(a.id) || 0))
      .slice(0, 6);
  }, [allSkills, lastUsedMap]);

  const recommendedSkills = useMemo(() => {
    return allSkills
      .filter((s) => !disabledSet.has(s.id) && (preferredCategories.has(s.category) || s.featured))
      .filter((s) => !lastUsedMap.has(s.id))
      .slice(0, 4);
  }, [allSkills, disabledSet, preferredCategories, lastUsedMap]);

  const mySkills = useMemo(() => {
    return allSkills.filter(
      (s) =>
        s.source !== "builtin" ||
        pinnedSet.has(s.id) ||
        disabledSet.has(s.id)
    );
  }, [allSkills, pinnedSet, disabledSet]);

  const handleToggleEnabled = useCallback(
    (skillId: string, nextEnabled: boolean) => {
      setPrefs(toggleSkillEnabled(skillId, nextEnabled, userId));
    },
    [userId]
  );

  const handleTogglePinned = useCallback(
    (skillId: string) => {
      setPrefs(toggleManualPinnedSkill(skillId, userId));
    },
    [userId]
  );

  const handleDeleteCustom = useCallback(
    (skillId: string) => {
      deleteCustomSkill(skillId, userId);
      if (inspectedSkill?.id === skillId) setInspectedSkill(null);
      reloadAll();
    },
    [userId, inspectedSkill, reloadAll]
  );

  const handleToggleApprovedTool = useCallback(
    (skill: SkillDefinition, tool: SkillToolPermission) => {
      const next = new Set(skill.approvedToolPermissions || []);
      if (next.has(tool)) next.delete(tool);
      else next.add(tool);
      const updated = updateCustomSkillApprovedTools(skill.id, Array.from(next), userId);
      setInspectedSkill(updated.find((s) => s.id === skill.id) || null);
      reloadAll();
    },
    [userId, reloadAll]
  );

  const resetFilters = () => {
    setSearchQuery("");
    setCategoryTab("all");
    setSubCategoryFilter("all");
    setFilter("all");
    setSort("recommended");
  };

  if (!isOpen) return null;

  const shellSurface = isDarkMode
    ? "bg-[#0B0D14] border-white/10 text-zinc-100"
    : "bg-slate-50 border-slate-200 text-slate-900";
  const headerSurface = isDarkMode
    ? "bg-zinc-950/90 border-white/10"
    : "bg-white/95 border-slate-200";
  const inputBg = isDarkMode
    ? "bg-zinc-900/90 border-white/10 text-zinc-100 placeholder-zinc-500"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-400";
  const mutedText = isDarkMode ? "text-zinc-400" : "text-slate-600";
  const enabledCount = allSkills.filter((s) => !disabledSet.has(s.id)).length;

  const navItems: Array<{ id: SkillLibrarySection; label: string; icon?: React.ReactNode }> = [
    { id: "discover", label: "Featured" },
    { id: "all", label: `All Skills (${allSkills.length})` },
    { id: "my_skills", label: `My Skills (${mySkills.length})` },
    { id: "import", label: "Import", icon: <Upload className="w-3.5 h-3.5" /> },
    { id: "history", label: `History (${history.length})`, icon: <History className="w-3.5 h-3.5" /> },
  ];

  const renderCard = (skill: SkillDefinition) => (
    <SkillCard
      key={skill.id}
      skill={skill}
      isEnabled={!disabledSet.has(skill.id)}
      isPinned={pinnedSet.has(skill.id)}
      isDarkMode={isDarkMode}
      lastUsedAt={lastUsedMap.get(skill.id)}
      onToggleEnabled={handleToggleEnabled}
      onTogglePinned={handleTogglePinned}
      onViewDetails={setInspectedSkill}
      onDelete={handleDeleteCustom}
    />
  );

  return (
    <div
      className="fixed inset-0 z-[115] bg-black/65 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.98, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 12 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        onClick={(e) => e.stopPropagation()}
        className={`w-full h-full sm:h-[88vh] sm:max-w-5xl sm:rounded-3xl border flex flex-col overflow-hidden shadow-2xl ${shellSurface}`}
      >
        {/* Header */}
        <div className={`px-4 sm:px-6 py-4 border-b shrink-0 space-y-3 ${headerSurface}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="p-1.5 rounded-xl bg-gradient-to-br from-blue-600 to-pink-500 text-white shrink-0">
                  <Sparkles className="w-4 h-4" />
                </span>
                <h2 className="text-base sm:text-lg font-bold tracking-tight truncate">
                  Adi Astra Skills {SKILL_SYSTEM_VERSION.split(".")[0]}.0 Library
                </h2>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md hidden sm:inline ${
                    isDarkMode ? "bg-blue-500/15 text-blue-300" : "bg-blue-100 text-blue-700"
                  }`}
                >
                  {enabledCount}/{allSkills.length} enabled
                </span>
              </div>
              <p className={`text-xs mt-1 leading-relaxed ${mutedText}`}>
                Domain-expert skills with progressive knowledge loading and collaborative routing.
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Skills Library"
              className={`p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
                isDarkMode ? "hover:bg-white/10 text-zinc-300" : "hover:bg-slate-100 text-slate-600"
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {navItems.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`inline-flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      active
                        ? "bg-gradient-to-r from-blue-600 to-pink-500 text-white shadow-sm"
                        : isDarkMode
                        ? "text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                    }`}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                );
              })}
            </div>

            <label className="inline-flex items-center gap-2 text-xs cursor-pointer select-none">
              <span className={mutedText}>Auto-select</span>
              <input
                type="checkbox"
                checked={prefs.autoSkillsEnabled}
                onChange={(e) => {
                  setPrefs(
                    saveSkillPreferences(
                      { ...prefs, autoSkillsEnabled: e.target.checked },
                      userId
                    )
                  );
                }}
                className="accent-blue-600 rounded"
              />
              <span className={`text-[10px] ${mutedText}`}>
                Max {prefs.maxActiveSkills}/{SKILL_LIMITS.MAX_ACTIVE_SKILLS_HARD}
              </span>
            </label>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {section === "discover" && (
            <>
              {newV3Skills.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold">New in Skills 3.0</h3>
                      <p className={`text-xs ${mutedText}`}>
                        10 specialist domain experts with deep modular knowledge packs.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection("all")}
                      className="text-xs font-semibold text-blue-500 hover:underline cursor-pointer shrink-0"
                    >
                      Browse all {allSkills.length} →
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {newV3Skills.map(renderCard)}
                  </div>
                </section>
              )}

              {featuredSkills.length > 0 && (
                <section className="space-y-3">
                  <h3 className="text-sm font-bold">Core Featured Skills</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {featuredSkills.map(renderCard)}
                  </div>
                </section>
              )}

              {recentlyUsedSkills.length > 0 && (
                <section className="space-y-3">
                  <h3 className="text-sm font-bold">Recently Used</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {recentlyUsedSkills.map(renderCard)}
                  </div>
                </section>
              )}

              {recommendedSkills.length > 0 && (
                <section className="space-y-3">
                  <h3 className="text-sm font-bold">Recommended for Your Workflow</h3>
                  <p className={`text-xs -mt-1.5 ${mutedText}`}>
                    Suggested based on your enabled categories and past usage history.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {recommendedSkills.map(renderCard)}
                  </div>
                </section>
              )}
            </>
          )}

          {section === "all" && (
            <div className="space-y-4">
              <SkillCategoryTabs
                activeCategory={categoryTab}
                onChange={(next) => {
                  setCategoryTab(next);
                  setSubCategoryFilter("all");
                }}
                counts={categoryCounts}
                isDarkMode={isDarkMode}
              />

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="relative sm:col-span-5">
                  <Search
                    className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${mutedText}`}
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, domain, keywords, or capabilities..."
                    className={`w-full rounded-xl border pl-9 pr-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
                  />
                </div>
                <select
                  value={subCategoryFilter}
                  onChange={(e) => setSubCategoryFilter(e.target.value)}
                  aria-label="Filter by subcategory"
                  className={`sm:col-span-3 rounded-xl border px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
                >
                  <option value="all">All specialties</option>
                  {availableSubCategories.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as SkillLibraryFilter)}
                  aria-label="Filter skills"
                  className={`sm:col-span-2 rounded-xl border px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
                >
                  <option value="all">All sources</option>
                  <option value="new_v3">New in 3.0</option>
                  <option value="enabled">Enabled</option>
                  <option value="disabled">Disabled</option>
                  <option value="builtin">Built-in</option>
                  <option value="imported">Imported</option>
                  <option value="custom">Custom</option>
                </select>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SkillLibrarySort)}
                  aria-label="Sort skills"
                  className={`sm:col-span-2 rounded-xl border px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
                >
                  <option value="recommended">Recommended</option>
                  <option value="alphabetical">A–Z</option>
                  <option value="recently_used">Recent</option>
                  <option value="category">Category</option>
                </select>
              </div>

              {filteredSkills.length === 0 ? (
                <div
                  className={`rounded-2xl border p-8 text-center space-y-3 ${
                    isDarkMode
                      ? "bg-white/[0.02] border-white/10"
                      : "bg-white border-slate-200"
                  }`}
                >
                  <p className={`text-sm font-semibold`}>No skills match your filters.</p>
                  <p className={`text-xs ${mutedText}`}>
                    Try clearing your search or resetting the category and specialty filters.
                  </p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-pink-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {filteredSkills.map(renderCard)}
                </div>
              )}
            </div>
          )}

          {section === "my_skills" && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold">My Skills</h3>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  Pinned, disabled, imported, and custom skills configured for this profile.
                </p>
              </div>
              {mySkills.length === 0 ? (
                <div
                  className={`rounded-2xl border p-6 text-center space-y-2 text-xs ${
                    isDarkMode
                      ? "bg-white/[0.02] border-white/10 text-zinc-400"
                      : "bg-white border-slate-200 text-slate-600"
                  }`}
                >
                  <p>No custom, imported, pinned, or disabled skills yet.</p>
                  <button
                    type="button"
                    onClick={() => setSection("import")}
                    className="text-blue-500 font-semibold hover:underline cursor-pointer"
                  >
                    Import a SKILL.md or .zip package →
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {mySkills.map(renderCard)}
                </div>
              )}
            </div>
          )}

          {section === "import" && (
            <SkillImportDialog
              userId={userId}
              isDarkMode={isDarkMode}
              onImported={() => {
                reloadAll();
              }}
            />
          )}

          {section === "history" && (
            <SkillHistoryPanel
              history={history}
              isDarkMode={isDarkMode}
              onClearHistory={() => {
                clearSkillExecutionHistory(userId);
                reloadAll();
              }}
            />
          )}
        </div>
      </motion.div>

      <AnimatePresence>
        {inspectedSkill && (
          <SkillDetailsPanel
            skill={inspectedSkill}
            isEnabled={!disabledSet.has(inspectedSkill.id)}
            isPinned={pinnedSet.has(inspectedSkill.id)}
            capabilityReport={liveCapabilityReport}
            isDarkMode={isDarkMode}
            onClose={() => setInspectedSkill(null)}
            onToggleEnabled={handleToggleEnabled}
            onTogglePinned={handleTogglePinned}
            onToggleApprovedTool={handleToggleApprovedTool}
            onDelete={handleDeleteCustom}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
