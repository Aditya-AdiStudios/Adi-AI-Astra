import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Volume2, Loader2, RotateCcw } from "lucide-react";
import { AstraLiveOrb } from "./live/AstraLiveOrb";
import type { AstraLiveOrbState } from "./live/orbTypes";
import {
  VOICE_OPTIONS,
  applyVoiceSettings,
  normalizeVoiceId,
  synthesizeSpeech,
  type VoiceOption,
} from "../utils/voice";

export interface VoiceSettingsPanelProps {
  voice: string;
  language?: string;
  isDarkMode?: boolean;
  onVoiceChange: (voiceId: string) => void;
}

const VOICE_PREVIEW_LINES: Record<string, string> = {
  Nova: "Hi, I'm Nova. I'm warm, clear, and ready to help whenever you need.",
  Luna: "Hello, I'm Luna. Let's explore ideas and tell great stories together.",
  Sol: "Hey there, I'm Sol! Ready to brainstorm and build something awesome?",
  Zypher: "Good to meet you. I'm Zypher, here for calm, thoughtful answers.",
  Kairo: "Hi, I'm Kairo. Crisp, focused, and ready to get things done.",
  Iris: "I'm Iris. Let's tackle your biggest goals with clarity and confidence.",
};

export const VoiceSettingsPanel: React.FC<VoiceSettingsPanelProps> = ({
  voice,
  language,
  isDarkMode = false,
  onVoiceChange,
}) => {
  const activeVoiceId = normalizeVoiceId(voice);
  const activeVoiceOption: VoiceOption =
    VOICE_OPTIONS.find((v) => v.id === activeVoiceId) || VOICE_OPTIONS[0];

  const [orbState, setOrbState] = useState<AstraLiveOrbState>("listening");
  const [loadingVoiceId, setLoadingVoiceId] = useState<string | null>(null);
  const [speakingVoiceId, setSpeakingVoiceId] = useState<string | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);

  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const aiAnalyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const stopAllAudio = useCallback(() => {
    runSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
        audioElRef.current.removeAttribute("src");
        audioElRef.current.load();
      } catch {}
    }
    if (objectUrlRef.current) {
      try {
        URL.revokeObjectURL(objectUrlRef.current);
      } catch {}
      objectUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (mountedRef.current) {
      setLoadingVoiceId(null);
      setSpeakingVoiceId(null);
      setOrbState("listening");
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopAllAudio();
      if (audioCtxRef.current) {
        try {
          audioCtxRef.current.close();
        } catch {}
        audioCtxRef.current = null;
      }
      aiAnalyserRef.current = null;
      mediaSourceRef.current = null;
    };
  }, [stopAllAudio]);

  const ensureAudioAnalyser = useCallback((el: HTMLAudioElement) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtx();
        mediaSourceRef.current = null;
        aiAnalyserRef.current = null;
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      if (!aiAnalyserRef.current) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.78;
        aiAnalyserRef.current = analyser;
      }
      if (!mediaSourceRef.current) {
        const src = ctx.createMediaElementSource(el);
        src.connect(aiAnalyserRef.current);
        aiAnalyserRef.current.connect(ctx.destination);
        mediaSourceRef.current = src;
      }
    } catch {
      // AudioContext routing is best-effort for orb reactivity
    }
  }, []);

  const speakBrowserFallback = useCallback(
    (voiceId: string, text: string, seq: number) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        if (mountedRef.current && seq === runSeqRef.current) {
          setLoadingVoiceId(null);
          setSpeakingVoiceId(null);
          setOrbState("listening");
          setPreviewNote("Voice preview is unavailable in this browser.");
        }
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        const voices = window.speechSynthesis.getVoices();
        applyVoiceSettings(utter, voices, voiceId, undefined, language || "English");

        utter.onstart = () => {
          if (!mountedRef.current || seq !== runSeqRef.current) return;
          setLoadingVoiceId(null);
          setSpeakingVoiceId(voiceId);
          setOrbState("speaking");
        };
        utter.onend = () => {
          if (!mountedRef.current || seq !== runSeqRef.current) return;
          setLoadingVoiceId(null);
          setSpeakingVoiceId(null);
          setOrbState("listening");
        };
        utter.onerror = () => {
          if (!mountedRef.current || seq !== runSeqRef.current) return;
          setLoadingVoiceId(null);
          setSpeakingVoiceId(null);
          setOrbState("listening");
        };

        setLoadingVoiceId(null);
        setSpeakingVoiceId(voiceId);
        setOrbState("speaking");
        window.speechSynthesis.speak(utter);
      } catch {
        if (mountedRef.current && seq === runSeqRef.current) {
          setLoadingVoiceId(null);
          setSpeakingVoiceId(null);
          setOrbState("listening");
        }
      }
    },
    [language]
  );

  const playVoiceSample = useCallback(
    async (voiceId: string) => {
      stopAllAudio();
      const seq = runSeqRef.current;
      const sampleText =
        VOICE_PREVIEW_LINES[voiceId] ||
        `Hi, I'm ${voiceId}. I'm ready to talk with you.`;

      setPreviewNote(null);
      setLoadingVoiceId(voiceId);
      setOrbState("thinking");

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const result = await synthesizeSpeech({
          text: sampleText,
          voiceSetting: voiceId,
          languageSetting: "English",
          signal: controller.signal,
        });

        if (!mountedRef.current || seq !== runSeqRef.current) {
          try {
            URL.revokeObjectURL(result.audioUrl);
          } catch {}
          return;
        }

        objectUrlRef.current = result.audioUrl;
        if (!audioElRef.current) {
          audioElRef.current = new Audio();
          audioElRef.current.crossOrigin = "anonymous";
        }
        const el = audioElRef.current;
        ensureAudioAnalyser(el);

        el.onplaying = () => {
          if (!mountedRef.current || seq !== runSeqRef.current) return;
          setLoadingVoiceId(null);
          setSpeakingVoiceId(voiceId);
          setOrbState("speaking");
        };
        el.onended = () => {
          if (!mountedRef.current || seq !== runSeqRef.current) return;
          setLoadingVoiceId(null);
          setSpeakingVoiceId(null);
          setOrbState("listening");
        };
        el.onerror = () => {
          if (!mountedRef.current || seq !== runSeqRef.current) return;
          speakBrowserFallback(voiceId, sampleText, seq);
        };

        el.src = result.audioUrl;
        await el.play();
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!mountedRef.current || seq !== runSeqRef.current) return;
        speakBrowserFallback(voiceId, sampleText, seq);
      }
    },
    [ensureAudioAnalyser, speakBrowserFallback, stopAllAudio]
  );

  const handleSelectVoice = useCallback(
    (voiceId: string) => {
      onVoiceChange(voiceId);
      playVoiceSample(voiceId);
    },
    [onVoiceChange, playVoiceSample]
  );

  return (
    <div className="flex flex-col items-center w-full pb-6">
      {/* Live Orb Preview Stage */}
      <div className="w-full flex flex-col items-center justify-center pt-2 pb-6 select-none">
        <div className="relative w-48 h-48 sm:w-56 sm:h-56 flex items-center justify-center">
          <AstraLiveOrb
            state={orbState}
            isDarkMode={isDarkMode}
            micAnalyserRef={micAnalyserRef}
            aiAnalyserRef={aiAnalyserRef}
            isMicOn={false}
            isCallOnHold={false}
            className="w-full h-full"
          />
        </div>

        <div className="text-center mt-2 px-4 max-w-sm">
          <h3 className="text-[22px] font-semibold tracking-tight text-slate-900 dark:text-white">
            {activeVoiceOption.name}
          </h3>
          <p className="text-[13.5px] text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
            {activeVoiceOption.personality} · {activeVoiceOption.gender}
          </p>
          <p className="text-[12.5px] text-slate-500/90 dark:text-zinc-500 mt-1.5 leading-relaxed">
            {activeVoiceOption.desc}
          </p>
          <button
            type="button"
            onClick={() => playVoiceSample(activeVoiceOption.id)}
            disabled={loadingVoiceId === activeVoiceOption.id}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-full text-[13px] font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-zinc-200 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {loadingVoiceId === activeVoiceOption.id ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : speakingVoiceId === activeVoiceOption.id ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            <span>
              {loadingVoiceId === activeVoiceOption.id
                ? "Preparing sample..."
                : speakingVoiceId === activeVoiceOption.id
                  ? "Speaking..."
                  : `Play ${activeVoiceOption.name}`}
            </span>
          </button>
          {previewNote && (
            <p className="text-[12px] text-slate-500 dark:text-zinc-400 mt-2">
              {previewNote}
            </p>
          )}
        </div>
      </div>

      {/* Grouped Voice Selection List (ChatGPT-style) */}
      <div className="w-full rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden shadow-[0_2px_16px_rgba(0,0,0,0.04)]">
        {VOICE_OPTIONS.map((v) => {
          const isSelected = activeVoiceId === v.id;
          const isLoadingThis = loadingVoiceId === v.id;
          const isSpeakingThis = speakingVoiceId === v.id;

          return (
            <button
              key={v.id}
              type="button"
              onClick={() => handleSelectVoice(v.id)}
              className={`w-full min-h-[64px] px-5 py-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                isSelected
                  ? "bg-slate-900/[0.04] dark:bg-white/[0.06]"
                  : "hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.04]"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[15.5px] font-medium text-slate-900 dark:text-white truncate">
                    {v.name}
                  </span>
                  <span className="text-[12.5px] text-slate-500 dark:text-zinc-400 truncate">
                    {v.personality}
                  </span>
                </div>
                <p className="text-[12.5px] text-slate-500 dark:text-zinc-500 truncate mt-0.5">
                  {v.gender} · Tap to preview and select
                </p>
              </div>

              <div className="shrink-0 flex items-center gap-2.5">
                {isLoadingThis ? (
                  <Loader2 className="w-4 h-4 animate-spin text-slate-500 dark:text-zinc-400" />
                ) : isSpeakingThis ? (
                  <Volume2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-pulse" />
                ) : null}
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center border transition-colors ${
                    isSelected
                      ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-950"
                      : "border-slate-300 dark:border-white/20"
                  }`}
                  aria-hidden="true"
                >
                  {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <p className="text-[12px] text-slate-500 dark:text-zinc-500 text-center mt-4 px-4">
        Applies to both Chat read-aloud and Adi Live calls.
      </p>
    </div>
  );
};

export default VoiceSettingsPanel;
