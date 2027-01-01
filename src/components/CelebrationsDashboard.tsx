import React, { useCallback, useEffect, useState } from "react";
import {
  Bell,
  CalendarDays,
  Check,
  Copy,
  ExternalLink,
  History,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  OCCASION_CATEGORY_LABELS,
  SUPPORTED_GREETING_LANGUAGES,
  type CelebrationDashboardPayload,
  type GeneratedGreetingResult,
  type GreetingHistoryEntry,
  type GreetingLanguage,
  type GreetingStyle,
  type OccasionCategory,
  type OccasionRecord,
  type UserGreetingPreferences,
} from "../shared/celebrations";
import {
  clearGreetingHistory,
  fetchCelebrationDashboard,
  fetchGreetingHistory,
  formatReadableDate,
  generateCelebrationGreeting,
  isSafeHttpUrl,
  scheduleOccasionReminder,
  searchOccasionsLive,
} from "../services/celebrationsClient";

interface CelebrationsDashboardProps {
  user: any;
  isDarkMode?: boolean;
  onStartChat?: (prompt: string) => void;
}

const STYLE_OPTIONS: Array<{ value: GreetingStyle; label: string }> = [
  { value: "friendly", label: "Friendly" },
  { value: "warm_long", label: "Warm & heartfelt" },
  { value: "short", label: "Short" },
  { value: "professional", label: "Professional" },
  { value: "bilingual", label: "Bilingual" },
];

export const CelebrationsDashboard: React.FC<CelebrationsDashboardProps> = ({
  user,
  onStartChat,
}) => {
  const [windowDays, setWindowDays] = useState<7 | 15 | 30>(15);
  const [categoryFilter, setCategoryFilter] = useState<"all" | OccasionCategory>("all");
  const [data, setData] = useState<(CelebrationDashboardPayload & { preferences: UserGreetingPreferences }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Live on-demand search
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<{
    query: string;
    discovered: OccasionRecord[];
    results: Array<{ title: string; url: string; domain: string; snippet: string }>;
  } | null>(null);

  // Inline greeting composer
  const [activeOccasion, setActiveOccasion] = useState<OccasionRecord | null>(null);
  const [composerLanguage, setComposerLanguage] = useState<GreetingLanguage>("en");
  const [composerStyle, setComposerStyle] = useState<GreetingStyle>("friendly");
  const [composerRecipient, setComposerRecipient] = useState("");
  const [generatingGreeting, setGeneratingGreeting] = useState(false);
  const [generatedGreeting, setGeneratedGreeting] = useState<GeneratedGreetingResult | null>(null);
  const [copiedGreeting, setCopiedGreeting] = useState(false);

  // History
  const [history, setHistory] = useState<GreetingHistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const showTempNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3200);
  };

  const loadDashboard = useCallback(
    async (opts?: { forceRefresh?: boolean }) => {
      if (opts?.forceRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchCelebrationDashboard({
          days: windowDays,
          refresh: Boolean(opts?.forceRefresh),
          userName: user?.displayName || "",
        });
        setData(res);
        setComposerLanguage(res.preferences.language || "en");
        setComposerStyle(res.preferences.style || "friendly");
      } catch (err: any) {
        setError(err?.message || "Unable to load upcoming celebrations.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [windowDays, user?.displayName]
  );

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const loadHistory = async () => {
    if (!user?.uid) return;
    try {
      const items = await fetchGreetingHistory(30);
      setHistory(items);
    } catch {}
  };

  useEffect(() => {
    if (showHistory && user?.uid) {
      void loadHistory();
    }
  }, [showHistory, user?.uid]);

  const handleLiveSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setError(null);
    try {
      const res = await searchOccasionsLive({
        query: q,
        countryCode: data?.location.countryCode,
        state: data?.location.state,
      });
      setSearchResults(res);
    } catch (err: any) {
      setError(err?.message || "Live search failed.");
    } finally {
      setSearching(false);
    }
  };

  const handleGenerate = async (occ: OccasionRecord, forceRegenerate = false) => {
    setActiveOccasion(occ);
    setGeneratingGreeting(true);
    setError(null);
    try {
      const res = await generateCelebrationGreeting({
        occasionId: occ.id,
        occasionName: occ.name,
        date: occ.date,
        emoji: occ.emoji,
        category: occ.category,
        locationRelevance: occ.locationRelevance,
        shortDescription: occ.shortDescription,
        language: composerLanguage,
        style: composerStyle,
        recipient: composerRecipient.trim() || undefined,
        userName: user?.displayName || "",
        forceRegenerate,
      });
      setGeneratedGreeting(res);
      if (showHistory && user?.uid) void loadHistory();
    } catch (err: any) {
      setError(err?.message || "Could not generate greeting.");
    } finally {
      setGeneratingGreeting(false);
    }
  };

  const handleRemind = async (occ: OccasionRecord) => {
    try {
      await scheduleOccasionReminder({
        occasionId: occ.id,
        occasionName: occ.name,
        date: occ.date,
        daysBefore: occ.countdownDays > 1 ? 1 : 0,
      });
      showTempNotice(`Reminder scheduled for ${occ.name}.`);
    } catch (err: any) {
      setError(err?.message || "Sign in to schedule celebration reminders.");
    }
  };

  const handleCopyGreeting = async () => {
    if (!generatedGreeting) return;
    try {
      await navigator.clipboard?.writeText(generatedGreeting.greetingText);
      setCopiedGreeting(true);
      window.setTimeout(() => setCopiedGreeting(false), 2000);
    } catch {}
  };

  const handleShareGreeting = async () => {
    if (!generatedGreeting) return;
    try {
      if (navigator.share) {
        await navigator.share({
          title: generatedGreeting.shortTitle,
          text: generatedGreeting.greetingText,
        });
      } else {
        await handleCopyGreeting();
        showTempNotice("Greeting copied for sharing.");
      }
    } catch {}
  };

  const handleClearHistory = async () => {
    try {
      await clearGreetingHistory();
      setHistory([]);
      showTempNotice("Greeting history cleared.");
    } catch (err: any) {
      setError(err?.message || "Unable to clear greeting history.");
    }
  };

  const filterList = (list: OccasionRecord[]) =>
    categoryFilter === "all" ? list : list.filter((o) => o.category === categoryFilter);

  const renderOccasionCard = (occ: OccasionRecord) => {
    const isSelected = activeOccasion?.id === occ.id;
    const countdownLabel =
      occ.countdownDays === 0
        ? "Today"
        : occ.countdownDays === 1
        ? "Tomorrow"
        : `In ${occ.countdownDays} days`;

    return (
      <div
        key={occ.id}
        className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
          isSelected
            ? "border-amber-500/60 bg-amber-50/40 dark:bg-amber-950/20"
            : "border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/70"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-xl" aria-hidden="true">{occ.emoji}</span>
              <h4 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {occ.name}
              </h4>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              {countdownLabel} · {formatReadableDate(occ.date)} · {occ.locationRelevance}
            </p>
            <p className="text-sm text-zinc-700 dark:text-zinc-300 mt-2 leading-relaxed">
              {occ.shortDescription}
            </p>
            {occ.regionalNote && (
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-1.5">
                Regional note: {occ.regionalNote}
              </p>
            )}
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-2">
              {OCCASION_CATEGORY_LABELS[occ.category]} ·{" "}
              {occ.confidence === "confirmed"
                ? "Confirmed"
                : occ.confidence === "tentative"
                ? "Tentative (moon-dependent)"
                : "Community observed"}
              {occ.sources.length > 0 && isSafeHttpUrl(occ.sources[0].url) && (
                <>
                  {" · "}
                  <a
                    href={occ.sources[0].url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <span>{occ.sources[0].domain || "Source"}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-col items-stretch sm:items-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setActiveOccasion(occ);
                setGeneratedGreeting(null);
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Write greeting</span>
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleRemind(occ)}
                className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Remind</span>
              </button>
              {onStartChat && (
                <button
                  type="button"
                  onClick={() =>
                    onStartChat(
                      `Tell me about ${occ.name} (${formatReadableDate(occ.date)}): its history, significance, and traditions.`
                    )
                  }
                  className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium cursor-pointer"
                >
                  Ask Adi
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Inline Greeting Composer when selected */}
        {isSelected && (
          <div className="mt-4 pt-4 border-t border-zinc-200/70 dark:border-zinc-700/60 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="block">
                <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">Language</span>
                <select
                  value={composerLanguage}
                  onChange={(e) => setComposerLanguage(e.target.value as GreetingLanguage)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100"
                >
                  {SUPPORTED_GREETING_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>{l.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">Style</span>
                <select
                  value={composerStyle}
                  onChange={(e) => setComposerStyle(e.target.value as GreetingStyle)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100"
                >
                  {STYLE_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">Recipient (optional)</span>
                <input
                  type="text"
                  value={composerRecipient}
                  onChange={(e) => setComposerRecipient(e.target.value)}
                  placeholder="e.g. Mom, Team, Rohan"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={generatingGreeting}
                onClick={() => handleGenerate(occ, Boolean(generatedGreeting))}
                className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {generatingGreeting
                  ? "Creating greeting..."
                  : generatedGreeting
                  ? "Write another version"
                  : "Generate greeting"}
              </button>
              <button
                type="button"
                onClick={() => setActiveOccasion(null)}
                className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
              >
                Close
              </button>
            </div>

            {generatedGreeting && (
              <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-4">
                <p className="text-sm text-zinc-800 dark:text-zinc-100 whitespace-pre-line leading-relaxed">
                  {generatedGreeting.greetingText}
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={handleCopyGreeting}
                    className="min-h-[38px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedGreeting ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedGreeting ? "Copied" : "Copy"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShareGreeting}
                    className="min-h-[38px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                  {onStartChat && (
                    <button
                      type="button"
                      onClick={() => onStartChat(generatedGreeting.imagePromptSuggestion)}
                      className="min-h-[38px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>Create greeting image</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Top summary bar */}
      <div className="rounded-3xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-amber-500" />
              <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                Celebrations &amp; Special Days
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 flex flex-wrap items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>
                {data?.location.state ? `${data.location.state}, ` : ""}
                {data?.location.country || "India"}
                {data?.timezone ? ` · ${data.timezone}` : ""}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>{showHistory ? "Hide history" : "Greeting history"}</span>
            </button>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => loadDashboard({ forceRefresh: true })}
              className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>{refreshing ? "Refreshing..." : "Live refresh"}</span>
            </button>
          </div>
        </div>

        {/* Window & category controls */}
        <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-zinc-200/70 dark:border-zinc-800">
          {([7, 15, 30] as const).map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => setWindowDays(days)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                windowDays === days
                  ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900"
                  : "border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              Next {days} days
            </button>
          ))}
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as "all" | OccasionCategory)}
            className="min-h-[38px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-zinc-800 dark:text-zinc-100"
          >
            <option value="all">All categories</option>
            {(Object.keys(OCCASION_CATEGORY_LABELS) as OccasionCategory[]).map((cat) => (
              <option key={cat} value={cat}>{OCCASION_CATEGORY_LABELS[cat]}</option>
            ))}
          </select>
        </div>

        {/* On-demand web search */}
        <form onSubmit={handleLiveSearch} className="mt-4 flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search any festival or date (e.g. Chhath Puja, Pongal, Eid)..."
              className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/70 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !searchQuery.trim()}
            className="min-h-[42px] px-4 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            {searching ? "Searching..." : "Search live"}
          </button>
        </form>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Search results panel */}
      {searchResults && (
        <div className="rounded-2xl border border-blue-500/25 bg-blue-50/40 dark:bg-blue-950/20 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Live search results for &ldquo;{searchResults.query}&rdquo;
            </h4>
            <button
              type="button"
              onClick={() => setSearchResults(null)}
              className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              Clear
            </button>
          </div>
          {searchResults.discovered.map((occ) => renderOccasionCard(occ))}
          {searchResults.discovered.length === 0 && searchResults.results.length > 0 && (
            <div className="space-y-2">
              {searchResults.results.slice(0, 4).map((r, i) => (
                <div key={i} className="text-xs text-zinc-700 dark:text-zinc-300 border-b last:border-b-0 border-zinc-200/70 dark:border-zinc-800 pb-2">
                  {isSafeHttpUrl(r.url) ? (
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {r.title}
                    </a>
                  ) : (
                    <span className="font-semibold">{r.title}</span>
                  )}
                  <p className="mt-0.5 text-zinc-600 dark:text-zinc-400">{r.snippet}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* History drawer */}
      {showHistory && (
        <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Greeting History
            </h4>
            {history.length > 0 && (
              <button
                type="button"
                onClick={handleClearHistory}
                className="min-h-[36px] px-3 rounded-xl text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear history</span>
              </button>
            )}
          </div>
          {!user?.uid ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Sign in to keep track of past greetings and prevent duplicates.</p>
          ) : history.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">No greetings recorded yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {history.map((item) => (
                <div key={item.id} className="rounded-xl border border-zinc-200/70 dark:border-zinc-800 p-3">
                  <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                    {item.occasionName} · {formatReadableDate(item.dateKey)}
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 line-clamp-2">
                    {item.contentPreview}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main lists */}
      {loading ? (
        <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
          Loading upcoming celebrations...
        </div>
      ) : data ? (
        <div className="space-y-6">
          {filterList(data.todayOccasions).length > 0 && (
            <section className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 px-1">
                Today · {formatReadableDate(data.dateKey)}
              </h4>
              <div className="space-y-3">
                {filterList(data.todayOccasions).map(renderOccasionCard)}
              </div>
            </section>
          )}

          {filterList(data.tomorrowOccasions).length > 0 && (
            <section className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 px-1">
                Tomorrow · {formatReadableDate(data.tomorrowKey)}
              </h4>
              <div className="space-y-3">
                {filterList(data.tomorrowOccasions).map(renderOccasionCard)}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 px-1">
              Upcoming in the next {windowDays} days
            </h4>
            {filterList(data.upcomingOccasions).length === 0 ? (
              <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
                No occasions match this filter for the next {windowDays} days. Try expanding to 30 days or running a live search.
              </div>
            ) : (
              <div className="space-y-3">
                {filterList(data.upcomingOccasions).map(renderOccasionCard)}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
};
