import React, { useState, useMemo, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  X,
  Search,
  Download,
  Copy,
  Check,
  ExternalLink,
  Sparkles,
  Image as ImageIcon,
  Video,
  Music,
  FileText,
  Eye,
  Maximize2,
  Minimize2,
  Calendar,
  Layers,
  ArrowUpRight,
  Filter,
  Share2,
  RefreshCw,
  HardDrive,
  Cloud,
  Database,
  Trash2,
  Info,
  CheckCircle2,
  Zap,
  AlertCircle,
} from "lucide-react";
import { ChatSession, Message } from "../types";
import { useStorageStats, cleanTemporaryMediaCache } from "../services/storageManager";
import { resolveMediaUrl } from "../services/mediaStorage";
import { getMediaRecordMimeType } from "../services/indexedDBCache";
import { useResolvedMediaState } from "../hooks/useResolvedMediaUrl";
import { formatFileSize } from "../utils/fileValidation";
import { apiFetch, resolveApiUrl } from "../config/api";
import { auth } from "../services/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { resolveMediaIdentity } from "../services/mediaIdentity";

const GalleryMediaPreview: React.FC<{ item: GalleryItem }> = ({ item }) => {
  const [detectedType, setDetectedType] = useState<GalleryItem["type"]>(item.type);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setDetectedType(item.type);
    setLoadFailed(false);
    if (item.type === "file" && item.url.startsWith("idb-media:")) {
      let active = true;
      getMediaRecordMimeType(item.url).then((mime) => {
        if (!active || !mime) return;
        const m = mime.toLowerCase();
        if (m.startsWith("image/")) setDetectedType("image");
        else if (m.startsWith("video/")) setDetectedType("video");
        else if (m.startsWith("audio/")) setDetectedType("audio");
      }).catch(() => {});
      return () => { active = false; };
    }
  }, [item.type, item.url]);

  const { url: src, loading, error, retry } = useResolvedMediaState(item.url, { thumbnail: detectedType === "image" });
  if (detectedType === "image") {
    if (loadFailed || error) {
      return (
        <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900/60 text-slate-400 p-3 text-center gap-1.5">
          <AlertCircle className="w-5 h-5 opacity-70" />
          <span className="text-[11px]">Preview unavailable</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLoadFailed(false);
              retry();
            }}
            className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 transition-colors cursor-pointer"
          >
            Retry preview
          </button>
        </div>
      );
    }
    return src ? (
      <img
        src={src}
        alt={item.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setLoadFailed(true)}
        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
      />
    ) : (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-500/10 text-slate-400 gap-1">
        <ImageIcon className={`w-5 h-5 opacity-50 ${loading ? "animate-pulse" : ""}`} />
        <span className="text-[10px]">Loading…</span>
      </div>
    );
  }
  if (detectedType === "video") {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-purple-950/40 relative">
        {src && <video src={src} className="w-full h-full object-cover" muted />}
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 group-hover:bg-black/10 transition-colors">
          <div className="w-10 h-10 rounded-full bg-pink-600/90 text-white flex items-center justify-center shadow-lg">
            <Video className="w-5 h-5 ml-0.5" />
          </div>
        </div>
      </div>
    );
  }
  if (detectedType === "audio") {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-tr from-amber-600/30 to-rose-600/30 p-4 text-center">
        <div className="w-12 h-12 rounded-full bg-amber-500 text-white flex items-center justify-center mb-2 shadow-lg">
          <Music className="w-6 h-6" />
        </div>
        <span className="text-[11px] font-bold text-amber-300 line-clamp-1">
          Audio Track
        </span>
      </div>
    );
  }
  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-blue-950/30 p-4 text-center">
      <FileText className="w-8 h-8 text-blue-400 mb-1" />
      <span className="text-[10px] text-gray-300 line-clamp-1">{item.title}</span>
    </div>
  );
};

const GalleryLightboxMedia: React.FC<{
  item: GalleryItem;
  isZoomed: boolean;
  onToggleZoom: () => void;
}> = ({ item, isZoomed, onToggleZoom }) => {
  const [detectedType, setDetectedType] = useState<GalleryItem["type"]>(item.type);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setDetectedType(item.type);
    setLoadFailed(false);
    if (item.type === "file" && item.url.startsWith("idb-media:")) {
      let active = true;
      getMediaRecordMimeType(item.url).then((mime) => {
        if (!active || !mime) return;
        const m = mime.toLowerCase();
        if (m.startsWith("image/")) setDetectedType("image");
        else if (m.startsWith("video/")) setDetectedType("video");
        else if (m.startsWith("audio/")) setDetectedType("audio");
      }).catch(() => {});
      return () => { active = false; };
    }
  }, [item.type, item.url]);

  const { url: fullSrc, error, retry } = useResolvedMediaState(item.url, { thumbnail: false });
  if (detectedType === "image") {
    if (loadFailed || error) {
      return (
        <div className="flex flex-col items-center justify-center text-gray-400 p-8 gap-2">
          <AlertCircle className="w-8 h-8 opacity-70" />
          <span className="text-xs">Preview unavailable</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLoadFailed(false);
              retry();
            }}
            className="text-xs px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            Retry preview
          </button>
        </div>
      );
    }
    return fullSrc ? (
      <img
        src={fullSrc}
        alt={item.title}
        referrerPolicy="no-referrer"
        onError={() => setLoadFailed(true)}
        className={`max-w-full max-h-full object-contain rounded-xl transition-transform duration-200 ${
          isZoomed ? "scale-150 cursor-zoom-out" : "cursor-zoom-in"
        }`}
        onClick={onToggleZoom}
      />
    ) : (
      <div className="w-48 h-48 rounded-xl bg-white/10 animate-pulse" />
    );
  }
  if (detectedType === "video") {
    return fullSrc ? (
      <video
        src={fullSrc}
        controls
        autoPlay
        className="max-w-full max-h-full rounded-xl shadow-2xl"
      />
    ) : (
      <div className="w-48 h-32 rounded-xl bg-white/10 animate-pulse" />
    );
  }
  if (detectedType === "audio") {
    return (
      <div className="p-8 flex flex-col items-center justify-center text-center">
        <div className="w-20 h-20 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center mb-4">
          <Music className="w-10 h-10" />
        </div>
        <h4 className="text-base font-bold text-white mb-3">{item.title}</h4>
        {fullSrc && <audio src={fullSrc} controls className="w-80 max-w-full" />}
      </div>
    );
  }
  return (
    <div className="text-center p-8">
      <FileText className="w-16 h-16 text-blue-400 mx-auto mb-2" />
      <p className="text-sm font-semibold">{item.title}</p>
    </div>
  );
};

export interface GalleryItem {
  id: string;
  url: string;
  type: "image" | "video" | "audio" | "file";
  source: "generated" | "uploaded";
  title: string;
  prompt?: string;
  timestamp: Date | number;
  sessionId: string;
  sessionTitle: string;
  size?: number | string;
}

interface GalleryModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessions: ChatSession[];
  user?: any;
  isDarkMode?: boolean;
  onOpenSession?: (sessionId: string) => void;
  onUseInChat?: (imageUrl: string) => void;
  onDeleteItem?: (item: GalleryItem) => void;
}

export const GalleryModal: React.FC<GalleryModalProps> = ({
  isOpen,
  onClose,
  sessions,
  user,
  isDarkMode = true,
  onOpenSession,
  onUseInChat,
  onDeleteItem,
}) => {
  const [activeFilter, setActiveFilter] = useState<"all" | "images" | "generated" | "videos" | "audio" | "files">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItem, setSelectedItem] = useState<GalleryItem | null>(null);
  const [isCopied, setIsCopied] = useState<string | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);

  // Track REAL signed-in Firebase user (never trust stale localStorage guest UIDs)
  const [authUser, setAuthUser] = useState<any>(() =>
    auth?.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : (user?.uid ? user : null)
  );
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setAuthUser(fbUser && !fbUser.isAnonymous ? fbUser : null);
    });
    return () => unsub();
  }, []);
  const isSignedIn = Boolean(authUser?.uid);
  const currentUserId = isSignedIn ? String(authUser.uid) : "";

  const [serverItems, setServerItems] = useState<GalleryItem[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);

  const loadPersistedVault = useCallback(async () => {
    if (!isSignedIn || !auth?.currentUser || auth.currentUser.isAnonymous) {
      setServerItems([]);
      return;
    }
    setVaultLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      if (!token) return;
      const headers = { Authorization: `Bearer ${token}` };
      const [medRes, fileRes] = await Promise.all([
        apiFetch("/api/media", { headers }).catch(() => null),
        apiFetch("/api/files", { headers }).catch(() => null),
      ]);

      const merged: GalleryItem[] = [];
      if (medRes && medRes.ok) {
        const medJson = await medRes.json().catch(() => ({}));
        const list = Array.isArray(medJson?.items) ? medJson.items : [];
        for (const m of list) {
          const rawUrl = String(m.url || m.signedUrl || "");
          if (!rawUrl) continue;
          const kind =
            m.kind === "video" || m.kind === "audio" || m.kind === "image"
              ? m.kind
              : "file";
          merged.push({
            id: `vault-med-${m.mediaId || m.id || rawUrl}`,
            url: rawUrl,
            type: kind,
            source: m.model ? "generated" : "uploaded",
            title: m.fileName || m.prompt || `Saved ${kind}`,
            prompt: m.prompt || "",
            timestamp: m.createdAt || Date.now(),
            sessionId: "",
            sessionTitle: m.model ? `Saved via ${m.model}` : "Cloud Media Vault",
            size: m.sizeBytes,
          });
        }
      }

      if (fileRes && fileRes.ok) {
        const fileJson = await fileRes.json().catch(() => ({}));
        const list = Array.isArray(fileJson?.files) ? fileJson.files : [];
        for (const f of list) {
          const fid = f.id || f.fileId;
          if (!fid) continue;
          const fname = String(f.filename || f.fileName || "Saved file");
          const mime = String(f.mimeType || "").toLowerCase();
          const type: GalleryItem["type"] = mime.startsWith("image/")
            ? "image"
            : mime.startsWith("video/")
            ? "video"
            : mime.startsWith("audio/")
            ? "audio"
            : "file";
          merged.push({
            id: `vault-file-${fid}`,
            url: `/api/files/${encodeURIComponent(fid)}/download`,
            type,
            source: "uploaded",
            title: fname,
            prompt: fname,
            timestamp: f.updatedAt || f.createdAt || Date.now(),
            sessionId: "",
            sessionTitle: "Saved Workspace Files",
            size: f.size || f.sizeBytes,
          });
        }
      }
      setServerItems(merged);
    } catch {
      // keep existing items on transient failure
    } finally {
      setVaultLoading(false);
    }
  }, [isSignedIn]);

  useEffect(() => {
    if (isOpen) {
      void loadPersistedVault();
    }
  }, [isOpen, loadPersistedVault]);

  // Storage Manager & Quota Stats - Only active when modal is open AND signed in
  const { stats, loading: statsLoading, refresh: refreshStats } = useStorageStats(currentUserId, isOpen && isSignedIn);
  const [isCleaning, setIsCleaning] = useState(false);
  const [cleanupMessage, setCleanupMessage] = useState<string | null>(null);
  const [showStorageBreakdown, setShowStorageBreakdown] = useState(false);

  const handleCleanCache = async () => {
    if (isCleaning) return;
    setIsCleaning(true);
    try {
      const res = await cleanTemporaryMediaCache(14);
      await refreshStats(true);
      const beforeAfter = ` (${formatFileSize(res.beforeBytes)} → ${formatFileSize(res.afterBytes)})`;
      const parts: string[] = [];
      if (res.duplicatesRemoved > 0) parts.push(`${res.duplicatesRemoved} dupes`);
      if (res.unreferencedRemoved > 0) parts.push(`${res.unreferencedRemoved} unused`);
      if (res.expiredRemoved > 0) parts.push(`${res.expiredRemoved} expired`);
      if (res.legacyImagesRemoved > 0) parts.push(`${res.legacyImagesRemoved} legacy`);
      if (res.obsoleteCachesRemoved > 0) parts.push(`${res.obsoleteCachesRemoved} obsolete SW`);
      else if (res.cacheStorageEntriesRemoved > 0) parts.push(`${res.cacheStorageEntriesRemoved} SW`);
      if (res.protectedSkippedCount > 0) parts.push(`${res.protectedSkippedCount} kept`);
      if (res.migrationErrors.length > 0) parts.push(`${res.migrationErrors.length} migration notice`);

      if (res.totalBrowserFreedBytes > 0 || res.deletedCount > 0) {
        const detail = parts.length > 0 ? ` · ${parts.join(", ")}` : "";
        setCleanupMessage(`Reclaimed ${formatFileSize(res.totalBrowserFreedBytes)}${beforeAfter}${detail}`);
      } else {
        setCleanupMessage(`Cache already clean${res.protectedSkippedCount > 0 ? ` (${res.protectedSkippedCount} protected kept)` : ""}`);
      }
      setTimeout(() => setCleanupMessage(null), 6000);
    } catch (err: any) {
      setCleanupMessage(`Clean cache error: ${err?.message || "unable to complete"}`);
      setTimeout(() => setCleanupMessage(null), 4000);
    } finally {
      setIsCleaning(false);
    }
  };

  // Keyboard shortcut Esc to close lightbox or modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        if (selectedItem) {
          setSelectedItem(null);
          setIsZoomed(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, selectedItem, onClose]);

  // First pass: collect all candidate items from sessions AND persisted server vault
  const candidateGalleryItems: GalleryItem[] = useMemo(() => {
    if (!isOpen) return [];

    const items: GalleryItem[] = [];

    if (sessions && sessions.length > 0) {
      sessions.forEach((session) => {
        if (!session.messages) return;

        session.messages.forEach((msg: Message, msgIdx: number) => {
          const msgTime = msg.timestamp || session.createdAt || new Date();

          // 1. AI Generated Images
          if (msg.generatedImages && msg.generatedImages.length > 0) {
            msg.generatedImages.forEach((imgUrl, imgIdx) => {
              if (!imgUrl) return;
              const promptCandidate =
                msgIdx > 0 && session.messages[msgIdx - 1]?.role === "user"
                  ? session.messages[msgIdx - 1].content
                  : "AI Generated Artwork";

              items.push({
                id: `gen-img-${session.id}-${msg.id || msgIdx}-${imgIdx}`,
                url: imgUrl,
                type: "image",
                source: "generated",
                title: `Creation #${items.length + 1}`,
                prompt: promptCandidate.replace(/^Generate a high quality visual image:\s*/i, ""),
                timestamp: msgTime,
                sessionId: session.id,
                sessionTitle: session.title || "Chat Creation",
              });
            });
          }

          // 2. AI Generated Videos
          if (msg.generatedVideos && msg.generatedVideos.length > 0) {
            msg.generatedVideos.forEach((vidUrl, vidIdx) => {
              if (!vidUrl) return;
              const promptCandidate =
                msgIdx > 0 && session.messages[msgIdx - 1]?.role === "user"
                  ? session.messages[msgIdx - 1].content
                  : "AI Generated Video";

              items.push({
                id: `gen-vid-${session.id}-${msg.id || msgIdx}-${vidIdx}`,
                url: vidUrl,
                type: "video",
                source: "generated",
                title: `Video Creation #${items.length + 1}`,
                prompt: promptCandidate,
                timestamp: msgTime,
                sessionId: session.id,
                sessionTitle: session.title || "Video Studio",
              });
            });
          }

          // 3. AI Generated Audios / Music
          if (msg.generatedAudios && msg.generatedAudios.length > 0) {
            msg.generatedAudios.forEach((audioUrl, audioIdx) => {
              if (!audioUrl) return;
              items.push({
                id: `gen-aud-${session.id}-${msg.id || msgIdx}-${audioIdx}`,
                url: audioUrl,
                type: "audio",
                source: "generated",
                title: `Audio Track #${items.length + 1}`,
                prompt: "Adi AI Music Engine Track",
                timestamp: msgTime,
                sessionId: session.id,
                sessionTitle: session.title || "Music Studio",
              });
            });
          }

          // 4. User Uploaded Attachments & Media
          if (msg.attachments && msg.attachments.length > 0) {
            msg.attachments.forEach((attUrl, attIdx) => {
              if (!attUrl) return;
              const matchedMeta = msg.mediaItems?.find(
                (m) => m.downloadURL === attUrl || (m.mediaId && attUrl.includes(m.mediaId))
              );
              const metaMime = (matchedMeta?.mimeType || "").toLowerCase();
              const isImg =
                matchedMeta?.type === "image" ||
                metaMime.startsWith("image/") ||
                attUrl.startsWith("idb-img:") ||
                attUrl.startsWith("data:image/") ||
                attUrl.match(/\.(jpeg|jpg|gif|png|webp|svg)(\?.*)?$/i);
              const isVid =
                matchedMeta?.type === "video" ||
                metaMime.startsWith("video/") ||
                attUrl.startsWith("data:video/") ||
                attUrl.match(/\.(mp4|webm|ogg|mov)(\?.*)?$/i);
              const isAud =
                matchedMeta?.type === "audio" ||
                metaMime.startsWith("audio/") ||
                attUrl.startsWith("data:audio/") ||
                attUrl.match(/\.(mp3|wav|ogg|m4a)(\?.*)?$/i);

              let type: "image" | "video" | "audio" | "file" = "file";
              if (isImg) type = "image";
              else if (isVid) type = "video";
              else if (isAud) type = "audio";

              let name = matchedMeta?.fileName || `Upload_${type}_${attIdx + 1}`;
              if (attUrl.includes("fileName=")) {
                try {
                  const params = new URLSearchParams(attUrl.split("?")[1]);
                  name = params.get("fileName") || name;
                } catch {}
              }

              items.push({
                id: `upload-${session.id}-${msg.id || msgIdx}-${attIdx}`,
                url: attUrl,
                type,
                source: "uploaded",
                title: name,
                prompt: msg.content || "Uploaded by User",
                timestamp: msgTime,
                sessionId: session.id,
                sessionTitle: session.title || "Uploaded Media",
                size: matchedMeta?.size,
              });
            });
          }
        });
      });
    }

    // Add persisted server vault items (images, videos, audio, large files) for signed-in users
    if (isSignedIn && serverItems.length > 0) {
      for (const sItem of serverItems) {
        if (!sItem.url) continue;
        items.push(sItem);
      }
    }

    return items;
  }, [isOpen, sessions, serverItems, isSignedIn]);

  // Second pass: deduplicate strictly by canonical SHA-256 content identity,
  // preferring `generated` entries over `uploaded` entries when both share the same hash.
  const [allGalleryItems, setAllGalleryItems] = useState<GalleryItem[]>([]);
  useEffect(() => {
    if (!isOpen) {
      setAllGalleryItems([]);
      return;
    }
    let active = true;
    const orderedCandidates = [...candidateGalleryItems].sort((a, b) => {
      if (a.source !== b.source) return a.source === "generated" ? -1 : 1;
      // Prefer session entries (which have sessionId) over vault-only duplicates
      if (Boolean(a.sessionId) !== Boolean(b.sessionId)) return a.sessionId ? -1 : 1;
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    });

    (async () => {
      const seenIdentities = new Set<string>();
      const unique: GalleryItem[] = [];
      for (const item of orderedCandidates) {
        const identity = await resolveMediaIdentity(item.url);
        if (seenIdentities.has(identity)) continue;
        seenIdentities.add(identity);
        unique.push(item);
      }
      // Restore newest-first display sort order
      unique.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      if (active) setAllGalleryItems(unique);
    })();

    return () => {
      active = false;
    };
  }, [isOpen, candidateGalleryItems]);

  // Single-pass tab counts to avoid repeated array filtering on mobile renders
  const categoryCounts = useMemo(() => {
    let generatedImages = 0;
    let images = 0;
    let videos = 0;
    let audio = 0;
    let files = 0;
    for (const item of allGalleryItems) {
      if (item.type === "image") {
        images++;
        if (item.source === "generated") generatedImages++;
      } else if (item.type === "video") {
        videos++;
      } else if (item.type === "audio") {
        audio++;
      } else {
        files++;
      }
    }
    return {
      all: allGalleryItems.length,
      generatedImages,
      images,
      videos,
      audio,
      files,
    };
  }, [allGalleryItems]);

  // Filter items
  const filteredItems = useMemo(() => {
    return allGalleryItems.filter((item) => {
      if (activeFilter === "images" && item.type !== "image") return false;
      if (activeFilter === "generated" && item.source !== "generated") return false;
      if (activeFilter === "videos" && item.type !== "video") return false;
      if (activeFilter === "audio" && item.type !== "audio") return false;
      if (activeFilter === "files" && item.type !== "file") return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesTitle = item.title.toLowerCase().includes(q);
        const matchesPrompt = item.prompt && item.prompt.toLowerCase().includes(q);
        const matchesSession = item.sessionTitle.toLowerCase().includes(q);
        return matchesTitle || matchesPrompt || matchesSession;
      }
      return true;
    });
  }, [allGalleryItems, activeFilter, searchQuery]);

  const handleCopyUrl = async (item: GalleryItem) => {
    try {
      const target = item.url.startsWith("/") ? resolveApiUrl(item.url) : item.url;
      await navigator.clipboard.writeText(target);
      setIsCopied(item.id);
      setTimeout(() => setIsCopied(null), 2000);
    } catch {}
  };

  const handleDownload = async (item: GalleryItem) => {
    if (item.url.startsWith("/api/files/") && auth?.currentUser && !auth.currentUser.isAnonymous) {
      try {
        const token = await auth.currentUser.getIdToken();
        const res = await apiFetch(item.url, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = objUrl;
        a.download = item.title || "download";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
        return;
      } catch {}
    }

    const resolved = await resolveMediaUrl(item.url, { thumbnail: false });
    const href = resolved || (item.url.startsWith("/") ? resolveApiUrl(item.url) : item.url);
    const hasExt = /\.[a-z0-9]{2,5}$/i.test(item.title);
    const fallbackExt =
      item.type === "image" ? ".webp" : item.type === "video" ? ".mp4" : item.type === "audio" ? ".mp3" : "";
    const a = document.createElement("a");
    a.href = href;
    a.download = hasExt ? item.title.replace(/\s+/g, "_") : `${item.title.replace(/\s+/g, "_")}${fallbackExt}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.2 }}
        className={`fixed inset-0 z-[130] flex flex-col w-full h-[100dvh] overflow-hidden select-none ${
          isDarkMode ? "bg-[#090b10] text-gray-100" : "bg-[#f8fafc] text-gray-900"
        }`}
      >
        {/* Top Header */}
        <header
          className={`h-16 px-4 sm:px-6 border-b flex items-center justify-between shrink-0 z-20 ${
            isDarkMode
              ? "bg-[#0d1017]/95 border-white/10 backdrop-blur-md"
              : "bg-white/95 border-gray-200 backdrop-blur-md"
          }`}
        >
          {/* Left: Branding & Gallery Avatar */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-rose-500 via-pink-600 to-amber-400 p-0.5 flex items-center justify-center shadow-lg shadow-pink-500/20 shrink-0">
              <div className="w-full h-full rounded-[14px] bg-[#0d1017] flex items-center justify-center">
                <ImageIcon className="w-5 h-5 text-pink-400" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight bg-gradient-to-r from-pink-400 via-purple-300 to-indigo-400 bg-clip-text text-transparent">
                  Adi AI Gallery
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider bg-pink-500/15 text-pink-400 border border-pink-500/25">
                  Media Vault
                </span>
              </div>
              <p className="text-[11px] text-gray-400 hidden sm:block">
                All generated artwork, uploaded photos, videos, and music clips stored in Adi AI
              </p>
            </div>
          </div>

          {/* Right: Search & Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="relative hidden md:block w-64">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search media by prompt or title..."
                className={`w-full pl-8 pr-3 py-1.5 rounded-xl border text-xs outline-none focus:ring-1 focus:ring-pink-500 ${
                  isDarkMode
                    ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500"
                    : "bg-gray-100 border-gray-200 text-gray-900 placeholder:text-gray-400"
                }`}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white text-xs"
                >
                  ✕
                </button>
              )}
            </div>

            <span className="text-xs font-semibold px-2.5 py-1 rounded-xl bg-pink-500/10 text-pink-400 border border-pink-500/20">
              {allGalleryItems.length} items
            </span>

            <button
              onClick={onClose}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                isDarkMode
                  ? "border-white/10 hover:bg-white/10 text-gray-400 hover:text-white"
                  : "border-gray-200 hover:bg-gray-100 text-gray-500 hover:text-gray-900"
              }`}
              title="Close Gallery (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Filters Toolbar */}
        <div
          className={`px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${
            isDarkMode ? "bg-[#0b0d14] border-white/5" : "bg-gray-50 border-gray-100"
          }`}
        >
          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {[
              { id: "all", label: `All Media (${categoryCounts.all})`, icon: Layers },
              { id: "generated", label: `AI Artwork (${categoryCounts.generatedImages})`, icon: Sparkles },
              { id: "images", label: `Photos & Images (${categoryCounts.images})`, icon: ImageIcon },
              { id: "videos", label: `Videos (${categoryCounts.videos})`, icon: Video },
              { id: "audio", label: `Music & Audio (${categoryCounts.audio})`, icon: Music },
              { id: "files", label: `Files (${categoryCounts.files})`, icon: FileText },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveFilter(tab.id as any)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? "bg-gradient-to-r from-pink-600 to-rose-600 text-white shadow-md shadow-pink-600/20"
                      : isDarkMode
                      ? "bg-white/5 hover:bg-white/10 text-gray-400 hover:text-gray-200 border border-white/5"
                      : "bg-white hover:bg-gray-100 text-gray-600 hover:text-gray-900 border border-gray-200"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
            {isSignedIn && (
              <button
                type="button"
                onClick={() => void loadPersistedVault()}
                disabled={vaultLoading}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  isDarkMode
                    ? "bg-white/5 hover:bg-white/10 text-gray-300 border border-white/5"
                    : "bg-white hover:bg-gray-100 text-gray-700 border border-gray-200"
                }`}
                title="Refresh saved media from cloud vault"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${vaultLoading ? "animate-spin" : ""}`} />
                <span>Sync</span>
              </button>
            )}
          </div>

          {/* Signed-out privacy notice */}
          {!isSignedIn && (
            <div className={`w-full rounded-xl border px-3.5 py-2 text-xs flex items-center gap-2 ${
              isDarkMode
                ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                : "border-amber-300 bg-amber-50 text-amber-900"
            }`}>
              <Info className="w-4 h-4 shrink-0" />
              <span>Sign in to save images, videos, music, and files across reloads. Nothing is stored while signed out.</span>
            </div>
          )}

          {/* Mobile search bar */}
          <div className="block md:hidden w-full pt-1">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search media..."
              className={`w-full px-3 py-1.5 rounded-xl border text-xs outline-none ${
                isDarkMode ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-200 text-gray-900"
              }`}
            />
          </div>
        </div>

        {/* Separated Supabase Cloud & Browser Storage Status Bars */}
        <div
          className={`px-4 sm:px-6 py-2 border-b flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 relative ${
            isDarkMode ? "bg-[#090b10] border-white/5" : "bg-white border-gray-100"
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center gap-2.5 md:gap-5 min-w-0 w-full xl:flex-1">
            {/* Supabase Cloud Meter */}
            <div className="flex-1 min-w-[200px] max-w-sm flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className={`flex items-center gap-1 font-semibold ${isDarkMode ? "text-gray-200" : "text-gray-900"}`}>
                  <Cloud className="w-3 h-3 text-pink-500" />
                  Supabase Cloud:
                </span>
                {stats.cloudApiOk ? (
                  <span className={`font-bold tabular-nums ${isDarkMode ? "text-gray-100" : "text-gray-900"}`}>
                    {formatFileSize(stats.cloudMediaBytes)} / {formatFileSize(stats.cloudMediaQuotaBytes)}{" "}
                    <span className={`font-mono ${
                      stats.status === "critical"
                        ? isDarkMode ? "text-rose-400" : "text-rose-600"
                        : stats.status === "warning"
                        ? isDarkMode ? "text-amber-400" : "text-amber-600"
                        : isDarkMode ? "text-emerald-400" : "text-emerald-700"
                    }`}>
                      ({stats.isOverQuota ? `${stats.rawPercent}%` : `${stats.cloudMediaPercent}%`})
                    </span>
                  </span>
                ) : (
                  <span className={`font-semibold ${isDarkMode ? "text-amber-400" : "text-amber-700"}`} title={stats.cloudError || "Cloud API unavailable"}>
                    {statsLoading ? "Checking..." : "Unavailable"}
                  </span>
                )}
              </div>
              <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDarkMode ? "bg-white/10" : "bg-gray-200"}`}>
                <div
                  className={`h-full transition-all duration-300 rounded-full ${
                    !stats.cloudApiOk
                      ? "bg-amber-500/40"
                      : stats.status === "critical"
                      ? "bg-rose-500"
                      : stats.status === "warning"
                      ? "bg-amber-400"
                      : "bg-gradient-to-r from-pink-500 to-rose-500"
                  }`}
                  style={{ width: `${stats.cloudApiOk && stats.cloudMediaBytes > 0 ? Math.max(2, Math.min(100, stats.cloudMediaPercent)) : 0}%` }}
                />
              </div>
            </div>

            {/* Browser Storage Meter (Estimate) */}
            <div className="flex-1 min-w-[200px] max-w-sm flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className={`flex items-center gap-1 font-semibold ${isDarkMode ? "text-gray-200" : "text-gray-900"}`}>
                  <HardDrive className="w-3 h-3 text-indigo-400" />
                  Browser Storage{stats.browserTotalIsEstimate ? " (est.)" : ""}:
                </span>
                <span className={`font-bold tabular-nums ${isDarkMode ? "text-gray-100" : "text-gray-900"}`}>
                  {formatFileSize(stats.effectiveBrowserTotalBytes)}
                  {stats.browserEstimateQuotaBytes > 0 ? ` / ${formatFileSize(stats.browserEstimateQuotaBytes)}` : ""}
                </span>
              </div>
              <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDarkMode ? "bg-white/10" : "bg-gray-200"}`}>
                <div
                  className="h-full transition-all duration-300 rounded-full bg-gradient-to-r from-indigo-500 to-sky-400"
                  style={{
                    width: `${
                      stats.browserEstimateQuotaBytes > 0 && stats.effectiveBrowserTotalBytes > 0
                        ? Math.max(2, Math.min(100, (stats.effectiveBrowserTotalBytes / stats.browserEstimateQuotaBytes) * 100))
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className={`text-[9px] flex items-center gap-2 ${isDarkMode ? "text-gray-400" : "text-gray-600"}`}>
                <span>Media cache: {formatFileSize(stats.mediaStoreBytes)}</span>
                <span>·</span>
                <span>SW cache: {formatFileSize(stats.cacheStorageTotalBytes)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            {cleanupMessage && (
              <span className={`text-[11px] font-medium px-2.5 py-1 rounded-lg border ${
                isDarkMode
                  ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                  : "text-emerald-700 bg-emerald-50 border-emerald-200"
              }`}>
                {cleanupMessage}
              </span>
            )}

            <div className="hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-lg bg-pink-500/10 text-pink-500 border border-pink-500/20 text-[10px] font-bold">
              <Zap className="w-3 h-3" />
              <span>
                {stats.savedBytesViaCompression > 0
                  ? `Saved ${formatFileSize(stats.savedBytesViaCompression)}`
                  : "WebP Auto-Optimize"}
              </span>
            </div>

            <button
              onClick={handleCleanCache}
              disabled={isCleaning}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                isDarkMode
                  ? "bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10"
                  : "bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200"
              }`}
              title="Deduplicate media, expire temporary cache, and clear obsolete SW caches while keeping unsynced & session media safe"
            >
              <RefreshCw className={`w-3 h-3 ${isCleaning ? "animate-spin text-pink-400" : ""}`} />
              <span>{isCleaning ? "Cleaning..." : "Clean Cache"}</span>
            </button>

            <button
              onClick={() => setShowStorageBreakdown(!showStorageBreakdown)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-400 border border-indigo-500/30 text-[11px] font-bold transition-all cursor-pointer"
            >
              <Info className="w-3 h-3" />
              <span>Storage Diagnostics</span>
            </button>
          </div>

          <AnimatePresence>
            {showStorageBreakdown && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                className={`absolute top-full left-4 sm:left-auto sm:right-6 mt-2 w-[calc(100%-2rem)] sm:w-[27rem] max-h-[75vh] overflow-y-auto custom-scrollbar rounded-2xl p-4 shadow-2xl z-50 border backdrop-blur-xl ${
                  isDarkMode ? "bg-[#111420]/98 border-white/10 text-white" : "bg-white/98 border-gray-200 text-gray-900"
                }`}
              >
                <div className={`flex items-center justify-between pb-3 mb-3 border-b ${isDarkMode ? "border-white/10" : "border-gray-200"}`}>
                  <div>
                    <div className="flex items-center gap-2">
                      <HardDrive className="w-4 h-4 text-indigo-400" />
                      <h4 className="text-xs font-bold tracking-tight">Storage Diagnostics</h4>
                    </div>
                    <p className={`text-[10px] mt-0.5 ${isDarkMode ? "text-gray-400" : "text-gray-500"}`}>
                      Last audit: {stats.browserAudit?.auditedAt ? new Date(stats.browserAudit.auditedAt).toLocaleTimeString() : "Not run yet"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void refreshStats(true)}
                      disabled={statsLoading}
                      className={`p-1.5 rounded-lg cursor-pointer ${isDarkMode ? "hover:bg-white/10 text-gray-300" : "hover:bg-gray-100 text-gray-700"}`}
                      title="Re-run full storage audit"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${statsLoading ? "animate-spin" : ""}`} />
                    </button>
                    <button
                      onClick={() => setShowStorageBreakdown(false)}
                      className={`p-1.5 rounded-lg cursor-pointer ${isDarkMode ? "hover:bg-white/10 text-gray-400 hover:text-white" : "hover:bg-gray-100 text-gray-500 hover:text-gray-900"}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-3 text-[11px]">
                  <div className={`p-2.5 rounded-xl border space-y-1 ${isDarkMode ? "bg-indigo-500/10 border-indigo-500/20" : "bg-indigo-50 border-indigo-200"}`}>
                    <div className="flex items-center justify-between font-bold text-indigo-400 mb-1">
                      <span className="flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5" />
                        A. Browser Storage (Local)
                      </span>
                      <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-500/20">
                        {stats.browserTotalIsEstimate ? "Estimate" : "Exact"}
                      </span>
                    </div>
                    <div className="text-[10px] flex justify-between">
                      <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>media_cache Blobs (Exact):</span>
                      <span className="font-semibold tabular-nums">{formatFileSize(stats.mediaBlobBytes)}</span>
                    </div>
                    <div className="text-[10px] flex justify-between">
                      <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>media_cache Thumbnails (Exact):</span>
                      <span className="font-semibold tabular-nums">{formatFileSize(stats.mediaThumbnailBytes)}</span>
                    </div>
                    <div className="text-[10px] flex justify-between">
                      <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>sessions Store (Est.):</span>
                      <span className="font-semibold tabular-nums">{formatFileSize(stats.sessionsStoreBytes)}</span>
                    </div>
                    <div className="text-[10px] flex justify-between">
                      <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Legacy images_cache:</span>
                      <span className="font-semibold tabular-nums">{formatFileSize(stats.imagesStoreBytes)}</span>
                    </div>
                    <div className="text-[10px] flex justify-between">
                      <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>All IndexedDB Databases:</span>
                      <span className="font-semibold tabular-nums">{formatFileSize(stats.browserAudit?.indexedDbTotalBytes ?? stats.totalIdbBytes)}</span>
                    </div>
                    <div className="text-[10px] flex justify-between">
                      <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Cache Storage / SW Buckets:</span>
                      <span className="font-semibold tabular-nums">{formatFileSize(stats.cacheStorageTotalBytes)}</span>
                    </div>
                    <div className="text-[10px] flex justify-between">
                      <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>localStorage (Est.):</span>
                      <span className="font-semibold tabular-nums">{formatFileSize(stats.localStorageBytes)}</span>
                    </div>
                    {stats.otherEstimatedBytes > 0 && (
                      <div className="text-[10px] flex justify-between">
                        <span className={isDarkMode ? "text-amber-300" : "text-amber-700"}>Other Browser Overhead (Est.):</span>
                        <span className="font-semibold tabular-nums">{formatFileSize(stats.otherEstimatedBytes)}</span>
                      </div>
                    )}
                    <div className={`text-[10px] flex justify-between border-t pt-1 mt-1 font-bold ${isDarkMode ? "border-white/10" : "border-indigo-200"}`}>
                      <span>navigator.storage.estimate():</span>
                      <span className="tabular-nums">
                        {formatFileSize(stats.browserEstimateUsageBytes)} / {formatFileSize(stats.browserEstimateQuotaBytes)}
                      </span>
                    </div>
                  </div>

                  <div className={`p-2.5 rounded-xl border space-y-1 ${isDarkMode ? "bg-pink-500/10 border-pink-500/20" : "bg-pink-50 border-pink-200"}`}>
                    <div className="flex items-center justify-between font-bold text-pink-400 mb-1">
                      <span className="flex items-center gap-1.5">
                        <Cloud className="w-3.5 h-3.5" />
                        B. Supabase Cloud (Separate)
                      </span>
                      <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-pink-500/20">
                        {!stats.cloudApiOk
                          ? "Unavailable"
                          : stats.bucketVerified
                          ? "Bucket Verified"
                          : "Metadata Only"}
                      </span>
                    </div>
                    {!stats.cloudApiOk ? (
                      <div className={`text-[10px] p-2 rounded-lg border ${isDarkMode ? "bg-amber-500/10 border-amber-500/30 text-amber-200" : "bg-amber-50 border-amber-200 text-amber-900"}`}>
                        <div className="font-bold">Cloud stats unavailable</div>
                        <div className="opacity-90 mt-0.5">{stats.cloudError || "Unable to reach Supabase storage API. Showing no fabricated zero."}</div>
                      </div>
                    ) : (
                      <>
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>
                            {stats.actualBucketBytes !== null ? "Physical Bucket (adi-media):" : "Metadata Total (Unverified):"}
                          </span>
                          <span className="font-bold tabular-nums">{formatFileSize(stats.cloudMediaBytes)} / {formatFileSize(stats.cloudMediaQuotaBytes)}</span>
                        </div>
                        {stats.actualBucketBytes !== null && (
                          <div className="text-[10px] flex justify-between">
                            <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>media_assets Metadata ({stats.metadataCount}):</span>
                            <span className="font-semibold tabular-nums">{formatFileSize(stats.metadataBytes)}</span>
                          </div>
                        )}
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Images / Videos / Audio:</span>
                          <span className="font-semibold tabular-nums">
                            {stats.cloudByType.image.count} / {stats.cloudByType.video.count} / {stats.cloudByType.audio.count}
                          </span>
                        </div>
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Uploaded vs AI Generated:</span>
                          <span className="font-semibold tabular-nums">
                            {formatFileSize(stats.uploadedMediaBytes)} / {formatFileSize(stats.generatedMediaBytes)}
                          </span>
                        </div>
                        {stats.threeDMediaCount > 0 && (
                          <div className="text-[10px] flex justify-between">
                            <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>3D Models ({stats.threeDMediaCount}):</span>
                            <span className="font-semibold tabular-nums">{formatFileSize(stats.threeDMediaBytes)}</span>
                          </div>
                        )}
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>PostgreSQL Text (Est.):</span>
                          <span className="font-semibold tabular-nums">
                            {formatFileSize(stats.estimatedDbBytes)} ({stats.databaseSessionCount} chats, {stats.databaseMessageCount} msgs)
                          </span>
                        </div>
                        {stats.actualBucketBytes !== null && (
                          <div className="text-[10px] flex justify-between">
                            <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Orphaned / Missing DB / Deleted:</span>
                            <span className={`font-semibold tabular-nums ${
                              (stats.reconciliation.orphanedObjectCount || 0) > 0 || (stats.reconciliation.deletedObjectCount || 0) > 0
                                ? "text-amber-400"
                                : ""
                            }`}>
                              {stats.reconciliation.orphanedObjectCount ?? 0} / {stats.reconciliation.missingMetadataCount ?? 0} / {stats.reconciliation.deletedObjectCount ?? 0}
                            </span>
                          </div>
                        )}
                        {stats.bucketListingError && (
                          <div className="text-[10px] text-amber-400">
                            Bucket scan note: {stats.bucketListingError}
                          </div>
                        )}
                        {stats.duplicateRowsSkipped > 0 && (
                          <div className="text-[10px] flex justify-between text-amber-400">
                            <span>Duplicate media_assets skipped:</span>
                            <span className="font-bold">{stats.duplicateRowsSkipped}</span>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className={`p-2.5 rounded-xl border space-y-1 ${isDarkMode ? "bg-emerald-500/10 border-emerald-500/20" : "bg-emerald-50 border-emerald-200"}`}>
                    <div className="flex items-center justify-between font-bold text-emerald-400 mb-1">
                      <span className="flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        C. Storage Health
                      </span>
                      <span className="text-[9px] uppercase tracking-wider">
                        {stats.browserAudit?.health
                          ? `${formatFileSize(stats.browserAudit.health.cacheLimits.maxBytes)} / ${stats.browserAudit.health.cacheLimits.maxEntries} cap`
                          : "50 MB / 100 cap"}
                      </span>
                    </div>
                    {stats.browserAudit?.health ? (
                      <>
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Duplicates / Orphaned:</span>
                          <span className="font-semibold tabular-nums">
                            {stats.browserAudit.health.duplicateRecords} / {stats.browserAudit.health.orphanedRecords}
                          </span>
                        </div>
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Unsynced / Local-only (Protected):</span>
                          <span className="font-semibold tabular-nums">
                            {stats.browserAudit.health.unsyncedRecords} / {stats.browserAudit.health.localOnlyRecords}
                          </span>
                        </div>
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Failed Uploads / Expired Temp:</span>
                          <span className="font-semibold tabular-nums">
                            {stats.browserAudit.health.failedUploadRecords} / {stats.browserAudit.health.expiredTempRecords}
                          </span>
                        </div>
                        <div className="text-[10px] flex justify-between">
                          <span className={isDarkMode ? "text-gray-300" : "text-gray-700"}>Legacy Rows / Obsolete SW Caches:</span>
                          <span className="font-semibold tabular-nums">
                            {stats.browserAudit.health.legacyRecords} / {stats.browserAudit.health.obsoleteCachesCount}
                          </span>
                        </div>
                        {(stats.browserAudit.health.overByteLimit || stats.browserAudit.health.overEntryLimit) && (
                          <div className="text-[10px] text-amber-400 font-semibold pt-0.5">
                            Cache exceeds configured limit — run Clean Cache to trim synced entries safely.
                          </div>
                        )}
                        {stats.browserAudit.health.migrationErrors.length > 0 && (
                          <div className="text-[10px] text-amber-400 pt-0.5">
                            Migration notices ({stats.browserAudit.health.migrationErrors.length}): {stats.browserAudit.health.migrationErrors[0]}
                          </div>
                        )}
                        {stats.browserAudit.health.quotaErrors.length > 0 && (
                          <div className="text-[10px] text-rose-400 pt-0.5">
                            Quota alerts ({stats.browserAudit.health.quotaErrors.length}): {stats.browserAudit.health.quotaErrors[0]}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-[10px] opacity-80">Click refresh to run a full storage health check.</div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Gallery Visual Grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          {filteredItems.length === 0 ? (
            <div className="h-full min-h-[350px] flex flex-col items-center justify-center text-center p-6">
              <div className="w-16 h-16 rounded-3xl bg-pink-500/10 border border-pink-500/20 flex items-center justify-center mb-4 text-pink-400">
                <ImageIcon className="w-8 h-8 opacity-80" />
              </div>
              <h3 className="text-base font-bold mb-1">No media found</h3>
              <p className="text-xs text-gray-400 max-w-sm mb-4">
                {searchQuery
                  ? "No creations or uploads matched your search query."
                  : "Images and artwork generated in Adi AI or photos uploaded in your chats will automatically appear here."}
              </p>
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-pink-600 text-white hover:bg-pink-500 transition-colors"
                >
                  Clear Search
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 pb-12">
              {filteredItems.map((item) => (
                <div
                  key={item.id}
                  className={`group relative rounded-2xl overflow-hidden border cursor-pointer flex flex-col transition-transform duration-150 hover:scale-[1.02] hover:shadow-xl ${
                    isDarkMode
                      ? "bg-[#11131a] border-white/10 hover:border-pink-500/50"
                      : "bg-white border-gray-200 hover:border-pink-400 shadow-sm"
                  }`}
                  onClick={() => setSelectedItem(item)}
                >
                  {/* Media Preview Box */}
                  <div className="aspect-square w-full relative bg-black/40 overflow-hidden flex items-center justify-center">
                    <GalleryMediaPreview item={item} />

                    {/* Source Badge */}
                    <div className="absolute top-2 left-2 z-10 flex gap-1">
                      {item.source === "generated" ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-pink-600/90 text-white backdrop-blur-xs shadow-xs flex items-center gap-1">
                          <Sparkles className="w-2.5 h-2.5" /> AI
                        </span>
                      ) : (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-black/60 text-gray-300 backdrop-blur-xs shadow-xs">
                          Upload
                        </span>
                      )}
                    </div>

                    {/* Hover Quick Action Buttons */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-2.5 text-white">
                      <p className="text-[11px] font-semibold line-clamp-2 leading-tight drop-shadow-md">
                        {item.prompt || item.title}
                      </p>
                      <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-white/20">
                        <span className="text-[9px] text-gray-300 truncate max-w-[90px]">
                          {item.sessionTitle}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopyUrl(item);
                            }}
                            className="p-1 rounded-md bg-white/20 hover:bg-white/30 text-white transition-colors"
                            title="Copy Link"
                          >
                            {isCopied === item.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownload(item);
                            }}
                            className="p-1 rounded-md bg-white/20 hover:bg-white/30 text-white transition-colors"
                            title="Download"
                            aria-label={`Download ${item.title}`}
                          >
                            <Download className="w-3 h-3" />
                          </button>
                          {onDeleteItem && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setServerItems((prev) => prev.filter((s) => s.url !== item.url));
                                onDeleteItem(item);
                              }}
                              className="p-1 rounded-md bg-rose-500/70 hover:bg-rose-500 text-white transition-colors"
                              title="Delete"
                              aria-label={`Delete ${item.title}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card Bottom Meta */}
                  <div className="p-2.5">
                    <h4 className="text-xs font-semibold truncate leading-tight">
                      {item.title}
                    </h4>
                    <p className="text-[10px] text-gray-400 truncate mt-0.5">
                      {item.sessionTitle}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Lightbox / High-Res Inspection Modal */}
        <AnimatePresence>
          {selectedItem && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[140] bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-3 sm:p-6"
              onClick={() => {
                setSelectedItem(null);
                setIsZoomed(false);
              }}
            >
              <div
                className="relative max-w-5xl w-full max-h-[92vh] flex flex-col rounded-3xl overflow-hidden bg-[#0d1017] border border-white/10 shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Lightbox Header */}
                <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between shrink-0 bg-[#12141f]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-pink-500/20 text-pink-400 border border-pink-500/30">
                      {selectedItem.source === "generated" ? "AI Creation" : "Uploaded Media"}
                    </span>
                    <h3 className="text-sm font-bold truncate max-w-sm sm:max-w-md">
                      {selectedItem.title}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleCopyUrl(selectedItem)}
                      className="p-2 rounded-xl border border-white/10 hover:bg-white/10 text-gray-300 hover:text-white transition-colors"
                      title="Copy Link"
                    >
                      {isCopied === selectedItem.id ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                    <button
                      onClick={() => handleDownload(selectedItem)}
                      className="p-2 rounded-xl border border-white/10 hover:bg-white/10 text-gray-300 hover:text-white transition-colors"
                      title="Download"
                      aria-label={`Download ${selectedItem.title}`}
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    {onDeleteItem && (
                      <button
                        onClick={() => {
                          const target = selectedItem;
                          setServerItems((prev) => prev.filter((s) => s.url !== target.url));
                          setSelectedItem(null);
                          setIsZoomed(false);
                          onDeleteItem(target);
                        }}
                        className="p-2 rounded-xl border border-rose-500/30 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 transition-colors"
                        title="Delete"
                        aria-label={`Delete ${selectedItem.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                    {onUseInChat && selectedItem.type === "image" && (
                      <button
                        onClick={() => {
                          onUseInChat(selectedItem.url);
                          setSelectedItem(null);
                          onClose();
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-pink-600 hover:bg-pink-500 text-white shadow-md transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Use in Chat</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setSelectedItem(null);
                        setIsZoomed(false);
                      }}
                      className="p-2 rounded-xl border border-white/10 hover:bg-white/10 text-gray-300 hover:text-white transition-colors"
                      title="Close (Esc)"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Lightbox Media Viewport */}
                <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-black/50 min-h-[300px] max-h-[65vh]">
                  <GalleryLightboxMedia
                    item={selectedItem}
                    isZoomed={isZoomed}
                    onToggleZoom={() => setIsZoomed(!isZoomed)}
                  />
                </div>

                {/* Lightbox Footer Details */}
                <div className="px-5 py-3 border-t border-white/10 bg-[#12141f] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="text-gray-300 font-medium line-clamp-2">
                      <span className="text-pink-400 font-bold mr-1">Prompt:</span>
                      {selectedItem.prompt || "No prompt metadata"}
                    </p>
                    <p className="text-gray-500 text-[11px] mt-0.5">
                      Origin: <span className="text-gray-300 font-semibold">{selectedItem.sessionTitle}</span> • {new Date(selectedItem.timestamp).toLocaleString()}
                    </p>
                  </div>

                  {onOpenSession && selectedItem.sessionId && (
                    <button
                      onClick={() => {
                        onOpenSession(selectedItem.sessionId);
                        setSelectedItem(null);
                        onClose();
                      }}
                      className="flex items-center gap-1 text-xs font-semibold text-blue-400 hover:text-blue-300 transition-colors shrink-0"
                    >
                      <span>Jump to conversation</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </AnimatePresence>
  );
};
