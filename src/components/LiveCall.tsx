import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  Pause,
  Play,
  Check,
  X,
  RotateCcw,
  Sliders,
  PhoneOff,
  Sparkles,
  Globe,
  Brain,
  Volume2,
  Search,
  RefreshCw,
  AlertCircle,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Message, ChatSession } from "../types";
import { apiFetch, resolveWsUrl } from "../config/api";
import { ALL_LANGUAGES, AUTO_LANGUAGE, getLanguageById } from "../config/languages";
import { getAdaptivePreferenceContextSync } from "../services/personalizationEngine";
import {
  VOICE_OPTIONS,
  normalizeVoiceId,
  resolveLiveVoiceName,
  getUserVoiceLanguageSettings,
} from "../utils/voice";
import {
  playCallStartSound,
  playCallEndSound,
  playCallStateBeep,
  isLiveCallSoundsEnabled,
  setLiveCallSoundsEnabled,
  unlockCallAudio,
} from "../utils/callSounds";
import { AstraLiveOrb } from "./live/AstraLiveOrb";
import { AstraLiveStatusIndicator } from "./live/AstraLiveStatusIndicator";
import { createLiveAudioFrame, resolveOrbState } from "./live/orbTypes";
import { createLiveMicCaptureNode, type LiveMicCaptureHandle } from "../utils/liveMicWorklet";

// Base64 PCM helpers for Live Audio Streaming (avoids per-chunk Array.from allocations)
function pcmToBase64(pcmData: Float32Array): string {
  const pcm16 = new Int16Array(pcmData.length);
  for (let i = 0; i < pcmData.length; i++) {
    const s = Math.max(-1, Math.min(1, pcmData[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const buffer = new Uint8Array(pcm16.buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < buffer.byteLength; i += chunkSize) {
    const sub = buffer.subarray(i, Math.min(i + chunkSize, buffer.byteLength));
    binary += String.fromCharCode.apply(null, sub as unknown as number[]);
  }
  return btoa(binary);
}

function base64ToPcm16(base64: string): Int16Array {
  const binaryStr = atob(base64);
  const evenLen = binaryStr.length - (binaryStr.length % 2);
  const buffer = new ArrayBuffer(evenLen);
  const view = new DataView(buffer);
  for (let i = 0; i < evenLen; i++) {
    view.setUint8(i, binaryStr.charCodeAt(i));
  }
  return new Int16Array(buffer);
}

const LIVE_VOICE_VOLUME_KEY = "adi_live_voice_volume";
const BASE_OUTPUT_MAKEUP_GAIN = 2.8; // +8.9 dB post-compressor makeup gain for full broadcast loudness

/**
 * Perceptual volume curve applied AFTER the brick-wall limiter:
 * - 0%   (0.0) -> 0.000 (muted)
 * - 50%  (0.5) -> 0.088 (-21.1 dB, very low)
 * - 75%  (0.75)-> 0.365 (-8.7 dB, noticeably softer)
 * - 100% (1.0) -> 1.000 (0 dB, normal full volume)
 * - >100% (up to 2.0) -> linear boost up to 2.0x
 */
function computeLiveVoiceOutputGain(volume: number): number {
  const clamped = Math.max(0, Math.min(2.0, volume));
  if (clamped <= 0) return 0;
  if (clamped <= 1.0) return Math.pow(clamped, 3.5);
  return clamped;
}

function loadSavedLiveVoiceVolume(): number {
  try {
    const raw = localStorage.getItem(LIVE_VOICE_VOLUME_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 2.0) {
        return parsed;
      }
    }
  } catch {}
  return 1.0;
}

// Preserve exact spacing/subword boundaries from Gemini Live transcription chunks
function appendLiveTranscriptChunk(prev: string, chunk: string): string {
  if (!chunk) return prev;
  if (!prev) return chunk.trimStart();
  if (chunk.length >= prev.length && chunk.startsWith(prev)) {
    return chunk;
  }
  const prevEndsSpace = /\s$/.test(prev);
  const chunkStartsSpace = /^\s/.test(chunk);
  const chunkStartsPunct = /^[.,!?;:'")\]}%]/.test(chunk);
  if (prevEndsSpace || chunkStartsSpace || chunkStartsPunct) {
    return prev + chunk;
  }
  if (/[.!?]$/.test(prev) && /^[A-Za-z0-9]/.test(chunk)) {
    return `${prev} ${chunk}`;
  }
  return prev + chunk;
}

export type AudioState =
  | "NO_AUDIO"
  | "RECEIVING_AUDIO"
  | "AUDIO_RECEIVED"
  | "SPEECH_DETECTED"
  | "SILENCE"
  | "AUDIO_UNAVAILABLE"
  | "AUDIO_INTERRUPTED";

interface LiveCallProps {
  onClose: () => void;
  onUpsertMessage: (msg: Message, options?: { finalize?: boolean }) => void;
  onVideoStateChange?: (isVideoEnabled: boolean) => void;
  activeSessionId?: string;
  sessions: ChatSession[];
  hasConversationMessages?: boolean;
  isDarkMode?: boolean;
  userId?: string;
  userDisplayName?: string;
  voiceSetting?: string;
  language?: string;
  onVoiceChange?: (voice: string) => void;
  onLanguageChange?: (lang: string) => void;
  adiType?: string;
  adiEngine?: "adi_ai" | "gemini" | "puter";
  model?: "auto" | "lite" | "flux" | "flash" | "standard" | "pro" | "codex";
  liveModelMode?: "live" | "live_34" | "live_deep";
  onLiveModelModeChange?: (mode: "live" | "live_34" | "live_deep") => void;
  children?: React.ReactNode;
}

const SUPPORTED_VOICES = VOICE_OPTIONS;

function LiveCallComponent({
  onClose,
  onUpsertMessage,
  onVideoStateChange,
  activeSessionId,
  sessions,
  hasConversationMessages = false,
  isDarkMode = false,
  userId,
  userDisplayName,
  voiceSetting = "Nova",
  language = "Auto detect option",
  onVoiceChange,
  onLanguageChange,
  adiEngine = "adi_ai",
  liveModelMode = "live",
  onLiveModelModeChange,
  children,
}: LiveCallProps) {
  const isLiveCallActive = true;
  const [isMicOn, setIsMicOnState] = useState(true);
  const [isVideoEnabled, setIsVideoEnabledState] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [isCallOnHold, setIsCallOnHold] = useState(false);

  const [memoriesEnabled, setMemoriesEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("adi_reference_memories") !== "false";
    } catch {
      return true;
    }
  });
  const [callSoundsEnabled, setCallSoundsEnabled] = useState<boolean>(() =>
    isLiveCallSoundsEnabled()
  );
  const [voiceVolume, setVoiceVolume] = useState<number>(() =>
    loadSavedLiveVoiceVolume()
  );
  const voiceVolumeRef = useRef<number>(voiceVolume);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isVideoStreamingActive, setIsVideoStreamingActive] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<"menu" | "language" | "thinking" | "voices">("menu");
  const [languageSearch, setLanguageSearch] = useState("");

  const [showLiveConversations, setShowLiveConversations] = useState(false);
  const chatStageContainerRef = useRef<HTMLDivElement | null>(null);

  const [selectedVoice, setSelectedVoice] = useState<string>(() =>
    normalizeVoiceId(voiceSetting || getUserVoiceLanguageSettings().voice)
  );
  const [selectedLanguage, setSelectedLanguage] = useState<string>(() => {
    const raw = language || getUserVoiceLanguageSettings().language || "Auto Detect";
    return raw === "Auto detect option" ? "Auto Detect" : raw;
  });
  const [thinkingLevel, setThinkingLevel] = useState<"standard" | "extended">(
    liveModelMode === "live_deep" ? "extended" : "standard"
  );

  useEffect(() => {
    const nextLevel = liveModelMode === "live_deep" ? "extended" : "standard";
    setThinkingLevel((prev) => (prev === nextLevel ? prev : nextLevel));
  }, [liveModelMode]);

  useEffect(() => {
    if (!showLiveConversations) return;
    const raf = requestAnimationFrame(() => {
      const container = chatStageContainerRef.current;
      if (!container) return;
      const scroller = container.querySelector(".chat-scroll") as HTMLElement | null;
      if (scroller) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [showLiveConversations, hasConversationMessages]);

  useEffect(() => {
    if (voiceSetting) {
      setSelectedVoice(normalizeVoiceId(voiceSetting));
    }
  }, [voiceSetting]);

  useEffect(() => {
    if (language) {
      setSelectedLanguage(language === "Auto detect option" ? "Auto Detect" : language);
    }
  }, [language]);

  useEffect(() => {
    onVideoStateChange?.(isVideoEnabled);
    return () => {
      onVideoStateChange?.(false);
    };
  }, [isVideoEnabled, onVideoStateChange]);

  const [status, setStatus] = useState<
    "initializing" | "connecting" | "listening" | "user_speaking" | "thinking" | "speaking" | "error" | "reconnecting"
  >("initializing");
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [verifiedModel, setVerifiedModel] = useState<string>("gemini-3.8-live");
  const [, setAudioState] = useState<AudioState>("NO_AUDIO");

  const isMicrophoneMuted = !isMicOn;
  const isListening = status === "listening" || status === "user_speaking";
  const isSpeaking = status === "speaking";
  const isThinking = status === "thinking" || isSearchingWeb;

  // Refs synced for 60fps audio & WS callbacks without forcing reconnects
  const isMicOnRef = useRef(isMicOn);
  const isVideoEnabledRef = useRef(isVideoEnabled);
  const isHoldRef = useRef(isCallOnHold);
  const statusRef = useRef(status);
  const memoriesEnabledRef = useRef<boolean>(memoriesEnabled);
  const verifiedModelRef = useRef(verifiedModel);
  const thinkingLevelRef = useRef(thinkingLevel);
  const liveModelModeRef = useRef(liveModelMode);
  const adiEngineRef = useRef(adiEngine);
  const onUpsertMessageRef = useRef(onUpsertMessage);
  const sessionsRef = useRef(sessions);
  const activeSessionIdRef = useRef(activeSessionId);

  isMicOnRef.current = isMicOn;
  isVideoEnabledRef.current = isVideoEnabled;
  isHoldRef.current = isCallOnHold;
  statusRef.current = status;
  verifiedModelRef.current = verifiedModel;
  thinkingLevelRef.current = thinkingLevel;
  liveModelModeRef.current = liveModelMode;
  adiEngineRef.current = adiEngine;
  onUpsertMessageRef.current = onUpsertMessage;
  sessionsRef.current = sessions;
  activeSessionIdRef.current = activeSessionId;

  const isModelTurnCompleteRef = useRef<boolean>(true);
  const interactionStatusRef = useRef<"IDLE" | "IN_PROGRESS">("IDLE");
  const consecutiveSpeechFramesRef = useRef<number>(0);
  const actualBytesSentRef = useRef<number>(0);

  // Live conversation message synchronization refs
  const currentUserMsgIdRef = useRef<string | null>(null);
  const currentUserTurnRef = useRef<string>("");
  const currentUserTimestampRef = useRef<Date | null>(null);
  const currentAiMsgIdRef = useRef<string | null>(null);
  const currentAiTurnRef = useRef<string>("");
  const currentAiTimestampRef = useRef<Date | null>(null);
  const hasOutputTranscriptThisTurnRef = useRef<boolean>(false);
  const transcriptTurnsRef = useRef<{ role: "user" | "ai"; text: string }[]>([]);
  const memorySavedOnCloseRef = useRef<boolean>(false);
  const showLiveConversationsRef = useRef<boolean>(showLiveConversations);
  showLiveConversationsRef.current = showLiveConversations;
  // Buffers spoken user/AI turns locally until the user clicks the center circular orb button
  const bufferedMessagesRef = useRef<Map<string, { msg: Message; finalize: boolean }>>(new Map());

  const setIsMicOn = (val: boolean) => {
    setIsMicOnState(val);
    isMicOnRef.current = val;
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach((track) => {
        try {
          track.enabled = val;
        } catch {}
      });
    }
  };

  const setIsVideoEnabled = (val: boolean) => {
    setIsVideoEnabledState(val);
    isVideoEnabledRef.current = val;
  };

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const allTracksRef = useRef<Set<MediaStreamTrack>>(new Set());
  const isTerminatedRef = useRef<boolean>(false);
  const startChimePlayedRef = useRef<boolean>(false);
  const hasServerErrorRef = useRef<boolean>(false);
  const isMicReadyRef = useRef<boolean>(false);
  const isServerReadyRef = useRef<boolean>(false);
  const connectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const wasEverConnectedRef = useRef<boolean>(false);
  const lastLiveConfigKeyRef = useRef<string>("");
  const captureVideoFrameRef = useRef<(() => void) | null>(null);

  // WebSocket & Audio refs
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const highPassFilterRef = useRef<BiquadFilterNode | null>(null);
  const warmthFilterRef = useRef<BiquadFilterNode | null>(null);
  const clarityFilterRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const makeupGainRef = useRef<GainNode | null>(null);
  const limiterRef = useRef<DynamicsCompressorNode | null>(null);
  const outputVolumeGainRef = useRef<GainNode | null>(null);
  const micCaptureRef = useRef<LiveMicCaptureHandle | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micSilentGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const aiAnalyserRef = useRef<AnalyserNode | null>(null);

  const audioScheduleTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const videoIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mediaSessionIdRef = useRef<number>(0);

  // Shared zero-GC audio telemetry frame read by AstraLiveOrb & AstraLiveStatusIndicator
  const liveAudioFrameRef = useRef(createLiveAudioFrame());

  useEffect(() => {
    memoriesEnabledRef.current = memoriesEnabled;
  }, [memoriesEnabled]);

  const getEffectiveUserId = useCallback(() => {
    if (userId) return userId;
    try {
      return localStorage.getItem("adi_current_user_uid") || "";
    } catch {
      return "";
    }
  }, [userId]);

  const recordLiveMessage = useCallback((msg: Message, finalize: boolean = false) => {
    if (showLiveConversationsRef.current) {
      onUpsertMessageRef.current(msg, { finalize });
      bufferedMessagesRef.current.delete(msg.id);
    } else {
      bufferedMessagesRef.current.set(msg.id, { msg, finalize });
    }
  }, []);

  const toggleLiveConversations = useCallback(() => {
    const next = !showLiveConversationsRef.current;
    showLiveConversationsRef.current = next;
    setShowLiveConversations(next);
    if (next && bufferedMessagesRef.current.size > 0) {
      // Flush all locally buffered turns into the active chat in chronological order
      const pending = Array.from(bufferedMessagesRef.current.values());
      bufferedMessagesRef.current.clear();
      pending.forEach((entry) => {
        onUpsertMessageRef.current(entry.msg, { finalize: entry.finalize });
      });
    }
  }, []);

  const flushOpenUserTurn = useCallback((finalize: boolean = true) => {
    const text = currentUserTurnRef.current.trim();
    if (currentUserMsgIdRef.current && text) {
      recordLiveMessage(
        {
          id: currentUserMsgIdRef.current,
          role: "user",
          content: text,
          timestamp: currentUserTimestampRef.current || new Date(),
        },
        finalize
      );
      if (finalize) {
        transcriptTurnsRef.current.push({ role: "user", text });
      }
    }
    if (finalize) {
      currentUserMsgIdRef.current = null;
      currentUserTurnRef.current = "";
      currentUserTimestampRef.current = null;
    }
  }, [recordLiveMessage]);

  const flushOpenAiTurn = useCallback((finalize: boolean = true) => {
    const text = currentAiTurnRef.current.trim();
    if (currentAiMsgIdRef.current && text) {
      const activeLiveMode = thinkingLevelRef.current === "extended" ? "live_deep" : liveModelModeRef.current;
      const isDeepLive = activeLiveMode === "live_deep";
      const isLive34 = activeLiveMode === "live_34";
      recordLiveMessage(
        {
          id: currentAiMsgIdRef.current,
          role: "assistant",
          content: text,
          timestamp: currentAiTimestampRef.current || new Date(),
          isGenerating: !finalize,
          actualModelUsed: verifiedModelRef.current,
          responseMode: isDeepLive ? "Astra 3.5 Live Deep" : isLive34 ? "Astra 3.4 Live" : "Astra 3.2 Live",
          responseModelPublicId: isDeepLive
            ? "adi-astra-3.5-live-deep"
            : isLive34
              ? "adi-astra-3.4-live"
              : "adi-astra-3.2-live",
          adiEngineUsed: adiEngineRef.current === "gemini" ? "gemini" : "adi_ai",
        },
        finalize
      );
      if (finalize) {
        transcriptTurnsRef.current.push({ role: "ai", text });
      }
    }
    if (finalize) {
      currentAiMsgIdRef.current = null;
      currentAiTurnRef.current = "";
      currentAiTimestampRef.current = null;
      hasOutputTranscriptThisTurnRef.current = false;
    }
  }, [recordLiveMessage]);

  /**
   * Builds the Live Call init payload synchronously from cached localStorage/session data
   * so the WebSocket handshake never blocks on dynamic imports or remote Firestore fetches.
   */
  const buildFastLiveContextPayload = useCallback(() => {
    const uid = getEffectiveUserId();
    let memoryContext = "";
    let customInstructions = "";
    let recentContext = "";

    const currentSession = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current);
    const isTemporaryChat = Boolean(currentSession?.isTemporary);
    const isUnpersonalized = isTemporaryChat && currentSession?.tempChatMode === "unpersonalized";

    if (!isUnpersonalized && memoriesEnabledRef.current) {
      try {
        const saved =
          (uid ? localStorage.getItem(`adi_memory_${uid}`) : null) ||
          localStorage.getItem("adi_memory_guest");
        if (saved) {
          const parsed = JSON.parse(saved);
          const parts: string[] = [];
          if (parsed.summary) parts.push(parsed.summary);
          if (Array.isArray(parsed.memories) && parsed.memories.length > 0) {
            parts.push("Key Facts:\n" + parsed.memories.map((m: string) => `• ${m}`).join("\n"));
          }
          memoryContext = parts.join("\n\n");
        }
      } catch {}
    }

    let baseTone = "Default (Balanced)";
    let adaptivePreferencesContext = "";
    if (!isUnpersonalized) {
      try {
        customInstructions = localStorage.getItem("adi_custom_instructions") || "";
        const storedTone = localStorage.getItem("adi_personalization_tone");
        if (storedTone) {
          baseTone = storedTone;
        } else {
          const settingsRaw = localStorage.getItem("adi_settings");
          if (settingsRaw) {
            const parsed = JSON.parse(settingsRaw);
            if (parsed.baseTone) baseTone = parsed.baseTone;
          }
        }
        adaptivePreferencesContext = getAdaptivePreferenceContextSync({
          userId: uid,
          isTemporaryChat,
          isUnpersonalized,
          isLiveMode: true,
        });
      } catch {}
    }

    try {
      if (currentSession && !currentSession.isTemporary && currentSession.messages?.length > 0) {
        recentContext = currentSession.messages
          .slice(-6)
          .map((m) => `${m.role === "user" ? "User" : "Adi AI"}: ${(m.content || "").slice(0, 400)}`)
          .join("\n");
      }
    } catch {}

    const langMeta = getLanguageById(selectedLanguage || getUserVoiceLanguageSettings().language);

    return {
      type: "init",
      memoryContext,
      customInstructions,
      baseTone,
      adaptivePreferencesContext,
      userName: isUnpersonalized ? "" : userDisplayName || "",
      recentContext,
      videoEnabled: isVideoEnabledRef.current,
      isTemporaryChat,
      isUnpersonalized,
      memoriesEnabled: memoriesEnabledRef.current,
      language: langMeta.name,
      languageCode: langMeta.bcp47,
      languageScript: langMeta.script,
      geminiApiKeys: (() => {
        try {
          const raw = localStorage.getItem("adi_user_gemini_api_keys");
          const parsed = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })(),
    };
  }, [getEffectiveUserId, userDisplayName, selectedLanguage]);

  const markConnectedIfReady = useCallback(() => {
    if (isTerminatedRef.current || hasServerErrorRef.current) return;
    if (!isMicReadyRef.current || !isServerReadyRef.current) return;
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    reconnectAttemptsRef.current = 0;
    wasEverConnectedRef.current = true;
    setErrorMessage("");
    setStatus((prev) =>
      prev === "speaking" || prev === "thinking" || prev === "user_speaking" ? prev : "listening"
    );
    if (isVideoEnabledRef.current) {
      setTimeout(() => captureVideoFrameRef.current?.(), 60);
    }
    if (!startChimePlayedRef.current) {
      startChimePlayedRef.current = true;
      const outCtx = outputAudioCtxRef.current;
      if (outCtx && outCtx.state === "suspended") {
        outCtx.resume().catch(() => {});
      }
      playCallStartSound(outCtx);
    }
  }, []);

  const stopAiAudio = useCallback(() => {
    activeSourcesRef.current.forEach((s) => {
      try {
        s.stop();
        s.disconnect();
      } catch {}
    });
    activeSourcesRef.current = [];
    if (outputAudioCtxRef.current) {
      audioScheduleTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  }, []);

  const ensureOutputMasteringChain = (ctx: AudioContext) => {
    const needsRebuild =
      !masterGainRef.current ||
      masterGainRef.current.context !== ctx ||
      !highPassFilterRef.current ||
      !warmthFilterRef.current ||
      !clarityFilterRef.current ||
      !compressorRef.current ||
      !makeupGainRef.current ||
      !limiterRef.current ||
      !outputVolumeGainRef.current ||
      !aiAnalyserRef.current;

    if (needsRebuild) {
      const masterGain = ctx.createGain();
      masterGain.gain.value = 1.0;

      // Strip sub-bass rumble so tiny phone speakers and the leveler keep full headroom
      const highPassFilter = ctx.createBiquadFilter();
      highPassFilter.type = "highpass";
      highPassFilter.frequency.value = 85;
      highPassFilter.Q.value = 0.7;

      // Subtle low-mid warmth for natural voice body
      const warmthFilter = ctx.createBiquadFilter();
      warmthFilter.type = "lowshelf";
      warmthFilter.frequency.value = 200;
      warmthFilter.gain.value = 1.6;

      // Speech presence boost for clear intelligibility on mobile speakers
      const clarityFilter = ctx.createBiquadFilter();
      clarityFilter.type = "peaking";
      clarityFilter.frequency.value = 2450;
      clarityFilter.Q.value = 0.8;
      clarityFilter.gain.value = 3.0;

      // Gentle speech leveler (evens out soft vs loud words without crushing loudness)
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -20;
      compressor.knee.value = 16;
      compressor.ratio.value = 3.0;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.16;

      // Fixed post-compressor makeup gain restores full normal loudness at 100%
      const makeupGain = ctx.createGain();
      makeupGain.gain.value = BASE_OUTPUT_MAKEUP_GAIN;

      // Safety brick-wall limiter keeps 100% normal volume clean and unclipped
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.2;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.05;

      // Post-limiter user volume control so the limiter cannot boost quiet levels back up
      const outputVolumeGain = ctx.createGain();
      outputVolumeGain.gain.value = computeLiveVoiceOutputGain(voiceVolumeRef.current);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      masterGain.connect(highPassFilter);
      highPassFilter.connect(warmthFilter);
      warmthFilter.connect(clarityFilter);
      clarityFilter.connect(compressor);
      compressor.connect(makeupGain);
      makeupGain.connect(limiter);
      limiter.connect(outputVolumeGain);
      outputVolumeGain.connect(analyser);
      analyser.connect(ctx.destination);

      masterGainRef.current = masterGain;
      highPassFilterRef.current = highPassFilter;
      warmthFilterRef.current = warmthFilter;
      clarityFilterRef.current = clarityFilter;
      compressorRef.current = compressor;
      makeupGainRef.current = makeupGain;
      limiterRef.current = limiter;
      outputVolumeGainRef.current = outputVolumeGain;
      aiAnalyserRef.current = analyser;
    } else if (outputVolumeGainRef.current) {
      const targetGain = computeLiveVoiceOutputGain(voiceVolumeRef.current);
      try {
        outputVolumeGainRef.current.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.015);
      } catch {
        outputVolumeGainRef.current.gain.value = targetGain;
      }
    }
    return masterGainRef.current!;
  };

  const handleVoiceVolumeChange = useCallback((nextVolume: number) => {
    const clamped = Math.max(0, Math.min(2.0, Math.round(nextVolume * 20) / 20));
    voiceVolumeRef.current = clamped;
    setVoiceVolume(clamped);
    try {
      localStorage.setItem(LIVE_VOICE_VOLUME_KEY, String(clamped));
    } catch {}
    if (outputVolumeGainRef.current && outputAudioCtxRef.current) {
      const targetGain = computeLiveVoiceOutputGain(clamped);
      try {
        outputVolumeGainRef.current.gain.cancelScheduledValues(outputAudioCtxRef.current.currentTime);
        outputVolumeGainRef.current.gain.setTargetAtTime(
          targetGain,
          outputAudioCtxRef.current.currentTime,
          0.015
        );
      } catch {
        outputVolumeGainRef.current.gain.value = targetGain;
      }
    }
  }, []);

  const playAudioChunk = (base64PCM: string) => {
    if (!outputAudioCtxRef.current) return;
    const ctx = outputAudioCtxRef.current;

    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const pcm16 = base64ToPcm16(base64PCM);
    if (pcm16.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, pcm16.length, 24000);
    const channelData = audioBuffer.getChannelData(0);
    let sumSq = 0;
    for (let i = 0; i < pcm16.length; i++) {
      const sample = pcm16[i] / 32768;
      channelData[i] = sample;
      sumSq += sample * sample;
    }

    // Normalize speech body toward -13.5 dBFS RMS with smooth soft-knee peak guard
    // so single consonant spikes don't starve the entire chunk of volume.
    const rms = Math.sqrt(sumSq / pcm16.length);
    if (rms > 0.002 && rms < 0.21) {
      const gain = Math.min(3.8, 0.21 / rms);
      for (let i = 0; i < channelData.length; i++) {
        const s = channelData[i] * gain;
        const abs = Math.abs(s);
        if (abs > 0.8) {
          channelData[i] = Math.sign(s) * (0.8 + 0.18 * Math.tanh((abs - 0.8) / 0.18));
        } else {
          channelData[i] = s;
        }
      }
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;

    const chunkGain = ctx.createGain();
    chunkGain.gain.value = 1.0;

    const masterGain = ensureOutputMasteringChain(ctx);
    source.connect(chunkGain);
    chunkGain.connect(masterGain);

    const currentTime = ctx.currentTime;
    const scheduleTime = Math.max(audioScheduleTimeRef.current, currentTime + 0.025);

    source.start(scheduleTime);
    audioScheduleTimeRef.current = scheduleTime + audioBuffer.duration;

    activeSourcesRef.current.push(source);
    source.onended = () => {
      try {
        chunkGain.disconnect();
      } catch {}
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0 && isModelTurnCompleteRef.current) {
        if (!isHoldRef.current) {
          setStatus(interactionStatusRef.current === "IN_PROGRESS" ? "thinking" : "listening");
        }
      }
    };
  };

  const handleFunctionCall = async (call: any) => {
    const actionName = call.name;
    const args = call.args || call.arguments || {};
    let resultStr = "Action completed";

    if (actionName === "saveMemory") {
      const fact = typeof args.fact === "string" ? args.fact.trim() : "";
      const uid = getEffectiveUserId();
      const activeSess = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current);
      const isSessTemp = Boolean(activeSess?.isTemporary);
      const isSessUnpersonalized = isSessTemp && activeSess?.tempChatMode === "unpersonalized";
      if (isSessTemp || isSessUnpersonalized) {
        resultStr = "Cannot save long-term memories during a temporary or unpersonalized session.";
      } else if (!memoriesEnabledRef.current) {
        resultStr = "Memory saving is currently turned off by the user in settings.";
      } else if (fact && uid) {
        try {
          const { addUserMemoryFact } = await import("../services/firebase");
          await addUserMemoryFact(uid, fact);
          resultStr = `Saved to long-term memory: "${fact}"`;
        } catch {
          resultStr = "Could not save memory remotely, cached locally if possible.";
        }
      } else if (fact) {
        try {
          const guestRaw = localStorage.getItem("adi_memory_guest") || '{"summary":"","memories":[]}';
          const parsed = JSON.parse(guestRaw);
          const list = Array.isArray(parsed.memories) ? parsed.memories : [];
          if (!list.includes(fact)) list.push(fact);
          localStorage.setItem("adi_memory_guest", JSON.stringify({ ...parsed, memories: list, updatedAt: Date.now() }));
          resultStr = `Remembered for this device: "${fact}"`;
        } catch {
          resultStr = "No signed-in account found to persist cloud memory.";
        }
      }
    } else if (actionName === "searchWeb" || (args && /search|weather|news|lookup|web/i.test(String(args.action || "")))) {
      const q = String(args.query || args.parameters?.query || args.parameters?.topic || args.action || "latest news").trim();
      setIsSearchingWeb(true);
      try {
        const resp = await apiFetch("/api/web-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q }),
        });
        const data = await resp.json();
        if (Array.isArray(data?.results) && data.results.length > 0) {
          resultStr = data.results
            .slice(0, 5)
            .map((r: any, idx: number) => `${idx + 1}. ${r.title} (${r.domain || "web"}): ${r.snippet}`)
            .join("\n");
        } else {
          resultStr = `No web search snippets found for "${q}".`;
        }
      } catch {
        resultStr = `Web search temporarily unavailable for "${q}".`;
      } finally {
        setIsSearchingWeb(false);
      }
    } else if (args && args.action) {
      if (args.action === "set_alarm") resultStr = "Alarm set successfully";
    }

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          functionResult: {
            id: call.id,
            name: actionName,
            response: { result: resultStr },
          },
        })
      );
    }
  };

  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const captureVideoFrame = useCallback(() => {
    if (!isVideoEnabledRef.current || !videoRef.current || isHoldRef.current || isTerminatedRef.current) return;
    const videoEl = videoRef.current;
    if (videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) return;

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement("canvas");
    }
    const canvas = captureCanvasRef.current;

    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(videoEl.videoWidth, videoEl.videoHeight));
    const targetW = Math.max(160, Math.round(videoEl.videoWidth * scale));
    const targetH = Math.max(120, Math.round(videoEl.videoHeight * scale));

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(videoEl, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.75);
      const base64 = dataUrl.split(",")[1];
      if (base64 && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ video: base64 }));
      }
    }
  }, []);
  captureVideoFrameRef.current = captureVideoFrame;

  const connectLiveAPI = useCallback((isReconnect = false) => {
    hasServerErrorRef.current = false;
    isServerReadyRef.current = false;
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setStatus(isReconnect ? "reconnecting" : isMicReadyRef.current ? "connecting" : "initializing");
    stopAiAudio();
    if (wsRef.current) {
      const oldWs = wsRef.current;
      oldWs.onopen = null;
      oldWs.onmessage = null;
      oldWs.onerror = null;
      oldWs.onclose = null;
      try {
        oldWs.close(1000, "Reconnecting");
      } catch {}
      wsRef.current = null;
    }

    const canonicalAdiVoice = normalizeVoiceId(selectedVoice);
    const voiceName = resolveLiveVoiceName(canonicalAdiVoice);
    const langMeta = getLanguageById(selectedLanguage || getUserVoiceLanguageSettings().language);
    const activeLiveMode = thinkingLevel === "extended" ? "live_deep" : liveModelMode;
    const liveModel =
      activeLiveMode === "live_deep"
        ? "gemini-3.8-live-extended-thinking"
        : activeLiveMode === "live_34"
          ? "gemini-4-live"
          : "gemini-3.8-live";
    const adiLiveModelId =
      activeLiveMode === "live_deep"
        ? "adi-astra-3.5-live-deep"
        : activeLiveMode === "live_34"
          ? "adi-astra-3.4-live"
          : "adi-astra-3.2-live";
    const wsUrl = resolveWsUrl(
      `/live?voice=${encodeURIComponent(
        voiceName
      )}&adiVoice=${encodeURIComponent(canonicalAdiVoice)}&model=${encodeURIComponent(
        liveModel
      )}&adiModel=${encodeURIComponent(adiLiveModelId)}&engine=${encodeURIComponent(
        adiEngine === "gemini" ? "gemini" : "adi_ai"
      )}&thinkingLevel=${encodeURIComponent(
        activeLiveMode === "live_34" ? "live_34" : thinkingLevel
      )}&language=${encodeURIComponent(langMeta.id)}&languageCode=${encodeURIComponent(
        langMeta.bcp47
      )}&languageScript=${encodeURIComponent(langMeta.script)}`
    );

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    // Connection timeout so users are never stuck endlessly on Connecting...
    connectTimeoutRef.current = setTimeout(() => {
      if (wsRef.current !== ws || isTerminatedRef.current) return;
      if (isServerReadyRef.current) return;
      hasServerErrorRef.current = true;
      try {
        ws.close(1000, "Connect timeout");
      } catch {}
      setStatus("error");
      setErrorMessage("Live Call took too long to connect. Please check your network and tap Reconnect.");
    }, 14000);

    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      if (isMicReadyRef.current) setStatus("connecting");
      try {
        const initPayload = buildFastLiveContextPayload();
        ws.send(JSON.stringify(initPayload));
      } catch {
        try {
          ws.send(JSON.stringify({ type: "init" }));
        } catch {}
      }
      setErrorMessage("");
      // Warm remote memory cache lazily in background without delaying live connection
      const uid = getEffectiveUserId();
      if (uid && memoriesEnabledRef.current) {
        import("../services/gemini")
          .then(({ getUserMemory }) => getUserMemory(uid))
          .catch(() => {});
      }
    };

    ws.onmessage = (e) => {
      if (wsRef.current !== ws) return;
      try {
        const msg = JSON.parse(e.data);
        if (msg.error) {
          console.warn("Live API Error:", msg.error);
          if (connectTimeoutRef.current) {
            clearTimeout(connectTimeoutRef.current);
            connectTimeoutRef.current = null;
          }
          hasServerErrorRef.current = true;
          isServerReadyRef.current = false;
          setIsSearchingWeb(false);
          setStatus("error");
          setErrorMessage(
            typeof msg.error === "string" ? msg.error : "Connection to Live Call failed."
          );
          return;
        }

        if (typeof msg.searchingWeb === "boolean") {
          setIsSearchingWeb(msg.searchingWeb);
          if (msg.searchingWeb && !isHoldRef.current) {
            setStatus("thinking");
          }
          if (msg.searchingWeb && Object.keys(msg).length <= 3) return;
        }

        if (msg.connected) {
          hasServerErrorRef.current = false;
          isServerReadyRef.current = true;
          if (msg.model) setVerifiedModel(msg.model);
          if (msg.audioState) setAudioState(msg.audioState);
          if (isMicReadyRef.current) {
            markConnectedIfReady();
          } else {
            setStatus("initializing");
          }
          return;
        }

        if (msg.videoAck) {
          setIsVideoStreamingActive(true);
          return;
        }

        if (msg.model) setVerifiedModel(msg.model);
        if (msg.audioState) setAudioState(msg.audioState);

        // User spoken live transcription -> stream directly into active ChatSession
        if (msg.inputTranscript) {
          if (currentAiMsgIdRef.current) {
            flushOpenAiTurn(true);
          }
          if (!currentUserMsgIdRef.current) {
            currentUserMsgIdRef.current = crypto.randomUUID();
            currentUserTimestampRef.current = new Date();
            currentUserTurnRef.current = "";
          }
          currentUserTurnRef.current = appendLiveTranscriptChunk(
            currentUserTurnRef.current,
            String(msg.inputTranscript)
          );
          const trimmed = currentUserTurnRef.current.trim();
          if (trimmed) {
            recordLiveMessage(
              {
                id: currentUserMsgIdRef.current,
                role: "user",
                content: trimmed,
                timestamp: currentUserTimestampRef.current || new Date(),
              },
              false
            );
          }
        }

        // AI spoken live transcription / text -> buffer until center orb button is active
        const isOutTranscript = Boolean(msg.outputTranscript);
        if (isOutTranscript) {
          hasOutputTranscriptThisTurnRef.current = true;
        }
        const rawTextPiece = msg.outputTranscript || (!hasOutputTranscriptThisTurnRef.current ? msg.text : "");
        if (rawTextPiece) {
          if (currentUserMsgIdRef.current) {
            flushOpenUserTurn(true);
          }
          if (!currentAiMsgIdRef.current) {
            currentAiMsgIdRef.current = crypto.randomUUID();
            currentAiTimestampRef.current = new Date();
            currentAiTurnRef.current = "";
          }
          currentAiTurnRef.current = appendLiveTranscriptChunk(
            currentAiTurnRef.current,
            String(rawTextPiece)
          );
          const trimmedAi = currentAiTurnRef.current.trim();
          if (trimmedAi) {
            const activeLiveMode = thinkingLevelRef.current === "extended" ? "live_deep" : liveModelModeRef.current;
            const isDeepLive = activeLiveMode === "live_deep";
            const isLive34 = activeLiveMode === "live_34";
            recordLiveMessage(
              {
                id: currentAiMsgIdRef.current,
                role: "assistant",
                content: trimmedAi,
                timestamp: currentAiTimestampRef.current || new Date(),
                isGenerating: true,
                actualModelUsed: verifiedModelRef.current,
                responseMode: isDeepLive ? "Astra 3.5 Live Deep" : isLive34 ? "Astra 3.4 Live" : "Astra 3.2 Live",
                responseModelPublicId: isDeepLive
                  ? "adi-astra-3.5-live-deep"
                  : isLive34
                    ? "adi-astra-3.4-live"
                    : "adi-astra-3.2-live",
                adiEngineUsed: adiEngineRef.current === "gemini" ? "gemini" : "adi_ai",
              },
              false
            );
          }
        }

        if (msg.audio) {
          if (!isHoldRef.current) {
            isModelTurnCompleteRef.current = false;
            setIsSearchingWeb(false);
            setStatus("speaking");
            playAudioChunk(msg.audio);
          }
        }

        if (msg.interrupted) {
          stopAiAudio();
          isModelTurnCompleteRef.current = true;
          setIsSearchingWeb(false);
          setAudioState("AUDIO_INTERRUPTED");
          flushOpenAiTurn(true);
          if (!isHoldRef.current) setStatus("listening");
        }

        if (msg.turnComplete) {
          isModelTurnCompleteRef.current = true;
          setIsSearchingWeb(false);
          const interStatus = msg.interactionStatus || "IDLE";
          interactionStatusRef.current = interStatus;

          flushOpenUserTurn(true);
          flushOpenAiTurn(true);

          if (actualBytesSentRef.current > 0) {
            setAudioState("AUDIO_RECEIVED");
          } else {
            setAudioState("NO_AUDIO");
          }

          if (
            activeSourcesRef.current.length === 0 &&
            outputAudioCtxRef.current &&
            outputAudioCtxRef.current.currentTime >= audioScheduleTimeRef.current - 0.05
          ) {
            if (!isHoldRef.current) {
              setStatus(interStatus === "IN_PROGRESS" ? "thinking" : "listening");
            }
          }
        }

        if (msg.functionCall) {
          handleFunctionCall(msg.functionCall);
        }
      } catch (err) {
        console.warn("WS parse warning", err);
      }
    };

    ws.onerror = () => {
      if (wsRef.current !== ws) return;
      if (hasServerErrorRef.current) return;
      if (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) return;
      isServerReadyRef.current = false;
      setStatus("reconnecting");
    };

    ws.onclose = (event) => {
      if (wsRef.current !== ws) return;
      if (connectTimeoutRef.current) {
        clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }
      isServerReadyRef.current = false;
      if (event.code === 1000 || hasServerErrorRef.current || isTerminatedRef.current) return;
      const attempt = reconnectAttemptsRef.current + 1;
      if (attempt > 3) {
        setStatus("error");
        setErrorMessage("Live Call disconnected. Please check your connection and tap Reconnect.");
        return;
      }
      reconnectAttemptsRef.current = attempt;
      setStatus("reconnecting");
      const delayMs = Math.min(4000, 1000 * Math.pow(2, attempt - 1));
      reconnectTimerRef.current = setTimeout(() => {
        if (wsRef.current === ws && !isTerminatedRef.current) connectLiveAPI(true);
      }, delayMs);
    };
  }, [
    selectedVoice,
    selectedLanguage,
    thinkingLevel,
    adiEngine,
    buildFastLiveContextPayload,
    getEffectiveUserId,
    markConnectedIfReady,
    stopAiAudio,
  ]);

  const startMedia = async () => {
    if (isTerminatedRef.current) return;
    const sessionId = ++mediaSessionIdRef.current;
    isMicReadyRef.current = false;
    hasServerErrorRef.current = false;
    startChimePlayedRef.current = false;
    setErrorMessage("");
    setStatus("initializing");
    unlockCallAudio();

    // Check remembered mic permission state non-blockingly for faster UX awareness
    try {
      if (navigator.permissions?.query) {
        navigator.permissions
          .query({ name: "microphone" as PermissionName })
          .then((perm) => {
            if (perm.state === "denied") {
              try { localStorage.setItem("adi_mic_permission", "denied"); } catch {}
            } else if (perm.state === "granted") {
              try { localStorage.setItem("adi_mic_permission", "granted"); } catch {}
            }
          })
          .catch(() => {});
      }
    } catch {}

    // PARALLEL PIPELINE: Open WebSocket AND initialize mic + AudioContexts at the exact same time!
    connectLiveAPI(false);

    try {
      const AudioCtxCtor = window.AudioContext || (window as any).webkitAudioContext;
      const micPromise = navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });

      // Prefer play-and-record session type on browsers that support it (e.g., iOS Safari 17+)
      // so simultaneous mic capture doesn't silence or duck speaker playback.
      try {
        const navAny = navigator as any;
        if (navAny?.audioSession && typeof navAny.audioSession === "object") {
          navAny.audioSession.type = "play-and-record";
        }
      } catch {}

      // Reuse existing AudioContexts if still alive and open, otherwise create both simultaneously
      let inputCtx: AudioContext;
      if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== "closed") {
        inputCtx = inputAudioCtxRef.current;
      } else {
        try {
          inputCtx = new AudioCtxCtor({ sampleRate: 16000 });
        } catch {
          inputCtx = new AudioCtxCtor();
        }
      }
      inputAudioCtxRef.current = inputCtx;

      let outputCtx: AudioContext;
      if (outputAudioCtxRef.current && outputAudioCtxRef.current.state !== "closed") {
        outputCtx = outputAudioCtxRef.current;
      } else {
        try {
          outputCtx = new AudioCtxCtor({ sampleRate: 24000, latencyHint: "playback" });
        } catch {
          outputCtx = new AudioCtxCtor();
        }
      }
      outputCtx.onstatechange = () => {
        if (
          outputAudioCtxRef.current === outputCtx &&
          outputCtx.state === "suspended" &&
          !isTerminatedRef.current &&
          !isHoldRef.current
        ) {
          outputCtx.resume().catch(() => {});
        }
      };
      outputAudioCtxRef.current = outputCtx;

      const [stream] = await Promise.all([
        micPromise,
        inputCtx.state === "suspended" ? inputCtx.resume().catch(() => {}) : Promise.resolve(),
        outputCtx.state === "suspended" ? outputCtx.resume().catch(() => {}) : Promise.resolve(),
      ]);

      try { localStorage.setItem("adi_mic_permission", "granted"); } catch {}

      if (isTerminatedRef.current || mediaSessionIdRef.current !== sessionId) {
        stream.getTracks().forEach((t) => {
          try {
            t.enabled = false;
            t.stop();
          } catch {}
        });
        return;
      }

      streamRef.current = stream;
      stream.getTracks().forEach((t) => {
        allTracksRef.current.add(t);
        if (t.kind === "audio") {
          t.enabled = isMicOnRef.current;
        }
      });

      ensureOutputMasteringChain(outputCtx);

      if (micCaptureRef.current) {
        try {
          micCaptureRef.current.disconnect();
        } catch {}
        micCaptureRef.current = null;
      }
      if (micSourceRef.current) {
        try { micSourceRef.current.disconnect(); } catch {}
      }
      if (micSilentGainRef.current) {
        try { micSilentGainRef.current.disconnect(); } catch {}
      }
      if (analyserRef.current) {
        try { analyserRef.current.disconnect(); } catch {}
      }

      const source = inputCtx.createMediaStreamSource(stream);
      micSourceRef.current = source;

      const analyser = inputCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const silentSink = inputCtx.createGain();
      silentSink.gain.value = 0;
      micSilentGainRef.current = silentSink;

      const handleMicAudioChunk = (channelData: Float32Array) => {
        if (!isMicOnRef.current || isHoldRef.current || isTerminatedRef.current) return;

        let sumSquares = 0;
        for (let i = 0; i < channelData.length; i++) {
          sumSquares += channelData[i] * channelData[i];
        }
        const rms = Math.sqrt(sumSquares / channelData.length);

        const chunkBytes = channelData.length * 2;
        actualBytesSentRef.current += chunkBytes;

        const aiCurrentlyPlaying = activeSourcesRef.current.length > 0;
        const speechThreshold = aiCurrentlyPlaying ? 0.095 : 0.028;
        const bargeInFramesNeeded = channelData.length <= 1024 ? 4 : 3;

        const isUserSpeakingNow = rms > speechThreshold;
        if (isUserSpeakingNow) {
          consecutiveSpeechFramesRef.current++;
          setAudioState("SPEECH_DETECTED");

          if (aiCurrentlyPlaying && consecutiveSpeechFramesRef.current >= bargeInFramesNeeded) {
            stopAiAudio();
            isModelTurnCompleteRef.current = true;
            setAudioState("AUDIO_INTERRUPTED");
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ interrupt: true }));
            }
            if (!isHoldRef.current) setStatus("user_speaking");
          } else if (
            !aiCurrentlyPlaying &&
            !isHoldRef.current &&
            isServerReadyRef.current &&
            statusRef.current !== "speaking"
          ) {
            setStatus("user_speaking");
          }
        } else {
          consecutiveSpeechFramesRef.current = Math.max(0, consecutiveSpeechFramesRef.current - 1);
          if (consecutiveSpeechFramesRef.current === 0) {
            setAudioState((prev) => (prev === "SPEECH_DETECTED" ? "SILENCE" : prev));
          }
          if (
            statusRef.current === "user_speaking" &&
            !isHoldRef.current &&
            isServerReadyRef.current &&
            consecutiveSpeechFramesRef.current === 0
          ) {
            setStatus("listening");
          }
        }

        const base64 = pcmToBase64(channelData);
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && isServerReadyRef.current) {
          wsRef.current.send(JSON.stringify({ audio: base64 }));
        }
      };

      const micCapture = await createLiveMicCaptureNode(inputCtx, source, silentSink, handleMicAudioChunk);
      if (isTerminatedRef.current || mediaSessionIdRef.current !== sessionId) {
        micCapture.disconnect();
        return;
      }
      micCaptureRef.current = micCapture;

      isMicReadyRef.current = true;
      if (isServerReadyRef.current) {
        markConnectedIfReady();
      } else if (!hasServerErrorRef.current) {
        setStatus("connecting");
      }
    } catch (err: any) {
      if (isTerminatedRef.current) return;
      isMicReadyRef.current = false;
      hasServerErrorRef.current = true;
      if (connectTimeoutRef.current) {
        clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }
      if (wsRef.current) {
        try { wsRef.current.close(1000, "Mic unavailable"); } catch {}
        wsRef.current = null;
      }
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        try { localStorage.setItem("adi_mic_permission", "denied"); } catch {}
      }
      console.warn("Camera/Mic Error:", err);
      setStatus("error");
      setErrorMessage(
        err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError"
          ? "Microphone permission was denied. Please allow microphone access in your browser and tap Reconnect."
          : "Could not access microphone. Please check your audio device and tap Reconnect."
      );
    }
  };

  const stopVideoTracks = useCallback(() => {
    setIsVideoStreamingActive(false);
    if (videoIntervalRef.current) {
      clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ videoStopped: true }));
      } catch {}
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
        videoRef.current.load();
      } catch {}
    }
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
        } catch {}
      });
      videoStreamRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getVideoTracks().forEach((t) => {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
          streamRef.current?.removeTrack(t);
        } catch {}
      });
    }
    allTracksRef.current.forEach((t) => {
      if (t.kind === "video") {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
        } catch {}
      }
    });
  }, []);

  // Acquire real browser camera stream for full-area chat background + 1 FPS frames
  useEffect(() => {
    if (isTerminatedRef.current) return;
    let cancelled = false;
    let attachRetry1: ReturnType<typeof setTimeout> | null = null;
    let attachRetry2: ReturnType<typeof setTimeout> | null = null;

    if (!isVideoEnabled) {
      setCameraError(null);
      stopVideoTracks();
      return;
    }

    const startCameraStream = async () => {
      setCameraError(null);
      stopVideoTracks();

      let vStream: MediaStream | null = null;
      const candidateConstraints: MediaStreamConstraints[] = [
        { video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } } },
        { video: { facingMode } },
        { video: true },
      ];

      let lastErr: any = null;
      for (const constraints of candidateConstraints) {
        try {
          vStream = await navigator.mediaDevices.getUserMedia(constraints);
          if (vStream) break;
        } catch (err: any) {
          lastErr = err;
        }
      }

      if (!vStream) {
        if (!cancelled && !isTerminatedRef.current) {
          console.warn("Could not start video track:", lastErr);
          setCameraError(
            lastErr?.name === "NotAllowedError"
              ? "Camera permission denied. Allow camera access in browser settings to use Video."
              : "Camera unavailable on this device or blocked by browser."
          );
          setIsVideoEnabled(false);
        }
        return;
      }

      if (cancelled || isTerminatedRef.current || !isVideoEnabledRef.current) {
        vStream.getTracks().forEach((t) => {
          try {
            t.enabled = false;
            t.stop();
          } catch {}
        });
        return;
      }

      videoStreamRef.current = vStream;
      vStream.getTracks().forEach((t) => {
        allTracksRef.current.add(t);
      });

      const attachAndPlay = () => {
        if (cancelled || !videoRef.current || !videoStreamRef.current) return;
        const vid = videoRef.current;
        if (vid.srcObject !== videoStreamRef.current) {
          vid.srcObject = videoStreamRef.current;
        }
        const onFrameReady = () => {
          captureVideoFrame();
        };
        vid.onloadedmetadata = onFrameReady;
        vid.onloadeddata = onFrameReady;
        vid.oncanplay = onFrameReady;
        vid.onplaying = onFrameReady;
        vid.play().then(onFrameReady).catch(() => {});
      };

      attachAndPlay();
      attachRetry1 = setTimeout(attachAndPlay, 100);
      attachRetry2 = setTimeout(attachAndPlay, 350);

      if (videoIntervalRef.current) clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = setInterval(captureVideoFrame, 1000);
    };

    startCameraStream();

    return () => {
      cancelled = true;
      if (attachRetry1) clearTimeout(attachRetry1);
      if (attachRetry2) clearTimeout(attachRetry2);
      stopVideoTracks();
    };
  }, [isVideoEnabled, facingMode, captureVideoFrame, stopVideoTracks]);

  // Resume suspended AudioContexts on pointer interaction
  useEffect(() => {
    const resumeSuspendedAudio = () => {
      if (inputAudioCtxRef.current?.state === "suspended") {
        inputAudioCtxRef.current.resume().catch(() => {});
      }
      if (outputAudioCtxRef.current?.state === "suspended") {
        outputAudioCtxRef.current.resume().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", resumeSuspendedAudio, { passive: true });
    window.addEventListener("touchstart", resumeSuspendedAudio, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", resumeSuspendedAudio);
      window.removeEventListener("touchstart", resumeSuspendedAudio);
    };
  }, []);

  const persistLiveSessionMemory = useCallback(() => {
    if (memorySavedOnCloseRef.current || !memoriesEnabledRef.current) return;
    const uid = getEffectiveUserId();
    const turns = transcriptTurnsRef.current;
    if (!uid || turns.length < 2) return;

    const currentSession = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current);
    if (currentSession?.isTemporary) return;

    memorySavedOnCloseRef.current = true;
    const messagesForMemory: Message[] = turns.map((t, idx) => ({
      id: `live_${Date.now()}_${idx}`,
      role: t.role === "user" ? "user" : "assistant",
      content: t.text,
      timestamp: new Date(),
    }));

    import("../services/gemini")
      .then(({ updateUserMemory }) => updateUserMemory(uid, messagesForMemory, false))
      .catch(() => {});
  }, [getEffectiveUserId]);

  const stopAll = useCallback(() => {
    flushOpenUserTurn(true);
    flushOpenAiTurn(true);
    persistLiveSessionMemory();
    isTerminatedRef.current = true;
    isMicReadyRef.current = false;
    isServerReadyRef.current = false;
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    mediaSessionIdRef.current++;
    stopAiAudio();
    stopVideoTracks();

    allTracksRef.current.forEach((track) => {
      try {
        track.enabled = false;
        track.stop();
      } catch {}
    });
    allTracksRef.current.clear();

    if (micCaptureRef.current) {
      try {
        micCaptureRef.current.disconnect();
      } catch {}
      micCaptureRef.current = null;
    }
    if (micSourceRef.current) {
      try { micSourceRef.current.disconnect(); } catch {}
    }
    if (micSilentGainRef.current) {
      try { micSilentGainRef.current.disconnect(); } catch {}
    }
    if (analyserRef.current) {
      try { analyserRef.current.disconnect(); } catch {}
    }
    if (masterGainRef.current) {
      try { masterGainRef.current.disconnect(); } catch {}
      masterGainRef.current = null;
    }
    if (highPassFilterRef.current) {
      try { highPassFilterRef.current.disconnect(); } catch {}
      highPassFilterRef.current = null;
    }
    if (warmthFilterRef.current) {
      try { warmthFilterRef.current.disconnect(); } catch {}
      warmthFilterRef.current = null;
    }
    if (clarityFilterRef.current) {
      try { clarityFilterRef.current.disconnect(); } catch {}
      clarityFilterRef.current = null;
    }
    if (compressorRef.current) {
      try { compressorRef.current.disconnect(); } catch {}
      compressorRef.current = null;
    }
    if (makeupGainRef.current) {
      try { makeupGainRef.current.disconnect(); } catch {}
      makeupGainRef.current = null;
    }
    if (limiterRef.current) {
      try { limiterRef.current.disconnect(); } catch {}
      limiterRef.current = null;
    }
    if (outputVolumeGainRef.current) {
      try { outputVolumeGainRef.current.disconnect(); } catch {}
      outputVolumeGainRef.current = null;
    }
    if (aiAnalyserRef.current) {
      try { aiAnalyserRef.current.disconnect(); } catch {}
      aiAnalyserRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      try { inputAudioCtxRef.current.close(); } catch {}
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      try {
        outputAudioCtxRef.current.onstatechange = null;
        outputAudioCtxRef.current.close();
      } catch {}
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000, "Call Ended");
      } catch {}
      wsRef.current = null;
    }
  }, [flushOpenAiTurn, flushOpenUserTurn, persistLiveSessionMemory, stopAiAudio, stopVideoTracks]);

  useEffect(() => {
    isTerminatedRef.current = false;
    lastLiveConfigKeyRef.current = `${selectedVoice}|${selectedLanguage}|${thinkingLevel}|${liveModelMode}`;
    startMedia();
    return () => {
      stopAll();
    };
  }, []);

  useEffect(() => {
    const nextKey = `${selectedVoice}|${selectedLanguage}|${thinkingLevel}|${liveModelMode}`;
    if (!lastLiveConfigKeyRef.current || lastLiveConfigKeyRef.current === nextKey) return;
    lastLiveConfigKeyRef.current = nextKey;
    if (!isTerminatedRef.current && wsRef.current) {
      connectLiveAPI(false);
    }
  }, [selectedVoice, selectedLanguage, thinkingLevel, liveModelMode]);

  const handleToggleMic = () => {
    const nextState = !isMicOn;
    setIsMicOn(nextState);
    playCallStateBeep(nextState, outputAudioCtxRef.current);
  };

  const handleToggleHold = () => {
    const nextHold = !isCallOnHold;
    setIsCallOnHold(nextHold);
    isHoldRef.current = nextHold;
    playCallStateBeep(!nextHold, outputAudioCtxRef.current);
    if (nextHold) {
      stopAiAudio();
    } else {
      if (inputAudioCtxRef.current?.state === "suspended") {
        inputAudioCtxRef.current.resume().catch(() => {});
      }
      if (outputAudioCtxRef.current?.state === "suspended") {
        outputAudioCtxRef.current.resume().catch(() => {});
      }
      if (statusRef.current === "speaking") {
        setStatus("listening");
      }
    }
  };

  const handleToggleCamera = () => {
    setIsVideoEnabled(!isVideoEnabled);
  };

  const handleFlipCamera = () => {
    setFacingMode((prev) => (prev === "user" ? "environment" : "user"));
  };

  const handleEndCall = () => {
    if (wasEverConnectedRef.current) {
      playCallEndSound();
    }
    // Detach media & close socket immediately, while briefly deferring AudioContext teardown
    // so mobile/Safari audio-session switching does not delay the pre-buffered end chime by 2-3s.
    const inCtx = inputAudioCtxRef.current;
    const outCtx = outputAudioCtxRef.current;
    inputAudioCtxRef.current = null;
    outputAudioCtxRef.current = null;
    if (outCtx) {
      try { outCtx.onstatechange = null; } catch {}
    }
    stopAll();
    onClose();
    if (inCtx || outCtx) {
      window.setTimeout(() => {
        try { inCtx?.close(); } catch {}
        try { outCtx?.close(); } catch {}
      }, 150);
    }
  };

  const getStatusText = () => {
    if (isCallOnHold) return "Call paused";
    if (isMicrophoneMuted) return "Mic muted";
    if (status === "initializing") return "Initializing...";
    if (status === "connecting") return "Connecting...";
    if (status === "reconnecting") return "Reconnecting...";
    if (status === "error") return errorMessage || "Connection Failed";
    if (isSearchingWeb) return "Searching the web...";
    if (isThinking) return "Thinking...";
    if (isSpeaking) return "Adi AI is speaking...";
    if (status === "user_speaking") return "Listening to you...";
    return "Listening...";
  };

  // Map live call state cleanly to Astra Live Intelligence Orb 2.0 visual state
  const orbState = useMemo(
    () =>
      resolveOrbState({
        status,
        isCallOnHold,
        isMicOn,
        isThinking,
        isSpeaking,
      }),
    [status, isCallOnHold, isMicOn, isThinking, isSpeaking]
  );

  const filteredLanguages = useMemo(() => {
    const list = [AUTO_LANGUAGE, ...ALL_LANGUAGES];
    if (!languageSearch.trim()) return list;
    const q = languageSearch.toLowerCase().trim();
    return list.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.native.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q)
    );
  }, [languageSearch]);

  const onVideoText = isVideoEnabled;
  const controlGlassClass = onVideoText
    ? "bg-black/45 hover:bg-black/60 text-white border-white/25 backdrop-blur-md"
    : isDarkMode
      ? "bg-slate-900/75 hover:bg-slate-800/90 text-slate-100 border-white/15 backdrop-blur-md"
      : "bg-white/85 hover:bg-white text-slate-800 border-slate-200/90 backdrop-blur-md shadow-[0_6px_22px_rgba(15,23,42,0.08)]";

  const labelTextClass = onVideoText
    ? "text-white/95 drop-shadow-sm"
    : isDarkMode
      ? "text-slate-300"
      : "text-slate-700";

  return (
    <motion.div
      data-live-call-active={isLiveCallActive ? "true" : "false"}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="relative z-10 flex-1 flex flex-col w-full h-full min-h-0 min-w-0 overflow-hidden select-none"
    >
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          FULL-AREA OPAQUE LIVE CAMERA BACKGROUND (When Video is enabled)
          Fully opaque video feed with zero darkening overlay over the stream.
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {isVideoEnabled && (
        <div className="absolute inset-0 z-[1] bg-black opacity-100 overflow-hidden">
          <video
            ref={(el) => {
              videoRef.current = el;
              if (el && videoStreamRef.current && el.srcObject !== videoStreamRef.current) {
                el.srcObject = videoStreamRef.current;
                el.play().then(() => captureVideoFrame()).catch(() => {});
              }
            }}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover opacity-100 bg-black ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
          />
        </div>
      )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          TOP SUB-CONTROLS BAR (Starts below existing z-30 App Header)
          Live Status Chip + Camera Status/Flip (on Video) + Live Settings Trigger
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="relative z-20 pt-16 px-4 flex flex-col items-center shrink-0">
        <div
          className={`w-full max-w-2xl flex flex-wrap items-center gap-2 py-1.5 ${
            isVideoEnabled && !showLiveConversations ? "justify-between" : "justify-end"
          }`}
        >
          {/* Live Status Chip only in non-chat Video mode (conversations mode displays status directly below the bottom logo.svg) */}
          {isVideoEnabled && !showLiveConversations && (
            <div
              className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border ${
                onVideoText
                  ? "bg-black/60 border-white/25 text-white backdrop-blur-md"
                  : isDarkMode
                    ? "bg-slate-900/70 border-white/10 text-slate-200 backdrop-blur-md"
                    : "bg-white/80 border-black/10 text-slate-700 backdrop-blur-md shadow-sm"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isCallOnHold
                    ? "bg-amber-400"
                    : isMicrophoneMuted
                      ? "bg-red-500"
                      : isSpeaking
                        ? "bg-pink-500 animate-pulse"
                        : isThinking
                          ? "bg-purple-500 animate-pulse"
                          : "bg-emerald-500 animate-pulse"
                }`}
              />
              <span>{getStatusText()}</span>
            </div>
          )}

          <div className="flex items-center gap-2 ml-auto">
            {/* Live Camera Indicator + Flip Camera Control */}
            {isVideoEnabled && (
              <>
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/20">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isVideoStreamingActive ? "bg-emerald-400 animate-pulse" : "bg-amber-400 animate-pulse"
                    }`}
                  />
                  <span className="text-[11px] font-semibold text-white tracking-wide whitespace-nowrap">
                    {isVideoStreamingActive ? "AI Seeing" : "Starting Camera"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 border border-white/25 backdrop-blur-md flex items-center justify-center text-white active:scale-95 transition-all cursor-pointer"
                  title="Flip camera"
                  aria-label="Flip camera"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </>
            )}

            {/* Call Settings Trigger */}
            <button
              type="button"
              onClick={() => {
                setActiveSettingsTab("menu");
                setShowSettingsMenu(true);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                onVideoText
                  ? "bg-black/60 hover:bg-black/80 border-white/25 text-white backdrop-blur-md"
                  : isDarkMode
                    ? "bg-slate-900/70 hover:bg-slate-800 border-white/10 text-slate-200 backdrop-blur-md"
                    : "bg-white/80 hover:bg-white border-black/10 text-slate-700 backdrop-blur-md shadow-sm"
              }`}
              title="Live Call settings"
              aria-label="Live Call settings"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">Voice &amp; Language</span>
            </button>
          </div>
        </div>

        {/* Camera Permission / Device Error Banner */}
        {cameraError && (
          <div className="mt-1.5 px-3.5 py-2 rounded-2xl bg-red-500/90 text-white text-xs font-medium flex items-center gap-2 shadow-lg max-w-md backdrop-blur-md">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="flex-1">{cameraError}</span>
            <button
              type="button"
              onClick={() => setCameraError(null)}
              className="p-0.5 rounded-full hover:bg-white/20 cursor-pointer"
              aria-label="Dismiss camera error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          MIDDLE STAGE:
          - Conversations Hidden (Default): Prominent centered logo.svg + swirls (hidden when Video is active)
          - Conversations Shown (Toggled via center logo.svg button): Smooth live chat feed
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <AnimatePresence mode="wait" initial={false}>
        {showLiveConversations ? (
          <motion.div
            key="live-chat-stage"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-hidden"
          >
            {/* Live Scrollable Chat Conversation Feed (Single bottom logo.svg below displays active status) */}
            <motion.div
              ref={chatStageContainerRef}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.03, ease: [0.22, 1, 0.36, 1] }}
              className={`flex-1 min-h-0 min-w-0 flex flex-col relative overflow-hidden ${
                onVideoText ? "mx-2 sm:mx-4 rounded-3xl bg-black/55 backdrop-blur-md border border-white/15" : ""
              }`}
            >
              {hasConversationMessages ? (
                children
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
                  <p
                    className={`text-sm font-medium ${
                      onVideoText ? "text-white/90" : isDarkMode ? "text-slate-300" : "text-slate-600"
                    }`}
                  >
                    Live conversation is active. Start speaking and messages will appear here.
                  </p>
                </div>
              )}
            </motion.div>
          </motion.div>
        ) : (
          <motion.div
            key="live-orb-stage"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 py-2 text-center min-h-0 overflow-y-auto overflow-x-hidden"
          >
            {!isVideoEnabled && (
              <div className="flex flex-col items-center justify-center w-full max-w-md px-2">
                {/* ASTRA LIVE ORB 3.0 — WebGL volumetric plasma energy sphere */}
                <AstraLiveOrb
                  state={orbState}
                  isDarkMode={Boolean(isDarkMode)}
                  micAnalyserRef={analyserRef}
                  aiAnalyserRef={aiAnalyserRef}
                  isMicOn={isMicOn}
                  isCallOnHold={isCallOnHold}
                  sharedAudioRef={liveAudioFrameRef}
                />

                {/* Live Brand & Real-Time Status */}
                <h2
                  className="mt-4 sm:mt-5 text-2xl sm:text-3xl font-extrabold tracking-tight bg-clip-text text-transparent"
                  style={{
                    backgroundImage:
                      "linear-gradient(90deg, #1768F5 0%, #6339E9 38%, #D72BBD 74%, #F5A52A 100%)",
                  }}
                >
                  Adi Live
                </h2>

                <p
                  className={`mt-1 text-sm sm:text-base font-medium tracking-wide ${
                    isDarkMode ? "text-slate-300" : "text-slate-600"
                  }`}
                >
                  {getStatusText()}
                </p>
              </div>
            )}

            {status === "error" && (
              <button
                type="button"
                onClick={() => startMedia()}
                className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-md transition-all cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reconnect Live Call
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          BOTTOM-MIDDLE CONTROLS WITH CENTERED /logo.svg MEDALLION
          Video | Hold | [logo.svg] | Mic | End Call
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="relative z-20 shrink-0 w-full px-3 sm:px-4 pt-2 pb-5 sm:pb-6 flex items-center justify-center">
        <div className="flex items-start justify-center gap-3 sm:gap-7">
          {/* 1. VIDEO (Camera Toggle) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleCamera}
              className={`w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                isVideoEnabled
                  ? "bg-pink-500 border-pink-400 text-white shadow-[0_6px_22px_rgba(236,72,153,0.45)]"
                  : controlGlassClass
              }`}
              title={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
              aria-label={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
              aria-pressed={isVideoEnabled}
            >
              {isVideoEnabled ? <VideoOff className="w-5 h-5 sm:w-6 sm:h-6" /> : <Video className="w-5 h-5 sm:w-6 sm:h-6" />}
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>Video</span>
          </div>

          {/* 2. HOLD (Pause / Resume without terminating session) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleHold}
              className={`w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                isCallOnHold
                  ? "bg-amber-500 border-amber-400 text-white shadow-[0_6px_22px_rgba(245,158,11,0.45)]"
                  : controlGlassClass
              }`}
              title={isCallOnHold ? "Resume call" : "Hold call"}
              aria-label={isCallOnHold ? "Resume call" : "Hold call"}
              aria-pressed={isCallOnHold}
            >
              {isCallOnHold ? <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" /> : <Pause className="w-5 h-5 sm:w-6 sm:h-6" />}
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>
              {isCallOnHold ? "Resume" : "Hold"}
            </span>
          </div>

          {/* CENTER MEDALLION BUTTON: animated AstraLiveStatusIndicator mini-orb — preserves live conversation feed toggle */}
          <div className="flex flex-col items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleLiveConversations}
              aria-pressed={showLiveConversations}
              aria-label={showLiveConversations ? "Hide conversations" : "Show conversations"}
              title={showLiveConversations ? "Hide conversations" : "Show conversations"}
              className={`relative w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center p-0.5 active:scale-95 transition-all duration-300 cursor-pointer ${
                isSpeaking || isThinking
                  ? "scale-105"
                  : isCallOnHold
                    ? "opacity-70"
                    : "scale-100"
              } ${
                showLiveConversations
                  ? "ring-2 ring-blue-500/75 shadow-[0_6px_24px_rgba(23,104,245,0.42)]"
                  : ""
              } ${
                onVideoText
                  ? "bg-black/60 hover:bg-black/75 border-white/30 backdrop-blur-md shadow-[0_6px_22px_rgba(23,104,245,0.34)]"
                  : isDarkMode
                    ? "bg-slate-900/90 hover:bg-slate-800 border-white/15 backdrop-blur-md shadow-[0_6px_22px_rgba(99,57,233,0.28)]"
                    : "bg-white/95 hover:bg-white border-slate-200/95 backdrop-blur-md shadow-[0_6px_22px_rgba(23,104,245,0.18)]"
              }`}
            >
              <AstraLiveStatusIndicator
                state={orbState}
                isDarkMode={Boolean(isDarkMode)}
                micAnalyserRef={analyserRef}
                aiAnalyserRef={aiAnalyserRef}
                isMicOn={isMicOn}
                isCallOnHold={isCallOnHold}
                sharedAudioRef={liveAudioFrameRef}
                sampleOwnAudio={showLiveConversations || isVideoEnabled}
                className="relative z-10 w-full h-full"
              />
            </button>
            <div className="flex flex-col items-center gap-0.5">
              <span className={`text-[11px] font-semibold tracking-tight whitespace-nowrap ${labelTextClass}`}>
                {getStatusText()}
              </span>
              {status === "error" && (showLiveConversations || isVideoEnabled) && (
                <button
                  type="button"
                  onClick={() => (isMicReadyRef.current ? connectLiveAPI(false) : startMedia())}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  Retry
                </button>
              )}
            </div>
          </div>

          {/* 3. MICROPHONE (Mute / Unmute independent of Hold) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleMic}
              className={`w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                isMicrophoneMuted
                  ? "bg-red-500 border-red-400 text-white shadow-[0_6px_22px_rgba(239,68,68,0.4)]"
                  : controlGlassClass
              }`}
              title={isMicrophoneMuted ? "Unmute microphone" : "Mute microphone"}
              aria-label={isMicrophoneMuted ? "Unmute microphone" : "Mute microphone"}
              aria-pressed={isMicrophoneMuted}
            >
              {isMicrophoneMuted ? <MicOff className="w-5 h-5 sm:w-6 sm:h-6" /> : <Mic className="w-5 h-5 sm:w-6 sm:h-6" />}
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>
              {isMicrophoneMuted ? "Muted" : "Mic"}
            </span>
          </div>

          {/* 4. END CALL (Coral-Red, exits Live Call and restores normal chat + InputArea) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleEndCall}
              className="w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-white active:scale-95 transition-all shadow-[0_8px_24px_rgba(239,68,68,0.45)] hover:shadow-[0_10px_28px_rgba(239,68,68,0.6)] cursor-pointer"
              style={{
                background: "linear-gradient(135deg, #ff3b5c 0%, #ef4444 60%, #dc2626 100%)",
              }}
              title="End Call"
              aria-label="End Call"
            >
              <PhoneOff className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>End Call</span>
          </div>
        </div>
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          LIVE CALL SETTINGS SHEET (Language, Thinking Levels, Voices, Memories)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <AnimatePresence>
        {showSettingsMenu && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-slate-900/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
            onClick={() => setShowSettingsMenu(false)}
          >
            <motion.div
              initial={{ y: 80, scale: 0.95 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: 80, scale: 0.95 }}
              transition={{ type: "spring", damping: 25, stiffness: 350 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl flex flex-col gap-4 max-h-[85vh] overflow-y-auto ${
                isDarkMode
                  ? "bg-slate-900 border-white/15 text-slate-100"
                  : "bg-white border-slate-200 text-slate-800"
              }`}
            >
              <div className="flex items-center justify-between border-b border-current/10 pb-3">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-blue-500" />
                  <h3 className="text-base font-bold">
                    {activeSettingsTab === "menu" && "Adi Live Settings"}
                    {activeSettingsTab === "language" && "Select Spoken Language"}
                    {activeSettingsTab === "thinking" && "Thinking Levels"}
                    {activeSettingsTab === "voices" && "Adi AI Voices"}
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  {activeSettingsTab !== "menu" && (
                    <button
                      type="button"
                      onClick={() => setActiveSettingsTab("menu")}
                      className="px-2.5 py-1 text-xs font-medium text-blue-500 bg-blue-500/10 rounded-lg cursor-pointer"
                    >
                      Back
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSettingsMenu(false)}
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                      isDarkMode ? "bg-white/10 hover:bg-white/20 text-slate-300" : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                    }`}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {activeSettingsTab === "menu" && (
                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => setActiveSettingsTab("language")}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-blue-500/15 flex items-center justify-center text-blue-500">
                        <Globe className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">1. Language</p>
                        <p className="text-xs opacity-70">
                          {selectedLanguage === "Auto Detect" ? "Auto Detect Language" : selectedLanguage}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-blue-500 bg-blue-500/10 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSettingsTab("thinking")}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-purple-500/15 flex items-center justify-center text-purple-500">
                        <Brain className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">2. Thinking Levels</p>
                        <p className="text-xs opacity-70">
                          {adiEngine !== "gemini"
                            ? thinkingLevel === "extended"
                              ? "Deep (Adi Astra 3.5 Live Deep)"
                              : liveModelMode === "live_34"
                                ? "Combined (Adi Astra 3.4 Live)"
                                : "Fast (Adi Astra 3.2 Live)"
                            : thinkingLevel === "extended"
                              ? "High (Gemini Live Deep)"
                              : liveModelMode === "live_34"
                                ? "Gemini 4 Live"
                                : "Fast (Gemini Live)"}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-purple-500 bg-purple-500/10 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSettingsTab("voices")}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-pink-500/15 flex items-center justify-center text-pink-500">
                        <Volume2 className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">3. Voices</p>
                        <p className="text-xs opacity-70">Voice: {selectedVoice}</p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-pink-500 bg-pink-500/10 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = !memoriesEnabled;
                      setMemoriesEnabled(next);
                      memoriesEnabledRef.current = next;
                      try {
                        localStorage.setItem("adi_reference_memories", String(next));
                      } catch {}
                      if (!isTerminatedRef.current && wsRef.current) {
                        connectLiveAPI(false);
                      }
                    }}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center text-emerald-500">
                        <Sparkles className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">4. Memories</p>
                        <p className="text-xs opacity-70">
                          {memoriesEnabled ? "Using & saving personal memories" : "Memories disabled in Live Call"}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-md ${
                        memoriesEnabled ? "bg-emerald-500/20 text-emerald-500" : "bg-slate-500/20 opacity-70"
                      }`}
                    >
                      {memoriesEnabled ? "On" : "Off"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = !callSoundsEnabled;
                      setCallSoundsEnabled(next);
                      setLiveCallSoundsEnabled(next);
                    }}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center text-amber-500">
                        <Volume2 className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">5. Call Sound Effects</p>
                        <p className="text-xs opacity-70">
                          {callSoundsEnabled ? "Start, end & button chimes on" : "Call chimes muted"}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-md ${
                        callSoundsEnabled ? "bg-amber-500/20 text-amber-500" : "bg-slate-500/20 opacity-70"
                      }`}
                    >
                      {callSoundsEnabled ? "On" : "Off"}
                    </span>
                  </button>

                  <div
                    className={`w-full p-3.5 rounded-2xl border flex flex-col gap-2.5 ${
                      isDarkMode ? "bg-white/5 border-white/10" : "bg-slate-50 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-sky-500/15 flex items-center justify-center text-sky-500">
                          <Volume2 className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold">6. AI Voice Volume</p>
                          <p className="text-xs opacity-70">
                            {voiceVolume <= 0
                              ? "AI voice muted"
                              : voiceVolume > 1.05
                                ? "Speaker boost enabled"
                                : voiceVolume <= 0.55
                                  ? "Very low volume"
                                  : voiceVolume < 0.9
                                    ? "Quiet volume"
                                    : "Normal full volume"}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-semibold px-2 py-1 rounded-md bg-sky-500/15 text-sky-500 tabular-nums">
                        {Math.round(voiceVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.0}
                      step={0.05}
                      value={voiceVolume}
                      onChange={(e) => handleVoiceVolumeChange(parseFloat(e.target.value))}
                      aria-label="AI Voice Volume"
                      className="w-full accent-sky-500 cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-[11px] opacity-60 px-0.5">
                      <span>0%</span>
                      <span>50% Low</span>
                      <button
                        type="button"
                        onClick={() => handleVoiceVolumeChange(1.0)}
                        className="hover:opacity-100 underline underline-offset-2 cursor-pointer"
                      >
                        100% Normal
                      </button>
                      <span>200%</span>
                    </div>
                  </div>
                </div>
              )}

              {activeSettingsTab === "language" && (
                <div className="flex flex-col gap-3">
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-3 top-2.5 opacity-50" />
                    <input
                      type="text"
                      value={languageSearch}
                      onChange={(e) => setLanguageSearch(e.target.value)}
                      placeholder="Search language..."
                      className={`w-full pl-9 pr-3 py-2 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                        isDarkMode ? "bg-white/10 text-white placeholder-slate-400" : "bg-slate-100 text-slate-800 placeholder-slate-400"
                      }`}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-[300px] overflow-y-auto pr-1">
                    {filteredLanguages.map((l) => (
                      <button
                        type="button"
                        key={l.id}
                        onClick={() => {
                          setSelectedLanguage(l.id);
                          onLanguageChange?.(l.id);
                          setActiveSettingsTab("menu");
                        }}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
                          selectedLanguage === l.id
                            ? "bg-blue-500/15 border-blue-500/50 text-blue-500"
                            : isDarkMode
                              ? "bg-white/5 hover:bg-white/10 border-white/10"
                              : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span>{l.emoji || "🌐"}</span>
                          <span>{l.name}</span>
                          <span className="opacity-60 text-[11px]">({l.native})</span>
                        </div>
                        {selectedLanguage === l.id && <Check className="w-4 h-4 text-blue-500" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeSettingsTab === "thinking" && (
                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setThinkingLevel("standard");
                      onLiveModelModeChange?.("live");
                      setActiveSettingsTab("menu");
                    }}
                      className={`w-full p-4 rounded-2xl border text-left flex items-start justify-between transition-all cursor-pointer ${
                      thinkingLevel === "standard" && liveModelMode !== "live_34"
                        ? "bg-blue-500/15 border-blue-500/50"
                        : isDarkMode
                          ? "bg-white/5 hover:bg-white/10 border-white/10"
                          : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold">Fast</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white">
                          {adiEngine !== "gemini" ? "Adi Astra 3.2 Live" : "Gemini Live"}
                        </span>
                      </div>
                      <p className="text-xs opacity-75 mt-1">
                        Ultra-low latency duplex voice &amp; live camera replies.
                      </p>
                    </div>
                    {thinkingLevel === "standard" && liveModelMode !== "live_34" && <Check className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setThinkingLevel("standard");
                      onLiveModelModeChange?.("live_34");
                      setActiveSettingsTab("menu");
                    }}
                    className={`w-full p-4 rounded-2xl border text-left flex items-start justify-between transition-all cursor-pointer ${
                      thinkingLevel === "standard" && liveModelMode === "live_34"
                        ? "bg-indigo-500/15 border-indigo-500/50"
                        : isDarkMode
                          ? "bg-white/5 hover:bg-white/10 border-white/10"
                          : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold">Next-Gen Live</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-600 text-white">
                          {adiEngine !== "gemini" ? "Adi Astra 3.4 Live" : "Gemini 4 Live"}
                        </span>
                      </div>
                      <p className="text-xs opacity-75 mt-1">
                        {adiEngine !== "gemini"
                          ? "Combined live LLM models with custom real-time engineering."
                          : "Gemini 4 Live with Live 1 & Live Duplex 1 fallback."}
                      </p>
                    </div>
                    {thinkingLevel === "standard" && liveModelMode === "live_34" && <Check className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setThinkingLevel("extended");
                      onLiveModelModeChange?.("live_deep");
                      setActiveSettingsTab("menu");
                    }}
                    className={`w-full p-4 rounded-2xl border text-left flex items-start justify-between transition-all cursor-pointer ${
                      thinkingLevel === "extended"
                        ? "bg-purple-500/15 border-purple-500/50"
                        : isDarkMode
                          ? "bg-white/5 hover:bg-white/10 border-white/10"
                          : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold">High (Extended Thinking)</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gradient-to-r from-purple-600 to-pink-600 text-white">
                          {adiEngine !== "gemini" ? "Adi Astra 3.5 Live Deep" : "Gemini Live Deep"}
                        </span>
                      </div>
                      <p className="text-xs opacity-75 mt-1">
                        Deeper multi-step reasoning for complex STEM &amp; analysis in live calls.
                      </p>
                    </div>
                    {thinkingLevel === "extended" && <Check className="w-5 h-5 text-purple-500 shrink-0 mt-0.5" />}
                  </button>
                </div>
              )}

              {activeSettingsTab === "voices" && (
                <div className="flex flex-col gap-2">
                  {SUPPORTED_VOICES.map((v) => (
                    <button
                      type="button"
                      key={v.id}
                      onClick={() => {
                        setSelectedVoice(v.id);
                        onVoiceChange?.(v.id);
                        setActiveSettingsTab("menu");
                      }}
                      className={`w-full p-3 rounded-2xl border flex items-center justify-between transition-all text-left cursor-pointer ${
                        selectedVoice === v.id
                          ? "bg-pink-500/15 border-pink-500/50"
                          : isDarkMode
                            ? "bg-white/5 hover:bg-white/10 border-white/10"
                            : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold">{v.name}</span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-pink-500/15 text-pink-500">
                            {v.personality}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-500/15 opacity-80">
                            {v.gender}
                          </span>
                        </div>
                        <p className="text-xs opacity-70 mt-0.5">{v.desc}</p>
                      </div>
                      {selectedVoice === v.id && <Check className="w-5 h-5 text-pink-500 shrink-0" />}
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export default React.memo(LiveCallComponent);
