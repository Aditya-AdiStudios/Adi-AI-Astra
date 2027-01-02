import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  Library,
  Loader2,
  Music,
  Pause,
  Play,
  Save,
  Sparkles,
  Trash2,
  Volume2,
  X,
  AlertCircle,
  KeyRound,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { INDIAN_LANGUAGES } from "../config/languages";
import { auth } from "../services/firebase";
import {
  cancelMusicJobRequest,
  deleteMusicLibraryTrackRequest,
  downloadMusicJobAudio,
  fetchMusicLibrary,
  fetchMusicProviders,
  generateSongLyrics,
  getPreferredMusicProvider,
  pollMusicJob,
  saveMusicLibraryTrack,
  setPreferredMusicProvider,
  startMusicGeneration,
  type MusicJob,
  type MusicLibraryTrack,
  type MusicProviderId,
  type MusicProviderPublicStatus,
} from "../services/musicClient";

interface MusicStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
}

const GENRES = [
  "Pop",
  "Bollywood",
  "Classical Indian",
  "Lo-Fi",
  "Devotional / Bhajan",
  "Hip-Hop",
  "Rock",
  "Acoustic",
  "Electronic",
  "Cinematic",
  "Ghazal / Sufi",
  "Folk",
];

const MOODS = [
  "Happy",
  "Romantic",
  "Chill",
  "Energetic",
  "Emotional",
  "Peaceful",
  "Epic",
  "Nostalgic",
];

const LANGUAGE_OPTIONS = [
  "English",
  ...INDIAN_LANGUAGES.map((l) => l.name),
  "Auto Detect",
];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const MusicStudioModal: React.FC<MusicStudioModalProps> = ({
  isOpen,
  onClose,
  onOpenSettings,
}) => {
  const [tab, setTab] = useState<"create" | "library">("create");
  const [providers, setProviders] = useState<MusicProviderPublicStatus[]>([]);
  const [providerId, setProviderId] = useState<"auto" | MusicProviderId>(() => getPreferredMusicProvider());
  const [modelId, setModelId] = useState<string>("");
  const [mode, setMode] = useState<"text" | "lyrics">("text");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [language, setLanguage] = useState("English");
  const [genre, setGenre] = useState("Pop");
  const [mood, setMood] = useState("Romantic");
  const [instrumental, setInstrumental] = useState(false);
  const [vocalGender, setVocalGender] = useState<"auto" | "m" | "f">("auto");
  const [durationSec, setDurationSec] = useState(60);
  const [tags, setTags] = useState("");

  const [isGeneratingLyrics, setIsGeneratingLyrics] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeJob, setActiveJob] = useState<MusicJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [library, setLibrary] = useState<MusicLibraryTrack[]>([]);
  const [savingTrackKey, setSavingTrackKey] = useState<string | null>(null);

  // Sticky player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playerTrack, setPlayerTrack] = useState<{
    title: string;
    subtitle: string;
    url: string;
    jobId?: string;
    trackIndex?: number;
    format: string;
  } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalTime, setTotalTime] = useState(0);
  const [volume, setVolume] = useState(0.85);

  const selectedProvider =
    providerId === "auto" ? null : providers.find((p) => p.id === providerId) || null;
  const isIndianLang = language !== "English" && language !== "Auto Detect";

  const refreshData = async () => {
    if (!auth.currentUser) {
      setError("Sign in to generate and save songs.");
      return;
    }
    try {
      const [provList, libList] = await Promise.all([
        fetchMusicProviders(true),
        fetchMusicLibrary(),
      ]);
      setProviders(provList);
      setLibrary(libList);
    } catch (err: any) {
      setError(err?.message || "Failed to load Music Studio.");
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setProviderId(getPreferredMusicProvider());
    refreshData();
  }, [isOpen]);

  // Reset selected model when provider changes
  useEffect(() => {
    if (!selectedProvider) {
      setModelId("");
      return;
    }
    const def =
      selectedProvider.models.find((m) => m.isDefault) || selectedProvider.models[0];
    setModelId(def?.id || "");
  }, [providerId, providers.length]);

  // Async polling loop for queued / processing jobs
  useEffect(() => {
    if (!activeJob) return;
    if (activeJob.status !== "queued" && activeJob.status !== "processing") return;

    const timer = window.setInterval(async () => {
      try {
        const updated = await pollMusicJob(activeJob.id);
        setActiveJob(updated);
        if (updated.status === "completed") {
          const lead = updated.tracks?.[0];
          const url = lead?.audioUrl || updated.audioUrl;
          if (url) {
            setPlayerTrack({
              title: lead?.title || updated.title || "Generated Song",
              subtitle: `${updated.providerName} · ${updated.modelId}`,
              url,
              jobId: updated.id,
              trackIndex: 0,
              format: lead?.audioFormat || updated.audioFormat || "mp3",
            });
          }
        }
      } catch (err: any) {
        setError(err?.message || "Failed to check generation progress.");
      }
    }, 3500);

    return () => window.clearInterval(timer);
  }, [activeJob?.id, activeJob?.status]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, [volume]);

  const handleGenerateLyrics = async () => {
    if (!prompt.trim()) {
      setError("Describe your song idea first to generate lyrics.");
      return;
    }
    setError(null);
    setIsGeneratingLyrics(true);
    try {
      const text = await generateSongLyrics({
        prompt: prompt.trim(),
        language,
        genre,
        mood,
        title: title.trim() || undefined,
      });
      setLyrics(text);
      setMode("lyrics");
    } catch (err: any) {
      setError(err?.message || "Could not generate lyrics.");
    } finally {
      setIsGeneratingLyrics(false);
    }
  };

  const handleGenerate = async () => {
    setError(null);
    if (mode === "text" && !prompt.trim()) {
      setError("Enter a song description.");
      return;
    }
    if (mode === "lyrics" && !lyrics.trim()) {
      setError("Enter or generate lyrics first.");
      return;
    }
    setIsSubmitting(true);
    try {
      const idempotencyKey = `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const { job } = await startMusicGeneration({
        providerId,
        mode,
        prompt: prompt.trim() || lyrics.slice(0, 160),
        title: title.trim() || undefined,
        lyrics: mode === "lyrics" ? lyrics.trim() : undefined,
        instrumental,
        vocalGender,
        language,
        genre,
        mood,
        durationSec,
        modelId: modelId || undefined,
        tags: tags.trim() || undefined,
        idempotencyKey,
      });
      setActiveJob(job);
      if (job.status === "completed") {
        const lead = job.tracks?.[0];
        const url = lead?.audioUrl || job.audioUrl;
        if (url) {
          setPlayerTrack({
            title: lead?.title || job.title || "Generated Song",
            subtitle: `${job.providerName} · ${job.modelId}`,
            url,
            jobId: job.id,
            trackIndex: 0,
            format: lead?.audioFormat || job.audioFormat || "mp3",
          });
        }
      }
    } catch (err: any) {
      setError(err?.message || "Music generation failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!activeJob) return;
    try {
      const updated = await cancelMusicJobRequest(activeJob.id);
      setActiveJob(updated);
    } catch (err: any) {
      setError(err?.message || "Failed to cancel task.");
    }
  };

  const handleSaveToLibrary = async (job: MusicJob, idx: number) => {
    const t = job.tracks?.[idx];
    const url = t?.audioUrl || job.audioUrl;
    if (!url) return;
    const key = `${job.id}:${idx}`;
    setSavingTrackKey(key);
    try {
      const saved = await saveMusicLibraryTrack({
        jobId: job.id,
        providerId: job.providerId,
        modelId: job.modelId,
        title: t?.title || job.title || "Untitled Song",
        prompt: job.prompt,
        lyrics: job.lyrics,
        language: job.language,
        genre: job.genre,
        mood: job.mood,
        instrumental: Boolean(job.instrumental),
        audioUrl: url,
        audioFormat: t?.audioFormat || job.audioFormat || "mp3",
        duration: t?.duration || job.duration,
        coverUrl: t?.coverUrl,
      });
      setLibrary((prev) => [saved, ...prev]);
    } catch (err: any) {
      setError(err?.message || "Could not save track.");
    } finally {
      setSavingTrackKey(null);
    }
  };

  const handleDeleteLibraryTrack = async (trackId: string) => {
    try {
      await deleteMusicLibraryTrackRequest(trackId);
      setLibrary((prev) => prev.filter((t) => t.id !== trackId));
    } catch (err: any) {
      setError(err?.message || "Failed to delete track.");
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const generatedTracks =
    activeJob?.status === "completed"
      ? activeJob.tracks?.length
        ? activeJob.tracks
        : activeJob.audioUrl
        ? [
            {
              title: activeJob.title || "Generated Song",
              audioUrl: activeJob.audioUrl,
              duration: activeJob.duration,
              audioFormat: activeJob.audioFormat || "mp3",
            },
          ]
        : []
      : [];

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-0 sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 12 }}
            transition={{ duration: 0.18 }}
            className="relative w-full h-full sm:h-[min(90vh,820px)] sm:max-w-3xl sm:rounded-[28px] bg-[#f6f6f8] dark:bg-[#0d0e12] text-slate-900 dark:text-zinc-100 border-0 sm:border sm:border-black/[0.08] sm:dark:border-white/[0.09] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="shrink-0 px-4 sm:px-6 py-4 border-b border-black/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-3 bg-white/80 dark:bg-[#12141a]/90">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center shrink-0">
                  <Music className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold truncate">Adi Music Studio</h2>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                    Text-to-song, custom lyrics & 22 Indian languages
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium border border-black/[0.08] dark:border-white/[0.1] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">API Keys</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close Music Studio"
                  className="w-9 h-9 rounded-full border border-black/[0.08] dark:border-white/[0.1] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="shrink-0 px-4 sm:px-6 pt-3 flex items-center gap-2 border-b border-black/[0.06] dark:border-white/[0.07]">
              <button
                type="button"
                onClick={() => setTab("create")}
                className={`px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors cursor-pointer ${
                  tab === "create"
                    ? "border-slate-900 text-slate-900 dark:border-white dark:text-white"
                    : "border-transparent text-slate-500 dark:text-zinc-400"
                }`}
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setTab("library")}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors cursor-pointer ${
                  tab === "library"
                    ? "border-slate-900 text-slate-900 dark:border-white dark:text-white"
                    : "border-transparent text-slate-500 dark:text-zinc-400"
                }`}
              >
                <Library className="w-3.5 h-3.5" />
                <span>Library ({library.length})</span>
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
              {error && (
                <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-[12px] text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {tab === "create" ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Provider
                      </span>
                      <select
                        value={providerId}
                        onChange={(e) => {
                          const v = e.target.value as "auto" | MusicProviderId;
                          setProviderId(v);
                          setPreferredMusicProvider(v);
                        }}
                        className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px]"
                      >
                        <option value="auto">Auto Select (Smart fallback)</option>
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.statusLabel}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Language
                      </span>
                      <select
                        value={language}
                        onChange={(e) => setLanguage(e.target.value)}
                        className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px]"
                      >
                        {LANGUAGE_OPTIONS.map((lang) => (
                          <option key={lang} value={lang}>
                            {lang}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {isIndianLang && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                      Native {language} Unicode script is preserved verbatim when generating lyrics and sending to providers. Vocal pronunciation quality varies by provider (experimental).
                    </p>
                  )}

                  {selectedProvider && selectedProvider.models.length > 0 && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Model
                      </span>
                      <select
                        value={modelId}
                        onChange={(e) => setModelId(e.target.value)}
                        className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px]"
                      >
                        {selectedProvider.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} — {m.description}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {/* Mode Toggle */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMode("text")}
                      className={`px-3.5 py-1.5 rounded-xl text-[12px] font-medium border cursor-pointer ${
                        mode === "text"
                          ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white"
                          : "border-black/[0.1] dark:border-white/[0.12] text-slate-600 dark:text-zinc-300"
                      }`}
                    >
                      Text Prompt
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("lyrics")}
                      className={`px-3.5 py-1.5 rounded-xl text-[12px] font-medium border cursor-pointer ${
                        mode === "lyrics"
                          ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white"
                          : "border-black/[0.1] dark:border-white/[0.12] text-slate-600 dark:text-zinc-300"
                      }`}
                    >
                      Custom Lyrics
                    </button>
                    <label className="ml-auto flex items-center gap-2 text-[12px] text-slate-700 dark:text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={instrumental}
                        onChange={(e) => setInstrumental(e.target.checked)}
                        className="rounded"
                      />
                      <span>Instrumental only</span>
                    </label>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                      Song Title (optional)
                    </span>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Monsoon Memories"
                      className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px]"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Song Description
                      </span>
                      <button
                        type="button"
                        onClick={handleGenerateLyrics}
                        disabled={isGeneratingLyrics || instrumental}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:underline disabled:opacity-40 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{isGeneratingLyrics ? "Writing lyrics…" : "Write lyrics with AI"}</span>
                      </button>
                    </div>
                    <textarea
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      rows={3}
                      placeholder="Describe the story, instruments, tempo, and vibe…"
                      className="p-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px] resize-none"
                    />
                  </label>

                  {mode === "lyrics" && !instrumental && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Lyrics ({language})
                      </span>
                      <textarea
                        value={lyrics}
                        onChange={(e) => setLyrics(e.target.value)}
                        rows={6}
                        placeholder="[Verse 1]&#10;Write or generate your lyrics in native script…"
                        className="p-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px] font-sans leading-relaxed"
                      />
                    </label>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Genre
                      </span>
                      <select
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                        className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px]"
                      >
                        {GENRES.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Mood
                      </span>
                      <select
                        value={mood}
                        onChange={(e) => setMood(e.target.value)}
                        className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px]"
                      >
                        {MOODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Vocals
                      </span>
                      <select
                        value={vocalGender}
                        disabled={instrumental}
                        onChange={(e) => setVocalGender(e.target.value as "auto" | "m" | "f")}
                        className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px] disabled:opacity-40"
                      >
                        <option value="auto">Auto</option>
                        <option value="f">Female</option>
                        <option value="m">Male</option>
                      </select>
                    </label>
                  </div>

                  {(!selectedProvider || selectedProvider.capabilities.durationControl) && (
                    <label className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
                        <span>Target Duration</span>
                        <span className="tabular-nums font-medium">{durationSec}s</span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={120}
                        step={5}
                        value={durationSec}
                        onChange={(e) => setDurationSec(Number(e.target.value))}
                        className="w-full"
                      />
                    </label>
                  )}

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                      Style Tags (optional)
                    </span>
                    <input
                      type="text"
                      value={tags}
                      onChange={(e) => setTags(e.target.value)}
                      placeholder="e.g. bansuri flute, soft tabla, warm reverb"
                      className="h-10 px-3 rounded-xl bg-white dark:bg-[#171920] border border-black/[0.08] dark:border-white/[0.1] text-[13px]"
                    />
                  </label>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleGenerate}
                      disabled={isSubmitting}
                      className="inline-flex items-center justify-center gap-2 px-5 h-11 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer flex-1 sm:flex-none"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Submitting…</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4" />
                          <span>Generate Song</span>
                        </>
                      )}
                    </button>

                    {activeJob && (activeJob.status === "queued" || activeJob.status === "processing") && (
                      <button
                        type="button"
                        onClick={handleCancel}
                        className="h-11 px-4 rounded-xl border border-black/[0.12] dark:border-white/[0.14] text-[13px] font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>

                  {/* Active Job Status & Results */}
                  {activeJob && (
                    <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#171920] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {activeJob.title || "Current Generation"}
                          <span className="ml-2 font-normal text-slate-400 dark:text-zinc-500">
                            · {activeJob.providerName} · {activeJob.status}
                          </span>
                        </span>
                        {(activeJob.status === "queued" || activeJob.status === "processing") && (
                          <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
                        )}
                      </div>

                      {activeJob.error && (
                        <p className="text-[12px] text-rose-600 dark:text-rose-400">{activeJob.error}</p>
                      )}

                      {generatedTracks.map((t, idx) => (
                        <div
                          key={`${activeJob.id}-${idx}`}
                          className="flex items-center justify-between gap-3 pt-2 border-t border-black/[0.06] dark:border-white/[0.07]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setPlayerTrack({
                                title: t.title || activeJob.title || `Track ${idx + 1}`,
                                subtitle: `${activeJob.providerName} · ${activeJob.modelId}`,
                                url: t.audioUrl,
                                jobId: activeJob.id,
                                trackIndex: idx,
                                format: t.audioFormat || "mp3",
                              })
                            }
                            className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer flex-1"
                          >
                            <div className="w-8 h-8 rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center shrink-0">
                              <Play className="w-3.5 h-3.5 ml-0.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium truncate">
                                {t.title || `Track ${idx + 1}`}
                              </div>
                              <div className="text-[11px] text-slate-400 dark:text-zinc-500 tabular-nums">
                                {t.audioFormat.toUpperCase()}
                                {t.duration ? ` · ${formatTime(t.duration)}` : ""}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSaveToLibrary(activeJob, idx)}
                              disabled={savingTrackKey === `${activeJob.id}:${idx}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-black/[0.1] dark:border-white/[0.12] text-[11px] font-medium hover:bg-black/[0.03] dark:hover:bg-white/[0.06] cursor-pointer"
                            >
                              <Save className="w-3 h-3" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadMusicJobAudio(
                                  activeJob.id,
                                  idx,
                                  `${(t.title || "adi-track").replace(/\s+/g, "-")}.${t.audioFormat || "mp3"}`
                                ).catch((err) => setError(err?.message || "Download failed."))
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-black/[0.1] dark:border-white/[0.12] text-[11px] font-medium hover:bg-black/[0.03] dark:hover:bg-white/[0.06] cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>{(t.audioFormat || "mp3").toUpperCase()}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#171920] divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden">
                  {library.length === 0 ? (
                    <div className="p-10 text-center text-[13px] text-slate-500 dark:text-zinc-400">
                      No saved tracks yet. Generate a song and click Save to keep it here.
                    </div>
                  ) : (
                    library.map((item) => (
                      <div key={item.id} className="p-3.5 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setPlayerTrack({
                              title: item.title,
                              subtitle: `${item.providerName} · ${item.modelId}`,
                              url: item.audioUrl,
                              jobId: item.jobId,
                              trackIndex: 0,
                              format: item.audioFormat,
                            })
                          }
                          className="flex items-center gap-3 text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="w-9 h-9 rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center shrink-0">
                            <Play className="w-3.5 h-3.5 ml-0.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold truncate">{item.title}</div>
                            <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                              {item.providerName}
                              {item.genre ? ` · ${item.genre}` : ""}
                              {item.language ? ` · ${item.language}` : ""}
                              {` · ${item.audioFormat.toUpperCase()}`}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteLibraryTrack(item.id)}
                          aria-label={`Delete ${item.title}`}
                          className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Sticky Audio Player */}
            {playerTrack && (
              <div className="shrink-0 px-4 sm:px-6 py-3 border-t border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#12141a] flex flex-col gap-2">
                <audio
                  ref={audioRef}
                  src={playerTrack.url}
                  autoPlay
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setTotalTime(e.currentTarget.duration)}
                />
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="w-9 h-9 rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold truncate">{playerTrack.title}</span>
                      <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatTime(currentTime)} / {formatTime(totalTime)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={totalTime || 0}
                      step={0.1}
                      value={currentTime}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setCurrentTime(v);
                        if (audioRef.current) audioRef.current.currentTime = v;
                      }}
                      className="w-full h-1.5"
                    />
                  </div>
                  <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                    <Volume2 className="w-4 h-4 text-slate-400" />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={volume}
                      onChange={(e) => setVolume(Number(e.target.value))}
                      className="w-16"
                    />
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
