import React, { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Plus,
  Send,
  ArrowUp,
  Square,
  Mic,
  Camera,
  Image as ImageIcon,
  FileText,
  X, Check,
  Plug,
  Crop,
  ChevronRight,
  ChevronDown,
  RotateCw,
  Music,
  AlertCircle,
  Sparkles,
  Brain,
  Globe,
  Wand2,
  Paperclip,
  ArrowDown,
  FileArchive,
  FileSpreadsheet,
  FileCode2,
  Play,
  Presentation,
  Loader2
} from "lucide-react";
import { AmaiAvatar } from "./AmaiAvatar";

import { getLanguageBcp47 } from "../config/languages";
import { apiFetch } from "../config/api";
import { uploadMediaFile } from "../services/mediaStorage";
import { MediaMetadata } from "../types";
import {
  validateFile,
  validateFileSignature,
  sanitizeAttachmentFileName,
  compressAndOptimizeImage,
  isHeicFile,
  isHeicFileNameOrMime,
  formatFileSize,
} from "../utils/fileValidation";
import {
  normalizeMimeType,
  resolveFormatFromFilename,
} from "../shared/fileFormatRegistry";
import {
  logAttachmentEvent,
  registerOriginalBlob,
  bindUrlToOriginalBlob,
  releaseOriginalBlob,
  computeFileSelectionSignature,
  convertImageBlobForAi,
  generateVideoThumbnailAndMeta,
  getAudioDurationSeconds,
} from "../services/attachmentPipeline";
import { AttachmentBottomSheet } from "./AttachmentBottomSheet";
import { CameraCaptureModal } from "./CameraCaptureModal";
import { CameraPhotoReviewModal } from "./CameraPhotoReviewModal";
import { puterProvider } from "../providers/puterProvider";

function resolveFileCategory(fileName: string, mimeType?: string): NonNullable<MediaMetadata["category"]> {
  const mime = normalizeMimeType(mimeType || "");
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  const cat = resolveFormatFromFilename(fileName || "attachment").category;
  if (cat === "code") return "code";
  if (cat === "archive") return "archive";
  if (cat === "image" || cat === "video" || cat === "audio") return cat;
  if (cat === "document" || cat === "spreadsheet" || cat === "presentation" || cat === "data" || cat === "subtitle") {
    return "document";
  }
  return "unknown";
}

export type AttachmentStatus =
  | 'queued'
  | 'validating'
  | 'preparing'
  | 'processing'
  | 'uploading'
  | 'ready'
  | 'local_only'
  | 'failed'
  | 'cancelled';

export interface PendingAttachment {
  id: string;
  originalFile: File;
  name: string;
  type: string;
  size: number;
  localPreviewUrl: string;
  status: AttachmentStatus;
  statusLabel?: string;
  progress: number;
  category?: NonNullable<MediaMetadata["category"]>;
  durationSeconds?: number;
  thumbnailDataUrl?: string;
  extractionStatus?: "pending" | "completed" | "partial" | "not_applicable" | "unsupported" | "failed";
  limitationNote?: string;
  selectionSignature?: string;
  parsedContent?: string;
  downloadURL?: string;
  mediaMetadata?: MediaMetadata;
  errorMessage?: string;
  origWidth?: number;
  origHeight?: number;
  aspectRatio?: string;
  previewFailed?: boolean;
  convertedFromHeic?: boolean;
}

function formatDurationBadge(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function getAttachmentTileVisual(fileName: string, mimeType: string) {
  const lower = (fileName || "").toLowerCase();
  const mime = (mimeType || "").toLowerCase();
  const ext = lower.includes(".") ? lower.split(".").pop() || "" : "";
  if (ext === "pdf" || mime === "application/pdf") {
    return { Icon: FileText, colorClass: "text-rose-500", bgLight: "bg-[#f3f3f3]", bgDark: "bg-[#2a2d3a]", label: "PDF" };
  }
  if (["zip", "7z", "tar", "gz", "tgz", "rar"].includes(ext) || mime.includes("zip") || mime.includes("tar") || mime.includes("gzip") || mime.includes("7z")) {
    return { Icon: FileArchive, colorClass: "text-amber-500", bgLight: "bg-[#f3f3f3]", bgDark: "bg-[#2a2d3a]", label: ext.toUpperCase() || "ZIP" };
  }
  if (["xlsx", "xls", "csv", "tsv", "ods"].includes(ext) || mime.includes("spreadsheet") || mime.includes("excel") || mime === "text/csv") {
    return { Icon: FileSpreadsheet, colorClass: "text-emerald-600", bgLight: "bg-[#f3f3f3]", bgDark: "bg-[#2a2d3a]", label: ext.toUpperCase() || "XLS" };
  }
  if (["pptx", "ppt", "odp"].includes(ext) || mime.includes("presentation") || mime.includes("powerpoint")) {
    return { Icon: Presentation, colorClass: "text-orange-500", bgLight: "bg-[#f3f3f3]", bgDark: "bg-[#2a2d3a]", label: ext.toUpperCase() || "PPT" };
  }
  if (["doc", "docx", "odt", "rtf", "epub"].includes(ext) || mime.includes("wordprocessing") || mime === "application/msword") {
    return { Icon: FileText, colorClass: "text-blue-600", bgLight: "bg-[#f3f3f3]", bgDark: "bg-[#2a2d3a]", label: ext.toUpperCase() || "DOC" };
  }
  if (["js", "jsx", "ts", "tsx", "mjs", "py", "java", "c", "cpp", "h", "cs", "go", "rs", "rb", "php", "sql", "html", "htm", "css", "scss", "json", "xml", "yaml", "yml", "toml", "sh", "bash", "zsh", "kt", "swift"].includes(ext)) {
    return { Icon: FileCode2, colorClass: "text-indigo-500", bgLight: "bg-[#f3f3f3]", bgDark: "bg-[#2a2d3a]", label: ext.toUpperCase() || "CODE" };
  }
  return { Icon: FileText, colorClass: "text-slate-500", bgLight: "bg-[#f3f3f3]", bgDark: "bg-[#2a2d3a]", label: ext ? ext.slice(0, 4).toUpperCase() : "FILE" };
}

const ASPECT_RATIO_OPTIONS = [
  { id: "Auto", label: "Auto", desc: "Determined from prompt or uploaded image" },
  { id: "1:1", label: "1:1 Square", desc: "Profile, avatars, icons" },
  { id: "4:3", label: "4:3 Standard", desc: "Classic landscape" },
  { id: "3:4", label: "3:4 Portrait", desc: "Classic portrait" },
  { id: "3:2", label: "3:2 Photo", desc: "DSLR photo" },
  { id: "2:3", label: "2:3 Vertical", desc: "Tall portrait" },
  { id: "16:9", label: "16:9 Landscape", desc: "YouTube, cinematic, wallpaper" },
  { id: "9:16", label: "9:16 Portrait", desc: "Stories, Reels, Shorts, phone" },
  { id: "21:9", label: "21:9 Ultra-wide", desc: "Cinematic wide screen" },
  { id: "4:5", label: "4:5 Instagram", desc: "Feed portrait" }
];
/**
 * Robustly merges and deduplicates speech recognition event results.
 * Handles cumulative hypotheses (common in mobile/Android Chrome),
 * segmented hypotheses (desktop Chrome), and word boundary overlaps.
 */
function cleanSpokenTranscript(results: any): string {
  if (!results || results.length === 0) return "";
  const segments: string[] = [];

  for (let i = 0; i < results.length; i++) {
    const raw = results[i]?.[0]?.transcript?.trim();
    if (!raw) continue;

    if (segments.length === 0) {
      segments.push(raw);
      continue;
    }

    const lastIdx = segments.length - 1;
    const last = segments[lastIdx];
    const lastLower = last.toLowerCase();
    const rawLower = raw.toLowerCase();

    // 1. Exact duplicate
    if (lastLower === rawLower) {
      segments[lastIdx] = raw;
      continue;
    }

    // 2. Current transcript contains / expands previous segment
    // (e.g. "what is homework" expands "what is")
    if (rawLower.startsWith(lastLower)) {
      segments[lastIdx] = raw;
      continue;
    }

    // 3. Previous segment already contains the current transcript
    if (lastLower.startsWith(rawLower)) {
      continue;
    }

    // 4. Overlapping word boundary check
    // (e.g. last is "what is homework", raw is "homework helper")
    const lastWords = last.split(/\s+/);
    const rawWords = raw.split(/\s+/);
    let overlapFound = false;

    const maxOverlap = Math.min(lastWords.length, rawWords.length);
    for (let len = maxOverlap; len >= 1; len--) {
      const lastTail = lastWords.slice(-len).join(" ").toLowerCase();
      const rawHead = rawWords.slice(0, len).join(" ").toLowerCase();
      if (lastTail === rawHead) {
        const merged = lastWords.concat(rawWords.slice(len)).join(" ");
        segments[lastIdx] = merged;
        overlapFound = true;
        break;
      }
    }

    if (!overlapFound) {
      segments.push(raw);
    }
  }

  return segments.join(" ").replace(/\s+/g, " ").trim();
}

interface InputAreaProps {
  onSend: (text: string, images?: string[], mediaItems?: MediaMetadata[], mode?: string) => void;
  onStop?: () => void;
  isLoading: boolean;
  onLiveModeClick: () => void;
  showScrollBottom?: boolean;
  onScrollToBottom?: () => void;
  accentColor?: string;
  language?: string;
  onOpenPlugins?: () => void;
  isDarkMode?: boolean;
  onOpenQuiz?: () => void;
  thinkingLevel?: "auto" | "deep";
  onThinkingLevelChange?: (level: "auto" | "deep") => void;
}

function InputAreaComponent({
  onSend,
  onStop,
  isLoading,
  onLiveModeClick,
  showScrollBottom,
  onScrollToBottom,
  accentColor = "theme-blue",
  language = "Auto Detect",
  onOpenPlugins,
  isDarkMode = true,
  onOpenQuiz,
  thinkingLevel,
  onThinkingLevelChange,
}: InputAreaProps) {
  const [input, setInput] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [uploadErrorMessage, setUploadErrorMessage] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isBottomSheetOpen, setIsBottomSheetOpen] = useState(false);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
  const [cameraCapturedFile, setCameraCapturedFile] = useState<File | null>(null);
  const [isPhotoReviewOpen, setIsPhotoReviewOpen] = useState<boolean>(false);
  const [creationMode, setCreationMode] = useState<"image" | "video" | "music" | "canvas" | "deep-research" | "agent" | null>(null);
  const [selectedRatio, setSelectedRatio] = useState<string>("Auto");
  const [isWebSearchActive, setIsWebSearchActive] = useState<boolean>(false);
  const [isDeepThinkActive, setIsDeepThinkActive] = useState<boolean>(thinkingLevel === "deep");
  const effectiveDeepThink = thinkingLevel !== undefined ? thinkingLevel === "deep" : isDeepThinkActive;
  const [isEnhancing, setIsEnhancing] = useState<boolean>(false);
  const [enhanceNotice, setEnhanceNotice] = useState<string | null>(null);
  const [isRatioMenuOpen, setIsRatioMenuOpen] = useState<boolean>(false);
  const [puterUser, setPuterUser] = useState<any>(null);

  useEffect(() => {
    puterProvider.getUser().then(u => setPuterUser(u)).catch(() => {});
    const onAuthChange = (e: any) => {
      if (e.detail?.user !== undefined) {
        setPuterUser(e.detail.user);
      } else {
        puterProvider.getUser().then(u => setPuterUser(u)).catch(() => {});
      }
    };
    window.addEventListener("puter-auth-changed", onAuthChange);
    return () => window.removeEventListener("puter-auth-changed", onAuthChange);
  }, []);

  const accentStyle = React.useMemo(() => {
    const norm = (accentColor || "").toLowerCase().replace("theme-", "");
    switch (norm) {
      case "purple":
        return { bg: "bg-purple-600 hover:bg-purple-700 shadow-purple-500/30", style: { backgroundColor: "#a855f7" } };
      case "green":
        return { bg: "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/30", style: { backgroundColor: "#10b981" } };
      case "orange":
        return { bg: "bg-orange-600 hover:bg-orange-700 shadow-orange-500/30", style: { backgroundColor: "#f97316" } };
      case "rose":
        return { bg: "bg-rose-600 hover:bg-rose-700 shadow-rose-500/30", style: { backgroundColor: "#f43f5e" } };
      case "cyan":
        return { bg: "bg-cyan-600 hover:bg-cyan-700 shadow-cyan-500/30", style: { backgroundColor: "#06b6d4" } };
      case "yellow":
        return { bg: "bg-amber-500 hover:bg-amber-600 shadow-amber-500/30", style: { backgroundColor: "#eab308" } };
      case "rgb":
        return { bg: "shadow-pink-500/30", style: { backgroundImage: "linear-gradient(135deg, #1e3a8a, #ec4899, #eab308)" } };
      case "blue":
      default:
        return { bg: "bg-blue-600 hover:bg-blue-700 shadow-blue-500/30", style: { backgroundColor: "#3b82f6" } };
    }
  }, [accentColor]);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const sttChunksRef = useRef<Blob[]>([]);
  const sttStreamRef = useRef<MediaStream | null>(null);
  const isListeningRef = useRef<boolean>(false);
  const inputRef = useRef<string>(input);
  const prefixTextRef = useRef<string>("");
  const userStoppedRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photosInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draftTimeoutRef = useRef<any>(null);
  const resizeRafRef = useRef<number | null>(null);
  const lastEnterPressRef = useRef<number>(0);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const selectedSignaturesRef = useRef<Set<string>>(new Set());
  const pendingAttachmentsRef = useRef<PendingAttachment[]>([]);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    pendingAttachmentsRef.current = pendingAttachments;
  }, [pendingAttachments]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const [, controller] of abortControllersRef.current.entries()) {
        try { controller.abort(); } catch {}
      }
      abortControllersRef.current.clear();
      for (const att of pendingAttachmentsRef.current) {
        if (att.localPreviewUrl && att.localPreviewUrl.startsWith("blob:")) {
          try { URL.revokeObjectURL(att.localPreviewUrl); } catch {}
        }
      }
    };
  }, []);

  const scheduleTextareaResize = useCallback((maxHeight = 220) => {
    if (resizeRafRef.current !== null) return;
    resizeRafRef.current = requestAnimationFrame(() => {
      resizeRafRef.current = null;
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
    });
  }, []);

  // ChatGPT-style inactivity auto-hide for the scroll-to-bottom button when scrolled up
  const [isScrollBottomVisible, setIsScrollBottomVisible] = useState(false);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHoveringScrollBtnRef = useRef(false);

  const clearScrollButtonTimer = useCallback(() => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  }, []);

  const triggerScrollButtonVisibility = useCallback(() => {
    setIsScrollBottomVisible(true);
    clearScrollButtonTimer();
    scrollTimerRef.current = setTimeout(() => {
      if (!isHoveringScrollBtnRef.current) {
        setIsScrollBottomVisible(false);
      }
    }, 2500);
  }, [clearScrollButtonTimer]);

  useEffect(() => {
    if (showScrollBottom) {
      triggerScrollButtonVisibility();
    } else {
      isHoveringScrollBtnRef.current = false;
      setIsScrollBottomVisible(false);
      clearScrollButtonTimer();
    }
  }, [showScrollBottom, triggerScrollButtonVisibility, clearScrollButtonTimer]);

  useEffect(() => {
    if (!showScrollBottom) return;

    let lastMoveReset = 0;
    const handleUserActivity = (e: Event) => {
      if (e.type === "mousemove" || e.type === "touchmove") {
        const now = Date.now();
        if (now - lastMoveReset < 250) return;
        lastMoveReset = now;
      }
      triggerScrollButtonVisibility();
    };

    const events: Array<keyof WindowEventMap> = [
      "touchstart",
      "touchmove",
      "pointerdown",
      "wheel",
      "mousemove",
      "keydown",
    ];
    for (const evt of events) {
      window.addEventListener(evt, handleUserActivity, { passive: true });
    }
    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, handleUserActivity);
      }
    };
  }, [showScrollBottom, triggerScrollButtonVisibility]);

  useEffect(() => {
    const onScrollEvent = (e: any) => {
      if (e.detail?.isScrolledUp) {
        triggerScrollButtonVisibility();
      } else if (e.detail?.isScrolledUp === false) {
        isHoveringScrollBtnRef.current = false;
        setIsScrollBottomVisible(false);
        clearScrollButtonTimer();
      }
    };
    window.addEventListener('adi-chat-scrolled', onScrollEvent);
    return () => {
      window.removeEventListener('adi-chat-scrolled', onScrollEvent);
      clearScrollButtonTimer();
    };
  }, [triggerScrollButtonVisibility, clearScrollButtonTimer]);

  useEffect(() => {
    inputRef.current = input;
  }, [input]);

  useEffect(() => {
    const handleEditImage = (event: any) => {
      const url = event.detail?.url;
      if (!url) return;
      setPendingAttachments(prev => {
        if (prev.some(a => a.localPreviewUrl === url)) return prev;
        return [...prev, {
          id: crypto.randomUUID(),
          originalFile: new File([], 'edited-image.jpg', { type: 'image/jpeg' }),
          name: 'edited-image.jpg',
          type: 'image/jpeg',
          size: 0,
          localPreviewUrl: url,
          status: 'ready',
          progress: 100,
          parsedContent: url
        }];
      });
    };
    window.addEventListener("edit-image", handleEditImage);

    return () => {
      window.removeEventListener("edit-image", handleEditImage);
      if (draftTimeoutRef.current) clearTimeout(draftTimeoutRef.current);
      if (resizeRafRef.current !== null) cancelAnimationFrame(resizeRafRef.current);
    };
  }, []);

  useEffect(() => {
    const draft = localStorage.getItem("adi_input_draft");
    if (draft) {
      setInput(draft);
      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.style.height = "auto";
          textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
        }
      }, 0);
    }
  }, []);

  const stopListening = useCallback(() => {
    userStoppedRef.current = true;
    isListeningRef.current = false;
    setIsListening(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (e) {
        console.warn("[InputArea SpeechRecognition] stop error:", e);
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
  }, []);

  const startServerSttRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setUploadErrorMessage("Voice input is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      sttStreamRef.current = stream;
      sttChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "audio/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      prefixTextRef.current = inputRef.current.trim();
      userStoppedRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          sttChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const chunks = sttChunksRef.current;
        sttChunksRef.current = [];
        mediaRecorderRef.current = null;
        if (sttStreamRef.current) {
          sttStreamRef.current.getTracks().forEach((t) => {
            try { t.stop(); } catch {}
          });
          sttStreamRef.current = null;
        }
        setIsListening(false);
        isListeningRef.current = false;

        if (chunks.length === 0) return;
        const audioBlob = new Blob(chunks, { type: mimeType });
        try {
          const base64Audio = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("Audio read failed"));
            reader.readAsDataURL(audioBlob);
          });
          const langCode =
            language && language !== "Auto Detect" && language !== "Auto detect option"
              ? getLanguageBcp47(language)
              : "auto";
          const resp = await apiFetch("/api/stt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              audioBase64: base64Audio,
              mimeType: audioBlob.type || mimeType,
              language: language || "Auto Detect",
              languageCode: langCode,
            }),
          });
          if (!resp.ok) {
            const errJson = await resp.json().catch(() => ({}));
            throw new Error(errJson?.error || "Transcription failed");
          }
          const result = await resp.json();
          const spoken = String(result?.text || "").trim();
          if (spoken) {
            const base = prefixTextRef.current;
            const fullText = base ? `${base} ${spoken}` : spoken;
            setInput(fullText);
            localStorage.setItem("adi_input_draft", fullText);
            scheduleTextareaResize(200);
          }
        } catch (sttErr: any) {
          console.warn("[InputArea /api/stt] error:", sttErr?.message || sttErr);
          setUploadErrorMessage(sttErr?.message || "Speech transcription failed. Please try again.");
        }
      };

      recorder.start(250);
      setIsListening(true);
      isListeningRef.current = true;
      window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    } catch (err: any) {
      setIsListening(false);
      isListeningRef.current = false;
      setUploadErrorMessage("Microphone access was denied or unavailable.");
    }
  }, [language, scheduleTextareaResize]);

  const startListening = useCallback(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      void startServerSttRecording();
      return;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {}
      recognitionRef.current = null;
    }

    userStoppedRef.current = false;
    prefixTextRef.current = inputRef.current.trim();

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      const targetBcp =
        language &&
        language !== "Auto Detect" &&
        language !== "Auto detect option"
          ? getLanguageBcp47(language)
          : (navigator.language || "en-US");
      recognition.lang = targetBcp;

      recognition.onstart = () => {
        setIsListening(true);
        isListeningRef.current = true;
      };

      recognition.onresult = (event: any) => {
        const spoken = cleanSpokenTranscript(event.results);
        const base = prefixTextRef.current;
        const fullText = base
          ? (spoken ? `${base} ${spoken}` : base)
          : spoken;

        setInput(fullText);
        localStorage.setItem("adi_input_draft", fullText);
        scheduleTextareaResize(200);
      };

      recognition.onerror = (event: any) => {
        console.warn("[InputArea SpeechRecognition error]:", event.error);
        if (event.error === "no-speech") {
          return;
        }
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setUploadErrorMessage("Microphone access was denied. Please allow microphone permissions in your browser.");
          stopListening();
          return;
        }
        if (event.error === "language-not-supported" || event.error === "network") {
          stopListening();
          void startServerSttRecording();
          return;
        }
        stopListening();
      };

      recognition.onend = () => {
        setIsListening(false);
        isListeningRef.current = false;
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      isListeningRef.current = true;
      window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    } catch (err: any) {
      console.warn("Failed to start SpeechRecognition:", err);
      setIsListening(false);
      isListeningRef.current = false;
      void startServerSttRecording();
    }
  }, [language, startServerSttRecording, stopListening, scheduleTextareaResize]);

  const toggleListening = useCallback(() => {
    if (isListeningRef.current || isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    return () => {
      userStoppedRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
        recognitionRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (sttStreamRef.current) {
        sttStreamRef.current.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
        sttStreamRef.current = null;
      }
    };
  }, []);

  const handleSubmit = useCallback((e?: React.FormEvent) => {
    e?.preventDefault();
    const hasInFlight = pendingAttachments.some(
      (a) =>
        a.status === 'queued' ||
        a.status === 'validating' ||
        a.status === 'preparing' ||
        a.status === 'processing' ||
        a.status === 'uploading'
    );
    if (hasInFlight || isLoading) {
      if (hasInFlight) {
        setUploadErrorMessage("Please wait until your attachments finish preparing before sending.");
      }
      return;
    }

    const readyAttachments = pendingAttachments.filter((a) => a.status === 'ready' || a.status === 'local_only');
    const failedAttachments = pendingAttachments.filter((a) => a.status === 'failed');

    if (failedAttachments.length > 0 && readyAttachments.length === 0 && !input.trim()) {
      setUploadErrorMessage("Fix or remove failed attachments before sending.");
      return;
    }
    if (failedAttachments.length > 0) {
      setUploadErrorMessage(
        `${failedAttachments.length} failed attachment${failedAttachments.length > 1 ? "s were" : " was"} not included. Retry or remove failed items.`
      );
    }

    if (input.trim() || readyAttachments.length > 0) {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("adi_ui_selected_aspect_ratio", selectedRatio);
      }

      const sentIds: string[] = [];
      const downloadUrls: string[] = [];
      const mediaItems: MediaMetadata[] = [];

      for (const a of readyAttachments) {
        sentIds.push(a.id);
        const preferredUrl = a.mediaMetadata?.downloadURL || a.downloadURL || "";
        const fallbackLocalRef = a.localPreviewUrl && !a.localPreviewUrl.startsWith("blob:")
          ? a.localPreviewUrl
          : `local-att:${a.id}`;
        const deliveryRef = preferredUrl && !preferredUrl.startsWith("blob:")
          ? preferredUrl
          : fallbackLocalRef;

        if (deliveryRef) {
          bindUrlToOriginalBlob(a.id, deliveryRef);
        }
        downloadUrls.push(deliveryRef);

        const normMime = normalizeMimeType(a.mediaMetadata?.mimeType || a.type || "application/octet-stream");
        const fallbackType: "image" | "video" | "audio" | "file" =
          normMime.startsWith("image/") || a.convertedFromHeic
            ? "image"
            : normMime.startsWith("video/")
            ? "video"
            : normMime.startsWith("audio/")
            ? "audio"
            : "file";
        const isLocalOnly = a.status === 'local_only' || a.mediaMetadata?.uploadStatus === 'local_only' || !preferredUrl || preferredUrl.startsWith("blob:");

        if (a.mediaMetadata) {
          mediaItems.push({
            ...a.mediaMetadata,
            fileId: a.mediaMetadata.fileId || a.mediaMetadata.mediaId,
            fileName: a.mediaMetadata.fileName || a.name,
            mimeType: a.mediaMetadata.mimeType || normMime,
            downloadURL: deliveryRef,
            category: a.mediaMetadata.category || a.category || resolveFileCategory(a.name, normMime),
            thumbnailURL: a.mediaMetadata.thumbnailURL || a.thumbnailDataUrl,
            durationSeconds: a.mediaMetadata.durationSeconds ?? a.durationSeconds,
            uploadStatus: a.mediaMetadata.uploadStatus || (isLocalOnly ? "local_only" : "ready"),
            processingStatus: a.mediaMetadata.processingStatus || (isLocalOnly ? "local_only" : "ready"),
            extractionStatus: a.extractionStatus || a.mediaMetadata.extractionStatus || "not_applicable",
            storageProvider: a.mediaMetadata.storageProvider || (isLocalOnly ? "memory" : "server_vault"),
            contentHash: a.mediaMetadata.contentHash,
          });
        } else {
          mediaItems.push({
            mediaId: `local_${a.id}`,
            fileId: `local_${a.id}`,
            type: fallbackType,
            mimeType: normMime,
            storagePath: isLocalOnly ? "memory-only" : "inline-data",
            downloadURL: deliveryRef,
            fileName: a.name,
            size: a.size,
            width: a.origWidth,
            height: a.origHeight,
            category: a.category || resolveFileCategory(a.name, normMime),
            thumbnailURL: a.thumbnailDataUrl,
            durationSeconds: a.durationSeconds,
            uploadStatus: isLocalOnly ? "local_only" : "ready",
            processingStatus: isLocalOnly ? "local_only" : "ready",
            extractionStatus: a.extractionStatus || "not_applicable",
            storageProvider: isLocalOnly ? "memory" : "indexeddb",
            createdAt: Date.now(),
          });
        }
      }

      const cleanPrompt = input.trim();
      const activeMode = creationMode;

      let finalPrompt = cleanPrompt;
      if (isWebSearchActive) {
        finalPrompt = `[Web Search Active: Search the live web for verified, up-to-date real-time data]: ${finalPrompt}`;
      }
      if (effectiveDeepThink) {
        finalPrompt = `[Deep Think Active: Analyze step-by-step with deep reasoning, examine edge cases and trade-offs]: ${finalPrompt}`;
      }

      onSend(
        finalPrompt,
        downloadUrls.length > 0 ? downloadUrls : undefined,
        mediaItems.length > 0 ? mediaItems : undefined,
        activeMode || undefined
      );

      // Delay releasing ephemeral blobs so downstream Gemini/Puter/AMAI resolution reads them reliably
      if (sentIds.length > 0) {
        window.setTimeout(() => {
          sentIds.forEach((id) => releaseOriginalBlob(id));
        }, 120_000);
      }

      // Cancel any leftover controllers and clear selection signatures
      for (const [, ctrl] of abortControllersRef.current.entries()) {
        try { ctrl.abort(); } catch {}
      }
      abortControllersRef.current.clear();
      selectedSignaturesRef.current.clear();

      setInput("");
      setCreationMode(null);
      localStorage.removeItem("adi_input_draft");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
      setPendingAttachments([]);
      if (isListeningRef.current || isListening) {
        stopListening();
      }
    }
  }, [input, pendingAttachments, isLoading, selectedRatio, creationMode, isWebSearchActive, effectiveDeepThink, onSend, isListening, stopListening]);

  const handleEnhancePrompt = useCallback(() => {
    const raw = input.trim();
    if (!raw) {
      setUploadErrorMessage("Please write a draft prompt first to enhance it with Adi AI.");
      setTimeout(() => setUploadErrorMessage(null), 3000);
      return;
    }

    setIsEnhancing(true);
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 360, duration: 1 } }));

    const isImageIntent = creationMode === "image" || /\b(?:draw|image|photo|picture|illustration|wallpaper|portrait|render|logo|icon|art)\b/i.test(raw);
    const isCodeIntent = creationMode === "canvas" || /\b(?:code|app|website|game|html|react|function|component|bug|fix|build|create)\b/i.test(raw);

    let enhanced = "";

    if (isImageIntent) {
      const cleanSubject = raw.replace(/^(?:draw|generate|create|make)\s+(?:an?\s+)?(?:image\s+(?:of|for)\s+)?/i, "").trim();
      enhanced = `A high-end cinematic, photorealistic visual masterpiece of ${cleanSubject}. Detailed composition with clear visual hierarchy: foreground showcasing ${cleanSubject} with intricate textural depth, natural human anatomy, symmetrical features, and authentic material shaders. Atmospheric midground with soft volumetric lighting and natural ambient occlusion. Cinematic color grading, 85mm lens perspective, f/1.8 shallow depth of field, realistic specular highlights, pristine global illumination, and 8K fine environmental fidelity. Zero distortions, correct limb proportions, no blurred artifacts, clean silhouettes.`;
    } else if (isCodeIntent) {
      enhanced = `TITLE: Build ${raw.slice(0, 40)}

OBJECTIVE:
Create a feature-complete, modern, responsive application for "${raw}".

PRESERVATION RULES:
- Ensure complete standalone execution without mock placeholders.
- Preserve clean component modularity and standard browser APIs.

REQUIRED BEHAVIOR:
1. Provide responsive, accessible UI with modern typography, smooth transitions, and tactile user controls.
2. Implement robust reactive state management, comprehensive user interactions, and complete functionality end-to-end.
3. Include real-time visual feedback, error handling, edge-case safety, and clean aesthetic polish.

TECHNICAL REQUIREMENTS:
- Modern framework standard (clean TypeScript/JavaScript with Tailwind CSS).
- Interactive event listeners, zero broken links, responsive layout spanning mobile to desktop.`;
    } else {
      enhanced = `Provide a comprehensive, authoritative, and deeply reasoned analysis of: "${raw}". 

Please structure the response with:
1. Clear Executive Summary
2. Core Analysis & First-Principles Breakdown
3. Real-world Examples, Technical Nuances & Practical Implications
4. Key Trade-offs, Edge Cases & Potential Pitfalls
5. Actionable Recommendations & Step-by-Step Next Actions

Ensure high technical accuracy, natural readability, and clear formatting.`;
    }

    setTimeout(() => {
      setInput(enhanced);
      localStorage.setItem("adi_input_draft", enhanced);
      setIsEnhancing(false);
      setEnhanceNotice("Prompt enhanced with Adi AI Engine!");
      setTimeout(() => setEnhanceNotice(null), 3500);

      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 220)}px`;
      }
    }, 400);
  }, [input, creationMode]);

  // Global PC shortcut: Ctrl + E (or Cmd + E on Mac) enhances draft prompt with Adi AI Prompt Engine
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'e' || e.key === 'E')) {
        e.preventDefault();
        handleEnhancePrompt();
        textareaRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [handleEnhancePrompt]);

  const updateAttachment = useCallback((id: string, updates: Partial<PendingAttachment>) => {
    if (!mountedRef.current) return;
    setPendingAttachments((prev) => prev.map((a) => (a.id === id ? { ...a, ...updates } : a)));
  }, []);

  const uploadAndProcessFile = useCallback(async (id: string, file: File) => {
    // Replace any previous controller for retries
    const prevCtrl = abortControllersRef.current.get(id);
    if (prevCtrl) {
      try { prevCtrl.abort(); } catch {}
    }
    const controller = new AbortController();
    abortControllersRef.current.set(id, controller);
    const { signal } = controller;

    const safeName = sanitizeAttachmentFileName(file.name || "attachment");
    const isAborted = () => signal.aborted || !mountedRef.current;

    updateAttachment(id, {
      status: 'validating',
      statusLabel: 'Validating...',
      progress: 8,
      name: safeName,
      errorMessage: undefined,
      previewFailed: false,
    });

    logAttachmentEvent({
      attachmentId: id,
      fileName: safeName,
      mimeType: normalizeMimeType(file.type || "application/octet-stream"),
      originalSize: file.size,
      uploadStage: "validating",
    });

    // 1. Strict MIME, extension, security, and size validation
    const validation = validateFile(file, { context: 'chat' });
    if (!validation.valid) {
      abortControllersRef.current.delete(id);
      updateAttachment(id, {
        status: 'failed',
        statusLabel: 'Blocked',
        errorMessage: validation.error || 'Unsupported or invalid file format.',
        progress: 0,
        previewFailed: true,
      });
      setUploadErrorMessage(validation.error || 'Invalid file format');
      logAttachmentEvent(
        {
          attachmentId: id,
          fileName: safeName,
          mimeType: validation.normalizedMime,
          originalSize: file.size,
          uploadStage: "failed",
          failureReason: validation.error || "validation_failed",
        },
        "warn"
      );
      return;
    }

    // 2. Magic-byte anti-spoofing check (blocks disguised executables & refines MIME)
    const sigCheck = await validateFileSignature(file, safeName);
    if (isAborted()) return;
    if (!sigCheck.valid) {
      abortControllersRef.current.delete(id);
      updateAttachment(id, {
        status: 'failed',
        statusLabel: 'Blocked',
        errorMessage: sigCheck.error || 'File contents do not match a safe supported format.',
        progress: 0,
        previewFailed: true,
      });
      setUploadErrorMessage(sigCheck.error || 'File failed safety inspection.');
      logAttachmentEvent(
        {
          attachmentId: id,
          fileName: safeName,
          mimeType: sigCheck.detectedMime || validation.normalizedMime,
          originalSize: file.size,
          uploadStage: "failed",
          failureReason: sigCheck.error || "signature_blocked",
        },
        "warn"
      );
      return;
    }

    setUploadErrorMessage(null);

    let origWidth: number | undefined;
    let origHeight: number | undefined;
    let durationSeconds: number | undefined;
    let thumbnailDataUrl: string | undefined;
    let convertedFromHeic = false;

    try {
      let effectiveMime = normalizeMimeType(sigCheck.detectedMime || validation.normalizedMime || file.type || "application/octet-stream");
      const category = resolveFileCategory(safeName, effectiveMime);
      const isImage = effectiveMime.startsWith("image/");
      const isVideo = effectiveMime.startsWith("video/");
      const isAudio = effectiveMime.startsWith("audio/");

      // Register original bytes immediately so delivery never loses the user's file
      registerOriginalBlob(id, file, { fileName: safeName, mimeType: effectiveMime });

      updateAttachment(id, {
        status: 'processing',
        statusLabel: isImage && isHeicFileNameOrMime(safeName, effectiveMime) ? 'Converting...' : 'Preparing...',
        progress: 18,
        type: effectiveMime,
        category,
        limitationNote: validation.limitationNote,
      });

      let activeFileOrBlob: File | Blob = file;
      let localRefUrl = "";

      const fileIsHeic = isHeicFileNameOrMime(safeName, effectiveMime) || (await isHeicFile(file));
      if (isAborted()) return;

      // 3. Format-specific client preparation
      if ((isImage || fileIsHeic) && effectiveMime !== "image/svg+xml") {
        const isSpecialImage =
          fileIsHeic ||
          ["image/bmp", "image/tiff", "image/x-icon", "image/vnd.microsoft.icon", "image/avif"].includes(effectiveMime);

        try {
          updateAttachment(id, {
            statusLabel: isSpecialImage ? 'Converting...' : 'Optimizing...',
            progress: 30,
          });
          if (isSpecialImage && !fileIsHeic) {
            const conv = await convertImageBlobForAi(file, effectiveMime, safeName);
            if (isAborted()) return;
            if (conv.converted) {
              activeFileOrBlob = conv.blob;
              effectiveMime = conv.mimeType;
            }
          }
          const opt = await compressAndOptimizeImage(fileIsHeic ? file : activeFileOrBlob, {
            maxWidth: 1600,
            maxHeight: 1600,
            quality: 0.86,
            preferredFormat: fileIsHeic ? 'image/jpeg' : 'image/webp',
          });
          if (isAborted()) return;
          activeFileOrBlob = opt.blob;
          effectiveMime = normalizeMimeType(opt.blob.type || (fileIsHeic ? 'image/jpeg' : 'image/webp'));
          localRefUrl = opt.dataUrl;
          origWidth = opt.width;
          origHeight = opt.height;
          convertedFromHeic = fileIsHeic;

          registerOriginalBlob(id, activeFileOrBlob, {
            fileName: safeName,
            mimeType: effectiveMime,
            previewUrl: opt.dataUrl,
          });

          setPendingAttachments((prev) =>
            prev.map((a) => {
              if (a.id !== id) return a;
              if (a.localPreviewUrl && a.localPreviewUrl.startsWith('blob:') && a.localPreviewUrl !== opt.dataUrl) {
                try { URL.revokeObjectURL(a.localPreviewUrl); } catch {}
              }
              return {
                ...a,
                type: effectiveMime,
                localPreviewUrl: opt.dataUrl,
                thumbnailDataUrl: opt.dataUrl,
                previewFailed: false,
                convertedFromHeic: fileIsHeic || undefined,
                origWidth,
                origHeight,
              };
            })
          );
        } catch (optErr: any) {
          if (fileIsHeic) {
            throw new Error(
              `Could not decode HEIC photo "${safeName}". Please retry or upload a JPG/PNG copy.`
            );
          }
          console.warn("[InputArea] Image optimization fallback:", optErr);
          if (file.size <= 3.5 * 1024 * 1024) {
            try {
              localRefUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ""));
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(file);
              });
            } catch {}
          }
        }
      } else if (isVideo) {
        updateAttachment(id, { statusLabel: 'Analyzing video...', progress: 28 });
        const meta = await generateVideoThumbnailAndMeta(file, { maxEdge: 320 });
        if (isAborted()) return;
        durationSeconds = meta.durationSeconds;
        origWidth = meta.width;
        origHeight = meta.height;
        thumbnailDataUrl = meta.thumbnailDataUrl;
        if (thumbnailDataUrl) {
          updateAttachment(id, { thumbnailDataUrl, durationSeconds, origWidth, origHeight });
        } else {
          updateAttachment(id, { durationSeconds, origWidth, origHeight });
        }
      } else if (isAudio) {
        updateAttachment(id, { statusLabel: 'Reading audio...', progress: 28 });
        durationSeconds = await getAudioDurationSeconds(file);
        if (isAborted()) return;
        if (durationSeconds) {
          updateAttachment(id, { durationSeconds });
        }
      } else if (file.size <= 3 * 1024 * 1024) {
        // Encode small non-video files as inline data URL fallback so guest/offline sessions survive cleanly
        try {
          localRefUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          });
        } catch {}
      }

      if (isAborted()) return;

      // 4. AWAIT persistent upload for signed-in users BEFORE marking ready
      let uploadedMeta: MediaMetadata | undefined;
      let currentUser: any = null;
      try {
        const { auth } = await import("../services/firebase");
        currentUser = auth?.currentUser;
      } catch {}

      const isSignedInAccount = Boolean(currentUser && !currentUser.isAnonymous);
      if (isSignedInAccount) {
        updateAttachment(id, { status: 'uploading', statusLabel: 'Uploading...', progress: 40 });
        uploadedMeta = await uploadMediaFile(activeFileOrBlob, {
          attachmentId: id,
          fileName: safeName,
          category,
          width: origWidth,
          height: origHeight,
          durationSeconds,
          thumbnailURL: thumbnailDataUrl,
          extractionStatus: isImage || isVideo || isAudio ? "not_applicable" : "pending",
          signal,
          onProgress: (pct) => {
            if (!isAborted()) {
              updateAttachment(id, {
                status: 'uploading',
                statusLabel: pct >= 99 ? 'Finalizing...' : `Uploading ${Math.round(pct)}%`,
                progress: Math.max(40, Math.min(98, Math.round(pct))),
              });
            }
          },
        });
        if (isAborted()) return;
        if (!uploadedMeta?.downloadURL) {
          throw new Error(`Upload finished without a valid file link for "${safeName}".`);
        }
        bindUrlToOriginalBlob(id, uploadedMeta.downloadURL);
      } else if (!localRefUrl) {
        // Guest session: keep file bytes reliably in the ephemeral in-memory blob registry
        localRefUrl = `local-att:${id}`;
        bindUrlToOriginalBlob(id, localRefUrl);
      } else {
        bindUrlToOriginalBlob(id, localRefUrl);
      }

      const finalDownloadUrl = uploadedMeta?.downloadURL || localRefUrl;
      if (!finalDownloadUrl) {
        throw new Error(`Could not prepare "${safeName}" for delivery.`);
      }

      const isLocalOnlyOutcome =
        !isSignedInAccount ||
        uploadedMeta?.uploadStatus === "local_only" ||
        finalDownloadUrl.startsWith("local-att:") ||
        finalDownloadUrl.startsWith("blob:");
      const finalStatus: AttachmentStatus = isLocalOnlyOutcome ? 'local_only' : 'ready';
      const finalStatusLabel = isLocalOnlyOutcome ? 'Local only' : 'Ready';

      abortControllersRef.current.delete(id);
      updateAttachment(id, {
        status: finalStatus,
        statusLabel: finalStatusLabel,
        progress: 100,
        type: uploadedMeta?.mimeType || effectiveMime,
        category,
        downloadURL: finalDownloadUrl,
        mediaMetadata: uploadedMeta,
        origWidth,
        origHeight,
        durationSeconds,
        thumbnailDataUrl: thumbnailDataUrl || (isImage ? localRefUrl : undefined),
        convertedFromHeic: convertedFromHeic || undefined,
        previewFailed: false,
        extractionStatus: isImage || isVideo || isAudio ? "not_applicable" : "pending",
      });

      logAttachmentEvent({
        attachmentId: id,
        fileName: safeName,
        mimeType: uploadedMeta?.mimeType || effectiveMime,
        originalSize: file.size,
        uploadStage: finalStatus,
        storageProvider: uploadedMeta?.storageProvider || (isSignedInAccount ? "unknown" : "memory"),
      });
    } catch (err: any) {
      abortControllersRef.current.delete(id);
      if (err?.name === "AbortError" || isAborted()) {
        releaseOriginalBlob(id);
        return;
      }
      const errMsg = err?.message || `Failed to process "${safeName}". Please retry.`;
      console.warn("[InputArea] Attachment processing failed:", errMsg);
      updateAttachment(id, {
        status: 'failed',
        statusLabel: 'Failed',
        progress: 0,
        errorMessage: errMsg,
        previewFailed: true,
      });
      setUploadErrorMessage(errMsg);
      logAttachmentEvent(
        {
          attachmentId: id,
          fileName: safeName,
          mimeType: normalizeMimeType(file.type || "application/octet-stream"),
          originalSize: file.size,
          uploadStage: "failed",
          failureReason: errMsg,
        },
        "error"
      );
    }
  }, [updateAttachment]);

  const enqueueFiles = useCallback(
    (rawFiles: File[], source: "photos" | "files" | "camera" | "drop" | "paste") => {
      if (!rawFiles || rawFiles.length === 0) return;

      let selected = rawFiles;
      if (source === "photos") {
        const imgFiles = rawFiles.filter((f) => f.type.startsWith("image/") || isHeicFileNameOrMime(f.name, f.type));
        const vidFiles = rawFiles.filter((f) => f.type.startsWith("video/"));
        const otherFiles = rawFiles.filter(
          (f) => !f.type.startsWith("image/") && !f.type.startsWith("video/") && !isHeicFileNameOrMime(f.name, f.type)
        );
        const warnings: string[] = [];
        if (imgFiles.length > 12) warnings.push("Photos gallery supports max 12 images.");
        if (vidFiles.length > 8) warnings.push("Videos support max 8 videos.");
        if (warnings.length > 0) setUploadErrorMessage(warnings.join(" "));
        selected = [...imgFiles.slice(0, 12), ...vidFiles.slice(0, 8), ...otherFiles];
      }

      const newItems: PendingAttachment[] = [];
      let skippedDuplicates = 0;

      for (const file of selected) {
        const sig = computeFileSelectionSignature(file);
        if (selectedSignaturesRef.current.has(sig)) {
          skippedDuplicates++;
          continue;
        }
        selectedSignaturesRef.current.add(sig);

        const id = crypto.randomUUID();
        const safeName = sanitizeAttachmentFileName(
          file.name || (file.type.startsWith("image/") ? "pasted-screenshot.png" : "attachment")
        );
        const normMime = normalizeMimeType(file.type || "application/octet-stream");
        const skipRawPreview = isHeicFileNameOrMime(safeName, normMime);
        let localPreviewUrl = "";
        if (!skipRawPreview && (normMime.startsWith("image/") || normMime.startsWith("video/"))) {
          try {
            localPreviewUrl = URL.createObjectURL(file);
          } catch {}
        }

        newItems.push({
          id,
          originalFile: file,
          name: safeName,
          type: normMime,
          size: file.size,
          localPreviewUrl,
          category: resolveFileCategory(safeName, normMime),
          selectionSignature: sig,
          status: 'queued',
          statusLabel: 'Queued...',
          progress: 0,
        });
      }

      if (skippedDuplicates > 0 && newItems.length === 0) {
        setUploadErrorMessage(
          skippedDuplicates === 1 ? "That file is already attached." : "Those files are already attached."
        );
        return;
      }

      if (newItems.length > 0) {
        setPendingAttachments((prev) => [...prev, ...newItems]);
        newItems.forEach((item) => {
          void uploadAndProcessFile(item.id, item.originalFile);
        });
      }
    },
    [uploadAndProcessFile]
  );

  const handlePhotosChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    const files = Array.from(e.target.files || []);
    enqueueFiles(files, "photos");
    if (photosInputRef.current) photosInputRef.current.value = "";
  }, [enqueueFiles]);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    const files = Array.from(e.target.files || []);
    enqueueFiles(files, "files");
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
    if (documentInputRef.current) documentInputRef.current.value = "";
  }, [enqueueFiles]);

  const handleRetryAttachment = useCallback((att: PendingAttachment) => {
    setUploadErrorMessage(null);
    updateAttachment(att.id, { status: 'queued', statusLabel: 'Retrying...', progress: 5, errorMessage: undefined, previewFailed: false });
    void uploadAndProcessFile(att.id, att.originalFile);
  }, [updateAttachment, uploadAndProcessFile]);

  const removeAttachment = useCallback((id: string) => {
    const controller = abortControllersRef.current.get(id);
    if (controller) {
      try { controller.abort(); } catch {}
      abortControllersRef.current.delete(id);
    }
    releaseOriginalBlob(id);
    setPendingAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.selectionSignature) {
        selectedSignaturesRef.current.delete(target.selectionSignature);
      }
      if (target?.localPreviewUrl && target.localPreviewUrl.startsWith("blob:")) {
        try { URL.revokeObjectURL(target.localPreviewUrl); } catch {}
      }
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  const handleCapturedPhoto = useCallback((file: File) => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    enqueueFiles([file], "camera");
  }, [enqueueFiles]);

  const handleCameraPhotoSelected = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    setCameraCapturedFile(file);
    setIsPhotoReviewOpen(true);
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    enqueueFiles(files, "drop");
  }, [enqueueFiles]);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const fileItems = items.filter((item) => item.kind === 'file');
    if (fileItems.length > 0) {
      const files = fileItems.map((item) => item.getAsFile()).filter(Boolean) as File[];
      if (files.length > 0) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
        enqueueFiles(files, "paste");
      }
    }
  }, [enqueueFiles]);

  return (
    <div 
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="max-w-4xl mx-auto w-full px-3 sm:px-4 pb-3 pt-1 relative z-20"
    >
      {/* Hidden File Inputs for Photos (max 12 img, 8 vid), Camera, and Files */}
      <input
        type="file"
        accept="image/*,video/*"
        multiple
        ref={photosInputRef}
        onChange={handlePhotosChange}
        className="hidden"
      />
      <input
        type="file"
        accept="image/*"
        capture="environment"
        ref={cameraInputRef}
        onChange={handleCameraPhotoSelected}
        className="hidden"
      />
      <input
        type="file"
        accept="*/*"
        multiple
        ref={documentInputRef}
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Attachment Bottom Sheet Modal */}
      <AttachmentBottomSheet
        isOpen={isBottomSheetOpen}
        onClose={() => setIsBottomSheetOpen(false)}
        isDarkMode={Boolean(isDarkMode)}
        onSelectPhotos={() => photosInputRef.current?.click()}
        onSelectCamera={() => cameraInputRef.current?.click()}
        onSelectFiles={() => documentInputRef.current?.click()}
        onSelectConnectors={() => onOpenPlugins?.()}
        onSelectImage={() => {
          setCreationMode("image");
          setTimeout(() => textareaRef.current?.focus(), 80);
        }}
        onSelectVideo={() => {
          setCreationMode("video");
          setTimeout(() => textareaRef.current?.focus(), 80);
        }}
        onSelectMusic={() => {
          setCreationMode("music");
          setTimeout(() => textareaRef.current?.focus(), 80);
        }}
        onSelectCanvas={() => {
          setCreationMode("canvas");
          setTimeout(() => textareaRef.current?.focus(), 80);
        }}
        onSelectDeepResearch={() => {
          setCreationMode("deep-research");
          setTimeout(() => textareaRef.current?.focus(), 80);
        }}
        onSelectAgentMode={() => {
          setCreationMode("agent");
          setTimeout(() => textareaRef.current?.focus(), 80);
        }}
        onSelectQuiz={() => onOpenQuiz?.()}
        onOpenImageStudio={() => window.dispatchEvent(new CustomEvent("adi-open-image-studio"))}
      />

      {/* Camera Photo Review & Edit Modal */}
      <CameraPhotoReviewModal
        isOpen={isPhotoReviewOpen}
        imageFile={cameraCapturedFile}
        onClose={() => {
          setIsPhotoReviewOpen(false);
          setCameraCapturedFile(null);
        }}
        onRetry={() => {
          setIsPhotoReviewOpen(false);
          setCameraCapturedFile(null);
          setTimeout(() => cameraInputRef.current?.click(), 100);
        }}
        onUpload={(file: File) => {
          handleCapturedPhoto(file);
          setIsPhotoReviewOpen(false);
          setCameraCapturedFile(null);
        }}
        isDarkMode={Boolean(isDarkMode)}
      />

      {/* Optional Live Camera Viewfinder Modal */}
      <CameraCaptureModal
        isOpen={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
        onCapture={(file) => {
          setIsCameraModalOpen(false);
          setCameraCapturedFile(file);
          setIsPhotoReviewOpen(true);
        }}
        onFallbackNativeCamera={() => cameraInputRef.current?.click()}
        isDarkMode={Boolean(isDarkMode)}
      />

      {/* Floating Alerts & Enhancements Above Input */}
      {uploadErrorMessage && (
        <div className="mb-2 p-2.5 bg-red-500/15 border border-red-500/30 rounded-2xl flex items-center justify-between text-xs text-red-300 backdrop-blur-md shadow-md animate-fadeIn">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{uploadErrorMessage}</span>
          </div>
          <button 
            type="button" 
            onClick={() => setUploadErrorMessage(null)} 
            className="hover:text-white p-1 rounded-full transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {enhanceNotice && (
        <div className="mb-2 p-2 bg-amber-500/15 border border-amber-500/30 rounded-2xl flex items-center justify-between text-xs text-amber-300 backdrop-blur-md shadow-md animate-fadeIn">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{enhanceNotice}</span>
          </div>
          <button 
            type="button" 
            onClick={() => setEnhanceNotice(null)} 
            className="hover:text-white p-1 rounded-full transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Floating Scroll To Bottom Button - Very small, below Arrow, right-aligned above Send, visible for 3s */}
      <AnimatePresence>
        {showScrollBottom && isScrollBottomVisible && onScrollToBottom && (
          <motion.div
            initial={{ opacity: 0, scale: 0.7, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.7, y: 8 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="absolute -top-10 right-4 sm:right-6 z-30"
          >
            <button
              onClick={() => {
                isHoveringScrollBtnRef.current = false;
                clearScrollButtonTimer();
                setIsScrollBottomVisible(false);
                onScrollToBottom();
              }}
              onMouseEnter={() => {
                isHoveringScrollBtnRef.current = true;
                clearScrollButtonTimer();
              }}
              onMouseLeave={() => {
                isHoveringScrollBtnRef.current = false;
                if (showScrollBottom) triggerScrollButtonVisibility();
              }}
              type="button"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-full shadow-md hover:shadow-lg flex items-center justify-center bg-white border border-gray-200 text-slate-700 hover:text-slate-900 hover:bg-slate-50 transition-all active:scale-95 cursor-pointer"
              title="Scroll to bottom"
              aria-label="Scroll to bottom"
            >
              <ArrowDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5]" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Unified Modern Input Card (Clean Glass-like Appearance) */}
      <div
        className={`relative w-full rounded-[28px] sm:rounded-[32px] ${
          isDarkMode
            ? "bg-[#1e2029]/95 border-gray-800 shadow-[0_8px_30px_rgba(0,0,0,0.3)] text-slate-100"
            : "bg-white/92 backdrop-blur-md border-white/90 shadow-[0_12px_40px_rgba(0,0,0,0.06),0_2px_12px_rgba(0,0,0,0.03)] text-slate-900"
        } border transition-all duration-200 ${
          isDraggingOver ? "ring-2 ring-blue-500 border-blue-500/60" : ""
        }`}
      >
        {/* Drag and Drop Active Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-40 rounded-[28px] sm:rounded-[32px] bg-blue-600/10 border-2 border-dashed border-blue-500 backdrop-blur-sm flex items-center justify-center pointer-events-none">
            <div className="flex items-center gap-2 text-blue-600 font-semibold text-sm bg-white px-4 py-2 rounded-2xl shadow-lg border border-blue-200">
              <Paperclip className="w-4 h-4 animate-bounce" />
              <span>Drop files here to attach</span>
            </div>
          </div>
        )}

        {/* 1. Compact ChatGPT-Inspired Attachment Strip */}
        {pendingAttachments.length > 0 && (() => {
          const inFlightCount = pendingAttachments.filter(
            (a) =>
              a.status === 'queued' ||
              a.status === 'validating' ||
              a.status === 'preparing' ||
              a.status === 'processing' ||
              a.status === 'uploading'
          ).length;
          const uploadingCount = pendingAttachments.filter((a) => a.status === 'uploading').length;
          const failedCount = pendingAttachments.filter((a) => a.status === 'failed').length;
          const localOnlyCount = pendingAttachments.filter((a) => a.status === 'local_only').length;
          const readyCount = pendingAttachments.filter(
            (a) => a.status === 'ready' || a.status === 'local_only'
          ).length;
          const totalCount = pendingAttachments.length;
          const allLocalOnly = readyCount > 0 && localOnlyCount === readyCount && failedCount === 0 && inFlightCount === 0;

          const statusPillText = failedCount > 0 && inFlightCount === 0
            ? `${failedCount} failed`
            : inFlightCount > 0
            ? `${uploadingCount > 0 ? 'Uploading' : 'Preparing'} ${readyCount}/${totalCount}`
            : allLocalOnly
            ? 'Local only'
            : localOnlyCount > 0
            ? `Ready (${localOnlyCount} local)`
            : 'Ready';

          const statusPillClasses = failedCount > 0 && inFlightCount === 0
            ? isDarkMode
              ? 'bg-red-500/20 text-red-300'
              : 'bg-red-50 text-red-600'
            : inFlightCount > 0
            ? isDarkMode
              ? 'bg-amber-500/20 text-amber-300'
              : 'bg-amber-50 text-amber-700'
            : allLocalOnly
            ? isDarkMode
              ? 'bg-sky-500/20 text-sky-300'
              : 'bg-sky-50 text-sky-700'
            : isDarkMode
            ? 'bg-emerald-500/20 text-emerald-300'
            : 'bg-emerald-50 text-emerald-700';

          return (
            <div className={`px-4 pt-3 pb-2.5 border-b ${isDarkMode ? 'border-gray-800/80' : 'border-gray-100'}`}>
              <div className="flex items-center justify-between mb-2.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusPillClasses}`}
                  title={allLocalOnly ? 'Kept locally in this session (not saved to cloud storage).' : undefined}
                >
                  {inFlightCount > 0 && <Loader2 className="w-3 h-3 animate-spin" />}
                  {statusPillText}
                </span>
                <span className={`text-[11px] font-medium ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                  {totalCount} {totalCount === 1 ? 'attachment' : 'attachments'}
                </span>
              </div>

              <div className="flex flex-row flex-nowrap items-start gap-2.5 overflow-x-auto scrollbar-none pb-0.5">
                {pendingAttachments.map((attachment, attIdx) => {
                  const isImage = attachment.type.startsWith("image/");
                  const isVideo = attachment.type.startsWith("video/");
                  const isAudio = attachment.type.startsWith("audio/");
                  const isProcessing =
                    attachment.status === 'preparing' ||
                    attachment.status === 'processing' ||
                    attachment.status === 'validating' ||
                    attachment.status === 'uploading' ||
                    attachment.status === 'queued';
                  const isFailed = attachment.status === 'failed';
                  const visual = getAttachmentTileVisual(attachment.name, attachment.type);
                  const TileIcon = visual.Icon;
                  const durationLabel = formatDurationBadge(attachment.durationSeconds);

                  return (
                    <div
                      key={`att-${attachment.id || attIdx}`}
                      className="relative group shrink-0 flex flex-col w-[68px] sm:w-[74px]"
                    >
                      <div
                        onClick={isFailed ? () => handleRetryAttachment(attachment) : undefined}
                        title={isFailed ? (attachment.errorMessage || "Failed. Click to retry.") : `${attachment.name} (${formatFileSize(attachment.size)})`}
                        className={`relative w-[68px] h-[68px] sm:w-[74px] sm:h-[74px] rounded-2xl overflow-hidden flex items-center justify-center transition-all ${
                          isFailed
                            ? 'ring-2 ring-red-500/70 cursor-pointer'
                            : isDarkMode
                            ? 'ring-1 ring-white/10'
                            : 'ring-1 ring-black/5'
                        } ${isImage || isVideo ? (isDarkMode ? 'bg-slate-800' : 'bg-slate-100') : (isDarkMode ? visual.bgDark : visual.bgLight)}`}
                      >
                        {isImage && attachment.localPreviewUrl && !attachment.previewFailed ? (
                          <img
                            src={attachment.localPreviewUrl}
                            alt={attachment.name || "Attachment preview"}
                            className={`w-full h-full object-cover transition-opacity ${isProcessing ? 'opacity-50' : ''}`}
                            onError={() => updateAttachment(attachment.id, { previewFailed: true })}
                          />
                        ) : isVideo && attachment.thumbnailDataUrl ? (
                          <>
                            <img
                              src={attachment.thumbnailDataUrl}
                              alt={attachment.name || "Video thumbnail"}
                              className={`w-full h-full object-cover ${isProcessing ? 'opacity-50' : ''}`}
                            />
                            <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                              <div className="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center">
                                <Play className="w-3 h-3 fill-current ml-0.5" />
                              </div>
                            </div>
                          </>
                        ) : isVideo && attachment.localPreviewUrl ? (
                          <>
                            <video
                              src={attachment.localPreviewUrl}
                              className={`w-full h-full object-cover ${isProcessing ? 'opacity-50' : ''}`}
                              muted
                              playsInline
                            />
                            <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                              <div className="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center">
                                <Play className="w-3 h-3 fill-current ml-0.5" />
                              </div>
                            </div>
                          </>
                        ) : isAudio ? (
                          <div className="flex flex-col items-center justify-center gap-0.5">
                            <Music className="w-6 h-6 text-violet-500" />
                            {durationLabel && (
                              <span className={`text-[9px] font-semibold ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
                                {durationLabel}
                              </span>
                            )}
                          </div>
                        ) : isImage && attachment.previewFailed ? (
                          <AlertCircle className="w-6 h-6 text-amber-500" />
                        ) : (
                          <TileIcon className={`w-7 h-7 ${visual.colorClass}`} strokeWidth={1.75} />
                        )}

                        {isVideo && durationLabel && !isProcessing && !isFailed && (
                          <span className="absolute bottom-1 left-1 px-1 py-0.2 rounded bg-black/65 text-[9px] font-semibold text-white">
                            {durationLabel}
                          </span>
                        )}

                        {isProcessing && (
                          <div className="absolute inset-0 bg-black/45 flex flex-col items-center justify-center gap-0.5">
                            <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                            {attachment.progress > 0 && (
                              <span className="text-[9px] font-semibold text-white tabular-nums">
                                {Math.round(attachment.progress)}%
                              </span>
                            )}
                          </div>
                        )}

                        {isFailed && (
                          <div className="absolute inset-0 bg-red-600/80 flex flex-col items-center justify-center gap-0.5 text-white">
                            <RotateCw className="w-4 h-4" />
                            <span className="text-[9px] font-semibold">Retry</span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => removeAttachment(attachment.id)}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900/85 hover:bg-red-600 text-white flex items-center justify-center shadow-sm transition-colors cursor-pointer z-10"
                        title={`Remove ${attachment.name}`}
                        aria-label={`Remove ${attachment.name}`}
                      >
                        <X className="w-3 h-3 stroke-[2.5]" />
                      </button>

                      <span
                        className={`mt-1.5 text-[11px] font-medium truncate leading-tight ${
                          isFailed
                            ? 'text-red-500'
                            : isDarkMode
                            ? 'text-slate-200'
                            : 'text-slate-800'
                        }`}
                        title={attachment.errorMessage || attachment.name}
                      >
                        {attachment.name}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* 2. Active Mode Badges (Search, Think, Creation Mode) */}
        {(isWebSearchActive || isDeepThinkActive || creationMode) && (
          <div className="px-4 pt-2.5 pb-1 flex flex-wrap items-center gap-2 border-b border-gray-100">
            {isWebSearchActive && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 border border-blue-200 text-blue-700 shadow-sm animate-fadeIn">
                <Globe className="w-3.5 h-3.5 text-blue-600" />
                <span>Web Search</span>
                <button
                  type="button"
                  onClick={() => setIsWebSearchActive(false)}
                  className="hover:text-blue-900 ml-0.5 p-0.5 rounded-full cursor-pointer"
                  title="Turn off web search"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {isDeepThinkActive && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 border border-purple-200 text-purple-700 shadow-sm animate-fadeIn">
                <Brain className="w-3.5 h-3.5 text-purple-600 animate-pulse" />
                <span>Deep Think</span>
                <button
                  type="button"
                  onClick={() => setIsDeepThinkActive(false)}
                  className="hover:text-purple-900 ml-0.5 p-0.5 rounded-full cursor-pointer"
                  title="Turn off deep think"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {creationMode && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-700 shadow-sm animate-fadeIn">
                {creationMode === "canvas" && <><Sparkles className="w-3.5 h-3.5 text-amber-500" /> Canvas App Mode</>}
                {creationMode === "deep-research" && <><Globe className="w-3.5 h-3.5 text-cyan-600" /> Deep Research (Multi-Step Browsing)</>}
                {creationMode === "image" && (
                  <span className="inline-flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                    <span>Imagine (Puter AI)</span>
                    {puterUser?.username ? (
                      <span className="text-[10px] text-emerald-700 bg-emerald-100/80 px-1.5 py-0.2 rounded-full font-medium">
                        @{puterUser.username}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          try {
                            const u = await puterProvider.signIn();
                            setPuterUser(u);
                          } catch {}
                        }}
                        className="text-[10px] font-bold text-blue-700 hover:text-blue-800 bg-blue-100 hover:bg-blue-200 px-2 py-0.5 rounded-full transition-colors cursor-pointer"
                        title="Sign in with your Puter account for image generation"
                      >
                        Sign In to Puter
                      </button>
                    )}
                  </span>
                )}
                {creationMode === "video" && <><Camera className="w-3.5 h-3.5 text-purple-600" /> Omni (Video)</>}
                {creationMode === "music" && <><Music className="w-3.5 h-3.5 text-pink-600" /> Music Track</>}
                {creationMode === "agent" && (
                  <>
                    <AmaiAvatar size={15} active isDarkMode={isDarkMode} />
                    <span>Agent Mode (AMAI)</span>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setCreationMode(null)}
                  className="hover:text-emerald-900 ml-0.5 p-0.5 rounded-full cursor-pointer"
                  title="Clear creation mode"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* 2. Textarea */}
        <form onSubmit={handleSubmit} className="w-full flex flex-col">
          <div className="w-full px-4 pt-3 pb-1">
            <textarea
              ref={textareaRef}
              value={input}
              onPaste={handlePaste}
              onChange={(e) => {
                const el = e.target;
                const newValue = el.value;
                setInput(newValue);
                if (draftTimeoutRef.current) clearTimeout(draftTimeoutRef.current);
                draftTimeoutRef.current = setTimeout(() => {
                  try {
                    if (newValue.trim() === "") {
                      localStorage.removeItem("adi_input_draft");
                    } else {
                      localStorage.setItem("adi_input_draft", newValue);
                    }
                  } catch {}
                }, 250);
                scheduleTextareaResize(220);
              }}
              onKeyDown={(e) => {
                // PC Shortcut: Ctrl+E (or Cmd+E on Mac) enhances draft prompt
                if ((e.ctrlKey || e.metaKey) && (e.key === "e" || e.key === "E")) {
                  e.preventDefault();
                  handleEnhancePrompt();
                  return;
                }

                // Enter Key handling:
                // Single click on Enter -> create new line in input area, do NOT send
                // Dual clicked on Enter -> send message
                if (e.key === "Enter" && !e.shiftKey) {
                  const now = Date.now();
                  const timeDiff = now - lastEnterPressRef.current;

                  if (timeDiff > 0 && timeDiff <= 450) {
                    // Dual clicked on Enter: Send!
                    e.preventDefault();
                    lastEnterPressRef.current = 0;
                    // Remove trailing newline inserted by previous single Enter
                    setInput((prev) => prev.replace(/\n$/, ""));
                    handleSubmit(e);
                  } else {
                    // Single click on Enter: allow default newline, do not send
                    lastEnterPressRef.current = now;
                    // Auto-adjust textarea height after newline insertion
                    setTimeout(() => {
                      if (textareaRef.current) {
                        textareaRef.current.style.height = "auto";
                        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 220)}px`;
                      }
                    }, 0);
                  }
                }
              }}
              placeholder={
                isListening
                  ? "Listening to your voice..."
                  : isWebSearchActive
                  ? "Ask anything with real-time Google Search..."
                  : effectiveDeepThink
                  ? "Ask anything with Deep Reasoning & Analysis..."
                  : creationMode === "canvas"
                  ? "Describe the full-stack web app you want Adi to build..."
                  : creationMode === "deep-research"
                  ? "Enter your research query for deep reasoning..."
                  : creationMode === "image"
                  ? "Describe the visual image you want Adi Imagine to create..."
                  : creationMode === "video"
                  ? "Describe the video you want Adi Omni to create..."
                  : creationMode === "music"
                  ? "Describe the song or soundtrack to compose..."
                  : creationMode === "agent"
                  ? "Give Adi Multi-Agent Intelligence a complex multi-step task..."
                  : "Ask Adi AI anything..."
              }
              rows={1}
              className={`w-full bg-transparent border-0 focus:outline-none focus:ring-0 text-[15px] sm:text-base leading-relaxed p-0 outline-none resize-none chat-scroll ${
                isDarkMode ? "text-slate-100 placeholder-slate-400" : "text-slate-900 placeholder-slate-400"
              }`}
              style={{ maxHeight: "220px" }}
            />
          </div>

          {/* 3. Bottom Modern Toolbar Row */}
          <div className={`flex items-center justify-between px-3 pb-2.5 pt-1 gap-2 select-none border-t ${isDarkMode ? "border-gray-800/80" : "border-gray-100"}`}>
            {/* Left Toolbar Items: Attach (+), Search, Think, Enhance */}
            <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap min-w-0">
              {/* Plus Button: Opens Attachment & Mode Suite */}
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
                  setIsBottomSheetOpen(true);
                }}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  isDarkMode
                    ? "text-slate-300 hover:text-white hover:bg-white/10"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                }`}
                title="Add attachments, photos, files, or creation modes"
              >
                <Plus className="w-5 h-5" />
              </button>

              {/* Real Function 1: Web Search Grounding Toggle */}
              <button
                type="button"
                onClick={() => {
                  setIsWebSearchActive(!isWebSearchActive);
                  window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 90, duration: 0.5 } }));
                }}
                className={`h-8 px-2.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
                  isWebSearchActive
                    ? isDarkMode
                      ? "bg-blue-500/20 border-blue-500/40 text-blue-300 shadow-sm"
                      : "bg-blue-50 border-blue-300 text-blue-600 shadow-sm"
                    : isDarkMode
                    ? "border-white/10 text-slate-300 hover:text-white hover:bg-white/10"
                    : "border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                }`}
                title="Search the live web with Google Search"
              >
                <Globe className={`w-3.5 h-3.5 ${isWebSearchActive ? (isDarkMode ? "text-blue-400" : "text-blue-600") : ""}`} />
                <span className="hidden sm:inline">Search</span>
              </button>

              {/* Real Function 2: Deep Think (Reasoning) Toggle */}
              <button
                type="button"
                onClick={() => {
                  const next = !effectiveDeepThink;
                  setIsDeepThinkActive(next);
                  onThinkingLevelChange?.(next ? "deep" : "auto");
                  window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 90, duration: 0.5 } }));
                }}
                className={`h-8 px-2.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
                  effectiveDeepThink
                    ? isDarkMode
                      ? "bg-purple-500/20 border-purple-500/40 text-purple-300 shadow-sm"
                      : "bg-purple-50 border-purple-300 text-purple-700 shadow-sm"
                    : isDarkMode
                    ? "border-white/10 text-slate-300 hover:text-white hover:bg-white/10"
                    : "border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                }`}
                title="Deep Thinking (Highest supported reasoning effort)"
              >
                <Brain className={`w-3.5 h-3.5 ${effectiveDeepThink ? (isDarkMode ? "text-purple-400 animate-pulse" : "text-purple-600 animate-pulse") : ""}`} />
                <span className="hidden sm:inline">Deep Thinking</span>
              </button>

              {/* Real Function 3: AMAI Multi-Agent Mode Toggle */}
              <button
                type="button"
                onClick={() => {
                  setCreationMode((prev) => (prev === "agent" ? null : "agent"));
                  window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 90, duration: 0.5 } }));
                }}
                className={`h-8 px-2.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
                  creationMode === "agent"
                    ? isDarkMode
                      ? "bg-indigo-500/20 border-indigo-500/40 text-indigo-300 shadow-sm"
                      : "bg-indigo-50 border-indigo-300 text-indigo-700 shadow-sm"
                    : isDarkMode
                    ? "border-white/10 text-slate-300 hover:text-white hover:bg-white/10"
                    : "border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                }`}
                title="Multi-Agent Intelligence (Research, Data, File, Coding, Browser & Verification)"
              >
                <AmaiAvatar size={15} active={creationMode === "agent"} isDarkMode={isDarkMode} />
                <span className="hidden sm:inline">Agent</span>
              </button>

            </div>

            {/* Right Toolbar Items: Voice Dictation + Send / Live Call at SAME place */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Voice Typing / Speech-to-text */}
              <button
                type="button"
                onClick={toggleListening}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                  isListening
                    ? "bg-red-500/15 text-red-500 ring-2 ring-red-400/50 shadow-sm"
                    : isDarkMode
                    ? "text-slate-300 hover:text-white hover:bg-white/10"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                }`}
                title={isListening ? "Stop voice typing" : "Voice typing (Speech-to-text)"}
                aria-label={isListening ? "Stop voice typing" : "Voice typing"}
              >
                <Mic className={`w-[18px] h-[18px] ${isListening ? "animate-pulse" : ""}`} />
              </button>

              {/* Send / Stop OR Live Call at the EXACT SAME PLACE:
                  - If isLoading: Stop button
                  - If user has written text or uploaded attachment: Send button with user's selected accentColor & previous Send icon
                  - If user has NOT written text and NO attachment: Modern ChatGPT / Gemini style Live Voice button */}
              {isLoading ? (
                <button
                  type="button"
                  onClick={onStop}
                  className={`w-9 h-9 rounded-full text-white flex items-center justify-center hover:opacity-90 active:scale-95 transition-all shadow-md cursor-pointer ${accentStyle.bg}`}
                  style={accentStyle.style}
                  title="Stop generating"
                  aria-label="Stop generating"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (input.trim().length > 0 || pendingAttachments.length > 0) ? (() => {
                const isAttBusy = pendingAttachments.some(
                  (a) =>
                    a.status === 'queued' ||
                    a.status === 'validating' ||
                    a.status === 'preparing' ||
                    a.status === 'processing' ||
                    a.status === 'uploading'
                );
                return (
                  <button
                    type="submit"
                    disabled={isAttBusy}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-all shadow-md text-white ${
                      isAttBusy
                        ? "opacity-50 cursor-not-allowed"
                        : "active:scale-95 cursor-pointer"
                    } ${accentStyle.bg}`}
                    style={accentStyle.style}
                    title={isAttBusy ? "Waiting for attachments to finish..." : "Send message"}
                    aria-label={isAttBusy ? "Waiting for attachments to finish" : "Send message"}
                  >
                    <Send className="w-4 h-4 -rotate-12 translate-x-px" />
                  </button>
                );
              })() : (
                <button
                  type="button"
                  onClick={onLiveModeClick}
                  className={`group relative w-9 h-9 rounded-full flex items-center justify-center transition-all duration-150 hover:opacity-90 active:scale-95 shadow-md cursor-pointer text-white ${accentStyle.bg}`}
                  style={accentStyle.style}
                  title="Use Live Voice Mode"
                  aria-label="Start Live Voice Call"
                >
                  <svg
                    className="w-[18px] h-[18px] transition-transform duration-150 group-hover:scale-105"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <rect x="3.5" y="9.5" width="2.5" height="5" rx="1.25" fill="currentColor" />
                    <rect x="8.25" y="6" width="2.5" height="12" rx="1.25" fill="currentColor" />
                    <rect x="13" y="4" width="2.5" height="16" rx="1.25" fill="currentColor" />
                    <rect x="17.75" y="8" width="2.5" height="8" rx="1.25" fill="currentColor" />
                  </svg>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export default React.memo(InputAreaComponent, (prevProps, nextProps) => {
  return (
    prevProps.isLoading === nextProps.isLoading &&
    prevProps.accentColor === nextProps.accentColor &&
    prevProps.language === nextProps.language &&
    prevProps.showScrollBottom === nextProps.showScrollBottom &&
    prevProps.isDarkMode === nextProps.isDarkMode &&
    prevProps.thinkingLevel === nextProps.thinkingLevel
  );
});
