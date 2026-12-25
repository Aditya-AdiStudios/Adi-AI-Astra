import React, { useEffect, useState, useCallback } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Brain,
  Info,
  ShieldCheck,
  Sparkles,
  Check,
  X,
  Pencil,
  Trash2,
  RotateCcw,
  ThumbsUp,
  ThumbsDown,
  Globe,
  MessageSquare,
  SlidersHorizontal,
  BookOpen,
  Code2,
  AlignLeft,
} from "lucide-react";
import {
  createDefaultPersonalizationProfile,
  PERSONALIZATION_LIMITS,
  type LearnedPreferenceItem,
  type PersonalizationPreferenceCategory,
  type PersonalizationProfile,
} from "../types/personalization";
import {
  loadPersonalizationProfile,
  setModelTrainingEnabled,
  updateLearnedPreference,
  removeLearnedPreference,
  resetPersonalizationProfile,
} from "../services/personalizationEngine";

interface ModelTrainingCardProps {
  userId?: string | null;
  isDarkMode?: boolean;
}

function getCategoryIcon(category: PersonalizationPreferenceCategory) {
  switch (category) {
    case "language":
      return <Globe className="w-3.5 h-3.5 text-sky-500" />;
    case "tone":
    case "communication":
      return <MessageSquare className="w-3.5 h-3.5 text-indigo-500" />;
    case "length":
      return <AlignLeft className="w-3.5 h-3.5 text-emerald-500" />;
    case "formatting":
    case "style":
      return <SlidersHorizontal className="w-3.5 h-3.5 text-violet-500" />;
    case "study":
      return <BookOpen className="w-3.5 h-3.5 text-amber-500" />;
    case "technical":
      return <Code2 className="w-3.5 h-3.5 text-cyan-500" />;
    default:
      return <Sparkles className="w-3.5 h-3.5 text-blue-500" />;
  }
}

function formatSourceLabel(source: LearnedPreferenceItem["source"], userEdited?: boolean): string {
  if (userEdited || source === "manual") return "Edited";
  if (source === "like") return "From Likes";
  if (source === "dislike") return "From Dislikes";
  return "Learned";
}

function formatRelativeTime(ts?: number): string {
  if (!ts) return "Never";
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay}d ago`;
}

export const ModelTrainingCard: React.FC<ModelTrainingCardProps> = ({
  userId,
  isDarkMode = true,
}) => {
  const effectiveUid = userId || "guest";
  const [profile, setProfile] = useState<PersonalizationProfile>(() =>
    createDefaultPersonalizationProfile(effectiveUid)
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  const refreshProfile = useCallback(async (forceRemote = false) => {
    try {
      const loaded = await loadPersonalizationProfile(effectiveUid, { forceRemote });
      setProfile(loaded);
    } catch {
      // Keep default/local state cleanly
    } finally {
      setIsLoading(false);
    }
  }, [effectiveUid]);

  useEffect(() => {
    void refreshProfile(true);
  }, [refreshProfile]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail?.userId || detail.userId === effectiveUid) {
        void refreshProfile(false);
      }
    };
    window.addEventListener("adi-personalization-profile-changed", handler);
    return () => window.removeEventListener("adi-personalization-profile-changed", handler);
  }, [effectiveUid, refreshProfile]);

  const handleTogglePress = async () => {
    if (isBusy) return;
    if (!profile.modelTrainingEnabled) {
      // Ask for explicit consent before enabling if not yet granted
      if (!profile.consentGivenAt) {
        setShowConsentModal(true);
        return;
      }
      setIsBusy(true);
      try {
        const next = await setModelTrainingEnabled(effectiveUid, true);
        setProfile(next);
        flashNotice("Model Training enabled for your account.");
      } finally {
        setIsBusy(false);
      }
    } else {
      setIsBusy(true);
      try {
        const next = await setModelTrainingEnabled(effectiveUid, false);
        setProfile(next);
        flashNotice("Model Training paused. Learned preferences are saved.");
      } finally {
        setIsBusy(false);
      }
    }
  };

  const handleConfirmConsent = async () => {
    setShowConsentModal(false);
    setIsBusy(true);
    try {
      const next = await setModelTrainingEnabled(effectiveUid, true, { recordConsent: true });
      setProfile(next);
      flashNotice("Adaptive personalization is now active.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleStartEdit = (item: LearnedPreferenceItem) => {
    setEditingId(item.id);
    setEditingValue(item.value);
  };

  const handleSaveEdit = async (item: LearnedPreferenceItem) => {
    const trimmed = editingValue.trim();
    if (!trimmed) return;
    setIsBusy(true);
    try {
      const next = await updateLearnedPreference(effectiveUid, item.id, { value: trimmed });
      setProfile(next);
      setEditingId(null);
      setEditingValue("");
      flashNotice(`Updated "${item.label}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoveItem = async (item: LearnedPreferenceItem) => {
    setIsBusy(true);
    try {
      const next = await removeLearnedPreference(effectiveUid, item.id);
      setProfile(next);
      flashNotice(`Removed "${item.label}".`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleResetProfile = async () => {
    setIsBusy(true);
    try {
      const next = await resetPersonalizationProfile(effectiveUid, {
        keepEnabled: profile.modelTrainingEnabled,
      });
      setProfile(next);
      setConfirmReset(false);
      flashNotice("Learned personalization profile reset.");
    } finally {
      setIsBusy(false);
    }
  };

  const surfaceBg = isDarkMode
    ? "bg-[#111827]/70 border-white/10"
    : "bg-white border-slate-200/90";
  const subSurfaceBg = isDarkMode
    ? "bg-white/[0.04] border-white/10"
    : "bg-slate-50 border-slate-200/80";
  const titleCls = isDarkMode ? "text-white" : "text-slate-900";
  const mutedCls = isDarkMode ? "text-slate-400" : "text-slate-600";

  const hasLearnedData =
    profile.learnedPreferences.length > 0 ||
    profile.positiveFeedbackPatterns.length > 0 ||
    profile.negativeFeedbackPatterns.length > 0;

  return (
    <>
      <div className={`rounded-3xl border p-5 sm:p-8 shadow-sm transition-colors ${surfaceBg}`}>
        {/* Header Row */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border transition-colors ${
                profile.modelTrainingEnabled
                  ? "bg-blue-500/15 border-blue-500/30 text-blue-500"
                  : isDarkMode
                  ? "bg-white/5 border-white/10 text-slate-400"
                  : "bg-slate-100 border-slate-200 text-slate-500"
              }`}
            >
              <Brain className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={`text-base sm:text-lg font-bold tracking-tight ${titleCls}`}>
                  Model Training
                </h3>
                <button
                  type="button"
                  onClick={() => setShowInfo((prev) => !prev)}
                  aria-label="How Model Training works"
                  className={`p-1 rounded-full transition-colors cursor-pointer ${
                    showInfo
                      ? "bg-blue-500/15 text-blue-500"
                      : isDarkMode
                      ? "text-slate-400 hover:bg-white/10 hover:text-white"
                      : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <Info className="w-4 h-4" />
                </button>
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                    profile.modelTrainingEnabled
                      ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/25"
                      : isDarkMode
                      ? "bg-white/5 text-slate-400 border-white/10"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      profile.modelTrainingEnabled ? "bg-emerald-500" : "bg-slate-400"
                    }`}
                  />
                  {profile.modelTrainingEnabled ? "Personalization on" : "Off"}
                </span>
              </div>
              <p className={`text-xs sm:text-sm leading-relaxed mt-1.5 ${mutedCls}`}>
                Allow Adi AI to learn from your interactions and preferences to personalize your
                experience and improve the responses.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={profile.modelTrainingEnabled}
            aria-label="Toggle Model Training"
            disabled={isLoading || isBusy}
            onClick={handleTogglePress}
            className={`relative w-12 h-7 rounded-full p-1 transition-colors flex items-center shrink-0 cursor-pointer disabled:opacity-50 ${
              profile.modelTrainingEnabled
                ? "bg-blue-600 justify-end"
                : isDarkMode
                ? "bg-slate-700 justify-start"
                : "bg-slate-300 justify-start"
            }`}
          >
            <span className="w-5 h-5 bg-white rounded-full shadow-sm transition-transform" />
          </button>
        </div>

        {/* Inline How It Works Info Box */}
        <AnimatePresence>
          {showInfo && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.16 }}
              className="overflow-hidden"
            >
              <div className={`mt-4 p-4 rounded-2xl border text-xs leading-relaxed ${subSurfaceBg} ${mutedCls}`}>
                <div className={`flex items-center gap-1.5 font-semibold mb-1.5 ${titleCls}`}>
                  <ShieldCheck className="w-4 h-4 text-blue-500 shrink-0" />
                  <span>Private Adaptive Personalization (Not Global Weight Training)</span>
                </div>
                <p>
                  Model Training builds a private preference profile tied exclusively to your
                  account—adapting language (e.g., Hinglish, Hindi, English), tone, response length,
                  formatting, and study style across all Adi Astra models including Live Call.
                </p>
                <ul className="mt-2 space-y-1 list-disc list-inside">
                  <li>Your data never retrains shared Astra neural network weights or affects other users.</li>
                  <li>Passwords, tokens, payment info, and temporary/unpersonalized chats are excluded.</li>
                  <li>Explicit instructions in any message always override learned preferences.</li>
                </ul>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Status Toast Notice */}
        <AnimatePresence>
          {statusNotice && (
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-4 flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-xs font-medium"
            >
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{statusNotice}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Learned Preferences Section */}
        <div className={`mt-6 pt-5 border-t ${isDarkMode ? "border-white/10" : "border-slate-200/80"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h4 className={`text-sm font-semibold ${titleCls}`}>Learned Preferences</h4>
              <p className={`text-[11px] sm:text-xs ${mutedCls}`}>
                {profile.modelTrainingEnabled
                  ? "Stable patterns detected across your conversations and Like/Dislike feedback."
                  : "Paused — existing preferences are kept below but not applied until re-enabled."}
              </p>
            </div>
            <span className={`text-[11px] tabular-nums ${mutedCls}`}>
              {profile.learnedPreferences.length} preference
              {profile.learnedPreferences.length === 1 ? "" : "s"}
            </span>
          </div>

          {!hasLearnedData ? (
            <div className={`rounded-2xl border border-dashed p-5 text-center ${subSurfaceBg}`}>
              <Sparkles className="w-5 h-5 text-blue-500/80 mx-auto mb-2" />
              <p className={`text-xs sm:text-sm font-medium ${titleCls}`}>
                {profile.modelTrainingEnabled
                  ? "Learning from your conversations"
                  : "Enable Model Training to begin adapting"}
              </p>
              <p className={`text-[11px] sm:text-xs mt-1 max-w-md mx-auto ${mutedCls}`}>
                {profile.modelTrainingEnabled
                  ? "As you chat and tap Like or Dislike, repeated preferences like concise answers, Hinglish, friendly tone, or bullet points will appear here."
                  : "Once enabled, Adi AI will gradually adapt to your preferred language, length, tone, and formatting across Astra Lite, Flux, Pro, Codex, and Live Call."}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {profile.learnedPreferences.map((item) => {
                const isEditing = editingId === item.id;
                const confidencePct = Math.round(item.confidence * 100);
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-3.5 transition-colors ${subSurfaceBg}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <div
                          className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                            isDarkMode
                              ? "bg-white/5 border-white/10"
                              : "bg-white border-slate-200"
                          }`}
                        >
                          {getCategoryIcon(item.category)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`text-xs font-semibold ${titleCls}`}>
                              {item.label}
                            </span>
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                isDarkMode
                                  ? "bg-white/10 text-slate-300"
                                  : "bg-slate-200/70 text-slate-600"
                              }`}
                            >
                              {formatSourceLabel(item.source, item.userEdited)} · {confidencePct}%
                            </span>
                          </div>

                          {isEditing ? (
                            <div className="mt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                              <input
                                type="text"
                                value={editingValue}
                                maxLength={PERSONALIZATION_LIMITS.MAX_PREF_VALUE_LEN}
                                onChange={(e) => setEditingValue(e.target.value)}
                                className={`flex-1 px-3 py-1.5 rounded-xl border text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${
                                  isDarkMode
                                    ? "bg-[#0d1117] border-white/15 text-white"
                                    : "bg-white border-slate-300 text-slate-900"
                                }`}
                                autoFocus
                              />
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy || !editingValue.trim()}
                                  onClick={() => handleSaveEdit(item)}
                                  className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(null);
                                    setEditingValue("");
                                  }}
                                  className={`px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer ${
                                    isDarkMode
                                      ? "border-white/15 text-slate-300 hover:bg-white/5"
                                      : "border-slate-300 text-slate-600 hover:bg-slate-100"
                                  }`}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className={`text-xs sm:text-sm mt-0.5 break-words ${mutedCls}`}>
                              {item.value}
                            </p>
                          )}
                        </div>
                      </div>

                      {!isEditing && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(item)}
                            title="Edit preference"
                            aria-label={`Edit ${item.label}`}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              isDarkMode
                                ? "text-slate-400 hover:bg-white/10 hover:text-white"
                                : "text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                            }`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item)}
                            disabled={isBusy}
                            title="Remove preference"
                            aria-label={`Remove ${item.label}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Feedback Insights Summary */}
              {(profile.positiveFeedbackPatterns.length > 0 ||
                profile.negativeFeedbackPatterns.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                  {profile.positiveFeedbackPatterns.length > 0 && (
                    <div className={`rounded-2xl border p-3.5 ${subSurfaceBg}`}>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-500 mb-1.5">
                        <ThumbsUp className="w-3.5 h-3.5" />
                        <span>What You Like</span>
                      </div>
                      <ul className={`space-y-1 text-xs ${mutedCls}`}>
                        {profile.positiveFeedbackPatterns.slice(0, 4).map((p) => (
                          <li key={p} className="leading-snug">
                            • {p}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {profile.negativeFeedbackPatterns.length > 0 && (
                    <div className={`rounded-2xl border p-3.5 ${subSurfaceBg}`}>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-500 mb-1.5">
                        <ThumbsDown className="w-3.5 h-3.5" />
                        <span>What Adi AI Avoids</span>
                      </div>
                      <ul className={`space-y-1 text-xs ${mutedCls}`}>
                        {profile.negativeFeedbackPatterns.slice(0, 4).map((p) => (
                          <li key={p} className="leading-snug">
                            • {p}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Manage Learning Footer */}
        <div
          className={`mt-5 pt-4 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isDarkMode ? "border-white/10" : "border-slate-200/80"
          }`}
        >
          <div className={`text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums ${mutedCls}`}>
            <span>{profile.totalInteractionsAnalyzed || 0} interactions analyzed</span>
            <span>·</span>
            <span>
              {(profile.totalLikesAnalyzed || 0) + (profile.totalDislikesAnalyzed || 0)} feedback signals
            </span>
            <span>·</span>
            <span>Updated {formatRelativeTime(profile.lastUpdated)}</span>
          </div>

          <div className="flex items-center gap-2">
            {confirmReset ? (
              <>
                <span className="text-xs text-red-500 font-medium">Reset all learned data?</span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleResetProfile}
                  className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer ${
                    isDarkMode
                      ? "border-white/15 text-slate-300 hover:bg-white/5"
                      : "border-slate-300 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isBusy || (!hasLearnedData && !profile.totalInteractionsAnalyzed)}
                onClick={() => setConfirmReset(true)}
                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  isDarkMode
                    ? "border-red-500/30 text-red-400 hover:bg-red-500/10"
                    : "border-red-200 text-red-600 hover:bg-red-50"
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Learned Profile</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Explicit Consent Dialog */}
      <AnimatePresence>
        {showConsentModal && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16 }}
              className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl ${
                isDarkMode
                  ? "bg-[#141923] border-white/15 text-white"
                  : "bg-white border-slate-200 text-slate-900"
              }`}
            >
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold">Enable Model Training?</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConsentModal(false)}
                  aria-label="Close consent dialog"
                  className={`p-1 rounded-full cursor-pointer ${
                    isDarkMode ? "hover:bg-white/10 text-slate-400" : "hover:bg-slate-100 text-slate-500"
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className={`text-xs sm:text-sm leading-relaxed mb-4 ${mutedCls}`}>
                Adi AI will create a private adaptive profile for your account so responses match
                your preferred language, tone, response length, formatting, and study style across
                all Adi Astra models.
              </p>

              <div className={`rounded-2xl border p-3.5 text-xs space-y-2 mb-5 ${subSurfaceBg} ${mutedCls}`}>
                <div className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                  <span>Private to your account only — never shared or used to retrain shared Astra model weights.</span>
                </div>
                <div className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                  <span>Skips temporary/unpersonalized chats, passwords, tokens, and payment data.</span>
                </div>
                <div className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                  <span>Edit, pause, or reset your learned preferences anytime.</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowConsentModal(false)}
                  className={`px-4 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                    isDarkMode
                      ? "border-white/15 text-slate-300 hover:bg-white/5"
                      : "border-slate-300 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmConsent}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm cursor-pointer"
                >
                  Allow & Enable
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
