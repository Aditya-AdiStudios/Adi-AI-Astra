import React, { useState, useMemo, useEffect } from "react";
import {
  X,
  FileText,
  FileCode,
  Image as ImageIcon,
  Video,
  Music,
  Download,
  Copy,
  Check,
  Code,
  ExternalLink,
  Search,
  Eye,
  FileArchive,
  Layers,
  FolderOpen,
  Terminal,
  FileSpreadsheet,
  FileJson,
  Sparkles,
  ArrowRight,
  Archive,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { SyntaxHighlighter, vscDarkPlus, vs } from "./CodeSyntaxHighlighter";
import JSZip from "jszip";
import { ChatSession, Message } from "../types";
import { FileArtifact } from "../types/artifact";
import { resolveApiUrl } from "../config/api";
import { resolveAuteAuthHeaders } from "../services/auteClient";
import { resolveMediaUrl } from "../services/mediaStorage";
import { downloadArtifact, getArtifactBlobAsync } from "../services/artifactService";
import { useResolvedMediaState } from "../hooks/useResolvedMediaUrl";

interface UploadedFilesModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: ChatSession | null;
  onEnterCodex?: () => void;
  isDarkMode?: boolean;
}

export interface ParsedWorkspaceFile {
  id: string;
  name: string;
  category: "code" | "document" | "data" | "media";
  type: string;
  url?: string;
  content?: string;
  language?: string;
  size?: number | string;
  lineCount?: number;
  source: "uploaded" | "generated" | "code_block";
  timestamp?: Date | number;
  artifact?: FileArtifact;
}

const WorkspaceBinaryPreview: React.FC<{
  file: ParsedWorkspaceFile;
  onDownload: (file: ParsedWorkspaceFile) => void;
}> = ({ file, onDownload }) => {
  const { url: resolvedUrl, loading, error, retry } = useResolvedMediaState(file.url);
  const src = resolvedUrl || (file.url?.startsWith("idb-") || file.url?.startsWith("/api/files/") ? "" : file.url || "");

  return (
    <div className="h-full flex flex-col items-center justify-center p-8 text-center">
      {file.category === "media" ? (
        file.type === "video" && src ? (
          <video controls src={src} className="max-w-md max-h-[50vh] rounded-xl mb-4 bg-black" />
        ) : file.type === "audio" && src ? (
          <audio controls src={src} className="w-full max-w-md mb-4" />
        ) : src ? (
          <div className="max-w-md max-h-[60vh] overflow-hidden rounded-2xl border border-white/10 shadow-2xl mb-4">
            <img src={src} alt={file.name} className="max-h-[50vh] object-contain" />
          </div>
        ) : (
          <div className="w-56 h-36 rounded-2xl border border-white/10 bg-white/5 flex flex-col items-center justify-center gap-2 mb-4">
            <ImageIcon className="w-7 h-7 text-gray-400" />
            {loading ? (
              <span className="text-[11px] text-gray-400">Loading preview...</span>
            ) : error ? (
              <button
                type="button"
                onClick={retry}
                className="text-xs px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              >
                Retry preview
              </button>
            ) : null}
          </div>
        )
      ) : (
        <div className="w-16 h-16 rounded-3xl bg-blue-500/10 text-blue-400 border border-blue-500/20 flex items-center justify-center mb-4">
          <FileText className="w-8 h-8" />
        </div>
      )}
      <h4 className="text-sm font-bold mb-2">{file.name}</h4>
      <p className="text-xs text-gray-400 mb-4">
        {file.source === "generated" ? "Generated binary file" : "Uploaded asset from chat"}
      </p>
      <button
        type="button"
        onClick={() => onDownload(file)}
        className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 text-white hover:bg-blue-500 transition-colors"
      >
        <Download className="w-4 h-4" />
        <span>Download File</span>
      </button>
    </div>
  );
};

export const UploadedFilesModal: React.FC<UploadedFilesModalProps> = ({
  isOpen,
  onClose,
  session,
  onEnterCodex,
  isDarkMode = true,
}) => {
  const [activeCategory, setActiveCategory] = useState<"all" | "code" | "document" | "data" | "media">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isZipping, setIsZipping] = useState(false);

  // Keyboard shortcut Esc
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  // Parse all files, media, code blocks, and artifacts from the active session (only when open)
  const parsedFiles: ParsedWorkspaceFile[] = useMemo(() => {
    if (!isOpen || !session || !session.messages) return [];

    const items: ParsedWorkspaceFile[] = [];
    const seenNames = new Set<string>();

    session.messages.forEach((msg: Message, msgIdx: number) => {
      const msgTime = msg.timestamp || session.createdAt || new Date();

      // 1. User Uploaded Attachments
      if (msg.attachments && msg.attachments.length > 0) {
        msg.attachments.forEach((att, attIdx) => {
          if (!att) return;

          const matchedMeta =
            msg.mediaItems?.find(
              (m) => m.downloadURL === att || (m.mediaId && att.includes(m.mediaId))
            ) || msg.mediaItems?.[attIdx];

          let displayName = matchedMeta?.fileName || `Uploaded_file_${msgIdx + 1}_${attIdx + 1}`;
          if (!matchedMeta?.fileName && att.includes("fileName=")) {
            try {
              const urlParams = new URLSearchParams(att.split("?")[1]);
              displayName = urlParams.get("fileName") || displayName;
            } catch {}
          } else if (!matchedMeta?.fileName && att.startsWith("data:") && att.includes(";name=")) {
            displayName = att.split(";name=")[1]?.split(";")[0] || displayName;
          }

          const extFromName = displayName.includes(".") ? displayName.split(".").pop()?.toLowerCase() || "" : "";
          const mimeLower = (matchedMeta?.mimeType || "").toLowerCase();

          const isImage =
            matchedMeta?.type === "image" ||
            mimeLower.startsWith("image/") ||
            att.startsWith("data:image/") ||
            /\.(jpeg|jpg|gif|png|webp|svg|bmp|heic|heif)(\?.*)?$/i.test(att) ||
            ["jpeg", "jpg", "gif", "png", "webp", "svg", "bmp", "heic", "heif"].includes(extFromName);
          const isVideo =
            matchedMeta?.type === "video" ||
            mimeLower.startsWith("video/") ||
            att.startsWith("data:video/") ||
            /\.(mp4|webm|ogg|mov|mkv)(\?.*)?$/i.test(att) ||
            ["mp4", "webm", "mov", "mkv"].includes(extFromName);
          const isAudio =
            matchedMeta?.type === "audio" ||
            mimeLower.startsWith("audio/") ||
            att.startsWith("data:audio/") ||
            /\.(mp3|wav|ogg|m4a|flac|aac)(\?.*)?$/i.test(att) ||
            ["mp3", "wav", "ogg", "m4a", "flac", "aac"].includes(extFromName);
          const isData = ["xlsx", "xls", "ods", "csv", "tsv", "json", "jsonl", "sql", "xml", "yaml", "yml"].includes(extFromName);
          const isCode = ["ts", "tsx", "js", "jsx", "mjs", "py", "java", "c", "cpp", "cs", "go", "rs", "rb", "php", "sh", "css", "scss", "html", "htm"].includes(extFromName);

          let cat: "code" | "document" | "data" | "media" = "document";
          let fileType = extFromName || "file";

          if (isImage || isVideo || isAudio) {
            cat = "media";
            fileType = isImage ? "image" : isVideo ? "video" : "audio";
          } else if (isData) {
            cat = "data";
          } else if (isCode) {
            cat = "code";
          } else if (att.includes(".pdf") || att.startsWith("data:application/pdf")) {
            cat = "document";
            fileType = "pdf";
          }

          if (seenNames.has(displayName)) {
            displayName = `${displayName}_${attIdx + 1}`;
          }
          seenNames.add(displayName);

          items.push({
            id: `att-${msg.id || msgIdx}-${attIdx}`,
            name: displayName,
            category: cat,
            type: fileType,
            url: att,
            source: "uploaded",
            timestamp: msgTime,
          });
        });
      }

      // 2. File Artifacts generated by Adi AI
      if (msg.artifacts && msg.artifacts.length > 0) {
        msg.artifacts.forEach((art, artIdx) => {
          const artName = art?.name || art?.title || "artifact";
          if (!artName) return;

          let cat: "code" | "document" | "data" | "media" = "code";
          const ext = artName.split(".").pop()?.toLowerCase() || "";
          if (["json", "jsonl", "csv", "tsv", "xlsx", "xls", "ods", "sql", "xml", "yaml", "yml"].includes(ext)) {
            cat = "data";
          } else if (["md", "txt", "pdf", "doc", "docx", "odt", "rtf", "epub", "pptx", "ppt", "odp", "srt", "vtt"].includes(ext)) {
            cat = "document";
          } else if (["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext)) {
            cat = "media";
          }

          let fileContent = art.content && !art.content.startsWith("__base64__:") ? art.content : "";
          if (art.files && art.files.length > 0) {
            fileContent = art.files.map((f) => `// File: ${f.path}\n${f.content || ""}`).join("\n\n");
          }

          const lines = fileContent ? fileContent.split("\n").length : undefined;

          items.push({
            id: `artifact-${msg.id || msgIdx}-${artIdx}`,
            name: artName,
            category: cat,
            type: ext || art.fileType || "file",
            url: art.signedDownloadUrl || art.downloadUrl,
            content: fileContent || undefined,
            language: art.language || ext,
            lineCount: lines,
            source: "generated",
            timestamp: msgTime,
            artifact: art,
          });
        });
      }

      // 3. Extracted Markdown Code Blocks from AI Assistant
      if (msg.role === "assistant" && msg.content) {
        const codeBlockRegex = /```([a-zA-Z0-9_\-+]*)\s*([\s\S]*?)```/g;
        let match;
        let blockCount = 0;

        while ((match = codeBlockRegex.exec(msg.content)) !== null) {
          blockCount++;
          const lang = (match[1] || "").toLowerCase().trim();
          const codeBody = match[2]?.trim();
          if (!codeBody || codeBody.length < 20) continue;

          // Skip JSON manifest blocks that are internal
          if (lang.includes("manifest") || lang === "adi-canvas") continue;

          let ext = "txt";
          let cat: "code" | "document" | "data" | "media" = "code";

          if (["ts", "tsx", "js", "jsx", "javascript", "typescript"].includes(lang)) {
            ext = lang.includes("x") ? (lang.includes("ts") ? "tsx" : "jsx") : lang.includes("ts") ? "ts" : "js";
            cat = "code";
          } else if (["python", "py"].includes(lang)) {
            ext = "py";
            cat = "code";
          } else if (["html", "css", "scss", "vue", "svelte"].includes(lang)) {
            ext = lang;
            cat = "code";
          } else if (["json", "sql", "yaml", "yml", "xml", "csv"].includes(lang)) {
            ext = lang;
            cat = "data";
          } else if (["markdown", "md", "document"].includes(lang)) {
            ext = "md";
            cat = "document";
          }

          // Try to detect filename from first line comment (e.g. // App.tsx or # script.py)
          const firstLine = codeBody.split("\n")[0] || "";
          let detectedName = `snippet_${msgIdx + 1}_${blockCount}.${ext}`;
          const commentMatch = firstLine.match(/(?:\/\/|#|\/\*|<!--)\s*([a-zA-Z0-9_\-\./]+\.[a-zA-Z0-9]+)/);
          if (commentMatch && commentMatch[1]) {
            detectedName = commentMatch[1].split("/").pop() || detectedName;
          }

          if (seenNames.has(detectedName)) {
            detectedName = `${detectedName.split(".")[0]}_${msgIdx + 1}.${ext}`;
          }
          seenNames.add(detectedName);

          const lines = codeBody.split("\n").length;

          items.push({
            id: `code-${msg.id || msgIdx}-${blockCount}`,
            name: detectedName,
            category: cat,
            type: ext,
            content: codeBody,
            language: ext,
            lineCount: lines,
            source: "code_block",
            timestamp: msgTime,
          });
        }
      }
    });

    return items;
  }, [isOpen, session]);

  // Set default selected file on load
  useEffect(() => {
    if (parsedFiles.length > 0 && !selectedFileId) {
      setSelectedFileId(parsedFiles[0].id);
    }
  }, [parsedFiles, selectedFileId]);

  // Filtered files
  const filteredFiles = useMemo(() => {
    return parsedFiles.filter((file) => {
      if (activeCategory !== "all" && file.category !== activeCategory) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = file.name.toLowerCase().includes(q);
        const matchesLang = file.language?.toLowerCase().includes(q);
        const matchesContent = file.content && file.content.toLowerCase().includes(q);
        return matchesName || matchesLang || matchesContent;
      }
      return true;
    });
  }, [parsedFiles, activeCategory, searchQuery]);

  const activeSelectedFile = useMemo(() => {
    return parsedFiles.find((f) => f.id === selectedFileId) || filteredFiles[0] || null;
  }, [parsedFiles, selectedFileId, filteredFiles]);

  const handleCopyFile = (file: ParsedWorkspaceFile) => {
    if (file.content) {
      navigator.clipboard.writeText(file.content);
    } else if (file.url) {
      navigator.clipboard.writeText(file.url);
    }
    setCopiedId(file.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDownloadFile = async (file: ParsedWorkspaceFile) => {
    try {
      if (file.artifact) {
        await downloadArtifact(file.artifact);
        return;
      }
      if (file.url) {
        let downloadHref = file.url;
        let revokeUrl: string | null = null;
        if (file.url.startsWith("idb-media:") || file.url.startsWith("idb-img:")) {
          downloadHref = (await resolveMediaUrl(file.url)) || "";
        } else if (file.url.startsWith("/api/files/") && !file.url.includes("token=")) {
          const headers = await resolveAuteAuthHeaders();
          const resp = await fetch(resolveApiUrl(file.url), { headers });
          if (resp.ok) {
            const blob = await resp.blob();
            revokeUrl = URL.createObjectURL(blob);
            downloadHref = revokeUrl;
          }
        } else if (file.url.startsWith("/api/")) {
          downloadHref = resolveApiUrl(file.url);
        }
        if (!downloadHref) return;
        const a = document.createElement("a");
        a.href = downloadHref;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (revokeUrl) URL.revokeObjectURL(revokeUrl);
      } else if (file.content) {
        const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      console.warn("Workspace download failed:", err);
    }
  };

  const handleDownloadZip = async () => {
    if (parsedFiles.length === 0 || isZipping) return;
    setIsZipping(true);

    try {
      const zip = new JSZip();
      const folderName = (session?.title || "Workspace_Files").replace(/[^a-zA-Z0-9_\-]/g, "_");
      const folder = zip.folder(folderName) || zip;

      for (const f of parsedFiles) {
        if (f.artifact) {
          const blob = await getArtifactBlobAsync(f.artifact);
          if (blob) {
            folder.file(f.name, blob);
            continue;
          }
        }
        if (f.content) {
          folder.file(f.name, f.content);
        } else if (f.url && f.url.startsWith("data:")) {
          const parts = f.url.split(",");
          const base64 = parts[1];
          folder.file(f.name, base64, { base64: true });
        } else if (f.url && (f.url.startsWith("idb-media:") || f.url.startsWith("idb-img:"))) {
          const resolved = await resolveMediaUrl(f.url);
          if (resolved) {
            const r = await fetch(resolved);
            if (r.ok) folder.file(f.name, await r.blob());
          }
        } else if (f.url && f.url.startsWith("/api/")) {
          const headers = f.url.startsWith("/api/files/") && !f.url.includes("token=")
            ? await resolveAuteAuthHeaders()
            : {};
          const r = await fetch(resolveApiUrl(f.url), { headers });
          if (r.ok) folder.file(f.name, await r.blob());
        }
      }

      const blob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${folderName}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.warn("Failed to generate zip:", err);
    } finally {
      setIsZipping(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, scale: 0.99 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.99 }}
        transition={{ duration: 0.2 }}
        className={`fixed inset-0 z-[125] flex flex-col w-full h-[100dvh] overflow-hidden select-none ${
          isDarkMode ? "bg-[#0b0d14] text-gray-100" : "bg-[#f8fafc] text-gray-900"
        }`}
      >
        {/* Full-Screen Workspace Top Bar */}
        <header
          className={`h-16 px-4 sm:px-6 border-b flex items-center justify-between shrink-0 z-20 ${
            isDarkMode
              ? "bg-[#0f121a]/95 border-white/10 backdrop-blur-md"
              : "bg-white/95 border-gray-200 backdrop-blur-md"
          }`}
        >
          {/* Left: Breadcrumbs & Drive Identity */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/20 shrink-0">
              <FolderOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight truncate">
                  Session Workspace Drive
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider bg-blue-500/15 text-blue-400 border border-blue-500/25">
                  Explorer
                </span>
              </div>
              <p className="text-[11px] text-gray-400 truncate max-w-sm sm:max-w-md">
                Files, source scripts & attachments from &ldquo;{session?.title || "Conversation"}&rdquo;
              </p>
            </div>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            {parsedFiles.length > 0 && (
              <button
                onClick={handleDownloadZip}
                disabled={isZipping}
                className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 border border-blue-500/30 transition-all cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{isZipping ? "Creating ZIP..." : "Download Workspace (.zip)"}</span>
              </button>
            )}

            {onEnterCodex && (
              <button
                onClick={() => {
                  onClose();
                  onEnterCodex();
                }}
                className="hidden md:flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-md shadow-blue-500/20 transition-all cursor-pointer"
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>Open in Codex IDE</span>
              </button>
            )}

            <button
              onClick={onClose}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                isDarkMode
                  ? "border-white/10 hover:bg-white/10 text-gray-400 hover:text-white"
                  : "border-gray-200 hover:bg-gray-100 text-gray-500 hover:text-gray-900"
              }`}
              title="Close Workspace (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Dual-Pane Modern Workspace Explorer */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden h-full">
          {/* ================================================================= */}
          {/* LEFT PANE: File Tree & Category Navigator                         */}
          {/* ================================================================= */}
          <div
            className={`lg:col-span-4 xl:col-span-4 h-full flex flex-col border-r overflow-hidden ${
              isDarkMode ? "border-white/10 bg-[#0d1017]" : "border-gray-200 bg-gray-50/70"
            }`}
          >
            {/* Search Box */}
            <div className="p-3 sm:p-4 border-b border-white/10 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter workspace files..."
                  className={`w-full pl-8 pr-3 py-1.5 rounded-xl border text-xs outline-none focus:ring-1 focus:ring-blue-500 ${
                    isDarkMode
                      ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500"
                      : "bg-white border-gray-200 text-gray-900 placeholder:text-gray-400"
                  }`}
                />
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-1 mt-3 overflow-x-auto no-scrollbar">
                {[
                  { id: "all", label: `All (${parsedFiles.length})` },
                  { id: "code", label: `Code (${parsedFiles.filter((f) => f.category === "code").length})` },
                  { id: "document", label: `Docs (${parsedFiles.filter((f) => f.category === "document").length})` },
                  { id: "data", label: `Data (${parsedFiles.filter((f) => f.category === "data").length})` },
                  { id: "media", label: `Media (${parsedFiles.filter((f) => f.category === "media").length})` },
                ].map((cat) => {
                  const isActive = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      onClick={() => setActiveCategory(cat.id as any)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap cursor-pointer ${
                        isActive
                          ? "bg-blue-600 text-white shadow-xs"
                          : isDarkMode
                          ? "text-gray-400 hover:text-white hover:bg-white/5"
                          : "text-gray-600 hover:text-gray-900 hover:bg-gray-200"
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Files List */}
            <div className="flex-1 overflow-y-auto p-2 sm:p-3 space-y-1 custom-scrollbar">
              {filteredFiles.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-500">
                  No workspace files found in this session.
                </div>
              ) : (
                filteredFiles.map((file) => {
                  const isSelected = activeSelectedFile?.id === file.id;
                  const ext = file.type.toUpperCase();

                  return (
                    <div
                      key={file.id}
                      onClick={() => setSelectedFileId(file.id)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3 group ${
                        isSelected
                          ? isDarkMode
                            ? "bg-blue-600/15 border-blue-500/60 shadow-md text-white"
                            : "bg-blue-50 border-blue-400 text-blue-900 shadow-xs"
                          : isDarkMode
                          ? "border-transparent hover:bg-white/5 text-gray-300"
                          : "border-transparent hover:bg-white text-gray-700"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Extension / Type Badge */}
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center text-[10px] font-black shrink-0 ${
                            file.category === "code"
                              ? "bg-blue-500/20 text-blue-400 border border-blue-500/30"
                              : file.category === "data"
                              ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                              : file.category === "document"
                              ? "bg-purple-500/20 text-purple-400 border border-purple-500/30"
                              : "bg-pink-500/20 text-pink-400 border border-pink-500/30"
                          }`}
                        >
                          {ext.slice(0, 3)}
                        </div>

                        <div className="min-w-0">
                          <h4 className="text-xs font-bold truncate leading-tight">
                            {file.name}
                          </h4>
                          <div className="flex items-center gap-2 text-[10px] text-gray-400 mt-0.5">
                            {file.lineCount !== undefined && (
                              <span>{file.lineCount} lines</span>
                            )}
                            <span className="capitalize">{file.source.replace("_", " ")}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0 opacity-70 group-hover:opacity-100">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopyFile(file);
                          }}
                          className="p-1 rounded-md hover:bg-white/10 text-gray-400 hover:text-white"
                          title="Copy file content"
                        >
                          {copiedId === file.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadFile(file);
                          }}
                          className="p-1 rounded-md hover:bg-white/10 text-gray-400 hover:text-white"
                          title="Download file"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* ================================================================= */}
          {/* RIGHT PANE: Code & Document Inspection Stage                     */}
          {/* ================================================================= */}
          <div
            className={`lg:col-span-8 xl:col-span-8 h-full flex flex-col overflow-hidden ${
              isDarkMode ? "bg-[#090b10]" : "bg-white"
            }`}
          >
            {activeSelectedFile ? (
              <div className="h-full flex flex-col overflow-hidden">
                {/* Active File Header Toolbar */}
                <div
                  className={`h-14 px-4 sm:px-6 border-b flex items-center justify-between shrink-0 ${
                    isDarkMode ? "border-white/10 bg-[#0d1017]" : "border-gray-200 bg-gray-50"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-400 border border-blue-500/25 uppercase">
                      {activeSelectedFile.type}
                    </span>
                    <h3 className="text-sm font-bold truncate max-w-sm">
                      {activeSelectedFile.name}
                    </h3>
                    {activeSelectedFile.lineCount !== undefined && (
                      <span className="text-xs text-gray-400 hidden sm:inline-block">
                        • {activeSelectedFile.lineCount} lines
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleCopyFile(activeSelectedFile)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                        isDarkMode
                          ? "border-white/10 hover:bg-white/10 text-gray-300 hover:text-white"
                          : "border-gray-200 hover:bg-gray-100 text-gray-700"
                      }`}
                    >
                      {copiedId === activeSelectedFile.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => handleDownloadFile(activeSelectedFile)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors shadow-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>

                {/* File Content / Code Viewer Stage */}
                <div className="flex-1 overflow-auto custom-scrollbar relative p-0">
                  {activeSelectedFile.content ? (
                    <div className="min-w-full text-xs font-mono">
                      <SyntaxHighlighter
                        language={activeSelectedFile.language || "text"}
                        style={isDarkMode ? vscDarkPlus : vs}
                        showLineNumbers={true}
                        wrapLines={activeSelectedFile.content.length < 50000}
                        customStyle={{
                          margin: 0,
                          padding: "16px",
                          background: "transparent",
                          fontSize: "12px",
                          lineHeight: "1.65",
                          minHeight: "100%",
                        }}
                      >
                        {activeSelectedFile.content}
                      </SyntaxHighlighter>
                    </div>
                  ) : activeSelectedFile.url || activeSelectedFile.artifact ? (
                    <WorkspaceBinaryPreview file={activeSelectedFile} onDownload={handleDownloadFile} />
                  ) : (
                    <div className="h-full flex items-center justify-center text-gray-500 text-xs">
                      No content available for this item.
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-8">
                <FileCode className="w-12 h-12 text-gray-600 mb-3" />
                <h3 className="text-sm font-bold text-gray-400">Select a file to inspect</h3>
                <p className="text-xs text-gray-500 max-w-xs mt-1">
                  Click on any script, document, or code block from the left panel to inspect its full contents.
                </p>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};
