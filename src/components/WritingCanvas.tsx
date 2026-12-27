import React, { useEffect, useMemo, useState, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { motion, useReducedMotion } from "motion/react";
import {
  FileText,
  Copy,
  Check,
  Download,
  Share2,
  Maximize2,
  Minimize2,
  X,
  Pencil,
  Save,
  RotateCcw,
  FileCode2,
} from "lucide-react";
import { SyntaxHighlighter, vscDarkPlus, vs } from "./CodeSyntaxHighlighter";
import {
  getWritingKindLabel,
  type WritingDocumentKind,
} from "../utils/writingIntent";
import {
  detectContentType,
  formatCodeLanguageLabel,
  safeMarkdownUrlTransform,
} from "../utils/contentTypeDetector";
import {
  copyRichDocument,
  markdownToStructuredPlainText,
} from "../utils/richClipboard";

export interface WritingCanvasProps {
  messageId: string;
  content: string;
  kind: WritingDocumentKind;
  title: string;
  /** Optional message link URL. When omitted, Share falls back to native share / clipboard. */
  shareUrl?: string;
  /** True when the user prefers expanded full-screen view on desktop. */
  isExpanded?: boolean;
  /** Active app theme. */
  isDarkMode?: boolean;
  onToggleExpand?: () => void;
  onClose: () => void;
  onSaveEdit: (messageId: string, editedText: string) => void;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

const DiagramSourceBlock: React.FC<{ source: string }> = ({ source }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  return (
    <div className="my-5 rounded-xl border border-gray-200 bg-gray-50 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-gray-200 bg-gray-100/80">
        <span className="text-xs font-semibold text-gray-700 tracking-wide">
          Diagram source
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? "Copied" : "Copy"}
          title={copied ? "Copied" : "Copy"}
          className="inline-flex items-center justify-center p-1.5 rounded-md text-gray-600 hover:text-gray-900 hover:bg-gray-200/80 transition-colors cursor-pointer"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-emerald-600" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
      <pre className="p-4 text-[13px] leading-relaxed font-mono text-gray-900 overflow-x-auto whitespace-pre">
        {source}
      </pre>
    </div>
  );
};

export const WritingCanvas: React.FC<WritingCanvasProps> = ({
  messageId,
  content,
  kind,
  title,
  shareUrl,
  isExpanded = false,
  isDarkMode = false,
  onToggleExpand,
  onClose,
  onSaveEdit,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [copiedFooter, setCopiedFooter] = useState(false);
  const [copiedHeader, setCopiedHeader] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [copiedBlockKey, setCopiedBlockKey] = useState<string | null>(null);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const downloadMenuRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [downloadMenuOpen]);

  // Sync local draft when switching to a different message or external save updates content
  useEffect(() => {
    setDraft(content);
    setIsEditing(false);
  }, [messageId, content]);

  // Close on Escape (or exit edit mode first)
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isEditing) {
          setDraft(content);
          setIsEditing(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isEditing, content, onClose]);

  const activeText = isEditing ? draft : content;
  const detectedInfo = useMemo(
    () => detectContentType(activeText, { hintLang: kind === "none" ? undefined : kind }),
    [activeText, kind]
  );
  const kindLabel = kind !== "none" ? getWritingKindLabel(kind) : detectedInfo.label;
  const charCount = activeText.length;

  const plainTextForCopy = useMemo(
    () => markdownToStructuredPlainText(activeText, { emailMode: kind === "email" }),
    [activeText, kind]
  );

  const handleCopy = useCallback(
    async (origin: "header" | "footer") => {
      const ok = await copyRichDocument(activeText, { emailMode: kind === "email" });
      if (ok) {
        if (origin === "header") {
          setCopiedHeader(true);
          window.setTimeout(() => setCopiedHeader(false), 2000);
        } else {
          setCopiedFooter(true);
          window.setTimeout(() => setCopiedFooter(false), 2000);
        }
        return;
      }
      try {
        await navigator.clipboard.writeText(plainTextForCopy);
        if (origin === "header") {
          setCopiedHeader(true);
          window.setTimeout(() => setCopiedHeader(false), 2000);
        } else {
          setCopiedFooter(true);
          window.setTimeout(() => setCopiedFooter(false), 2000);
        }
      } catch {}
    },
    [activeText, kind, plainTextForCopy]
  );

  const handleDownloadAs = useCallback(
    (format: "txt" | "md") => {
      setDownloadMenuOpen(false);
      const safeTitle =
        (title || detectedInfo.title || kindLabel || "document")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 60) || "document";
      const body = format === "txt" ? plainTextForCopy : activeText;
      const mime = format === "txt" ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8";
      const blob = new Blob([body], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeTitle}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [activeText, detectedInfo.title, kindLabel, plainTextForCopy, title]
  );

  const handleShare = useCallback(async () => {
    try {
      if (shareUrl) {
        await navigator.clipboard.writeText(shareUrl);
      } else if (typeof navigator.share === "function") {
        await navigator.share({ title: title || kindLabel, text: plainTextForCopy });
      } else {
        await navigator.clipboard.writeText(plainTextForCopy);
      }
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {}
  }, [shareUrl, title, kindLabel, plainTextForCopy]);

  const handleSave = useCallback(() => {
    onSaveEdit(messageId, draft);
    setIsEditing(false);
  }, [messageId, draft, onSaveEdit]);

  const handleCancelEdit = useCallback(() => {
    setDraft(content);
    setIsEditing(false);
  }, [content]);

  const markdownComponents = useMemo(
    () => ({
      h1: ({ children }: any) => (
        <h1 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[#0f172a] dark:text-[#f8fafc] leading-[1.26] mt-1 mb-4 first:mt-0">
          {children}
        </h1>
      ),
      h2: ({ children }: any) => (
        <h2 className="text-[18px] sm:text-[21px] font-semibold tracking-[-0.015em] text-[#0f172a] dark:text-[#f1f5f9] leading-[1.32] mt-6 mb-2.5">
          {children}
        </h2>
      ),
      h3: ({ children }: any) => (
        <h3 className="text-[16px] sm:text-[18px] font-semibold text-[#111827] dark:text-[#e2e8f0] leading-[1.38] mt-5 mb-2">
          {children}
        </h3>
      ),
      p: ({ children }: any) => (
        <p className="text-[15.5px] sm:text-[16.5px] leading-[1.7] text-[#18181b] dark:text-[#e4e4e7] mb-4 last:mb-0 break-words whitespace-pre-wrap">
          {children}
        </p>
      ),
      ul: ({ children, className }: any) => {
        const isTask = typeof className === "string" && className.includes("contains-task-list");
        return (
          <ul
            className={`${
              isTask ? "list-none pl-1" : "list-disc pl-6 marker:text-[#334155] dark:marker:text-[#94a3b8]"
            } mb-4 space-y-2 text-[15.5px] sm:text-[16px] leading-[1.68] text-[#18181b] dark:text-[#e4e4e7] [&_ul]:mt-1.5 [&_ul]:mb-1.5 [&_ol]:mt-1.5 [&_ol]:mb-1.5`}
          >
            {children}
          </ul>
        );
      },
      ol: ({ children }: any) => (
        <ol className="list-decimal pl-6 mb-4 space-y-2 text-[15.5px] sm:text-[16px] leading-[1.68] text-[#18181b] dark:text-[#e4e4e7] marker:text-[#334155] dark:marker:text-[#94a3b8] [&_ul]:mt-1.5 [&_ul]:mb-1.5 [&_ol]:mt-1.5 [&_ol]:mb-1.5">
          {children}
        </ol>
      ),
      li: ({ children, className }: any) => {
        const isTaskItem = typeof className === "string" && className.includes("task-list-item");
        return (
          <li className={`${isTaskItem ? "flex items-start gap-2.5 pl-0" : "pl-0.5"} text-[#18181b] dark:text-[#e4e4e7]`}>
            {children}
          </li>
        );
      },
      input: ({ type, checked }: any) =>
        type === "checkbox" ? (
          <input
            type="checkbox"
            checked={Boolean(checked)}
            readOnly
            aria-label={checked ? "Completed item" : "Incomplete item"}
            className="mt-[0.32em] h-4 w-4 shrink-0 rounded accent-blue-600 pointer-events-none"
          />
        ) : null,
      blockquote: ({ children }: any) => (
        <blockquote className="border-l-[3px] border-[#cbd5e1] dark:border-slate-600 pl-4 py-1 my-4 text-[#334155] dark:text-[#cbd5e1] bg-[#f8fafc] dark:bg-white/[0.04] rounded-r-lg italic">
          {children}
        </blockquote>
      ),
      a: ({ href, children }: any) => (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:text-blue-700 break-words"
        >
          {children}
        </a>
      ),
      hr: () => <hr className="my-5 border-[#e5e7eb] dark:border-white/10" />,
      strong: ({ children }: any) => (
        <strong className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{children}</strong>
      ),
      em: ({ children }: any) => <em className="italic text-[#27272a] dark:text-[#d4d4d8]">{children}</em>,
      table: ({ children }: any) => (
        <div className="my-5 w-full overflow-x-auto rounded-lg border border-gray-200 dark:border-white/10">
          <table className="w-full border-collapse text-left text-[14px] text-[#18181b] dark:text-[#e4e4e7]">
            {children}
          </table>
        </div>
      ),
      thead: ({ children }: any) => (
        <thead className="bg-gray-50 dark:bg-white/[0.06] border-b border-gray-200 dark:border-white/10">{children}</thead>
      ),
      th: ({ children }: any) => (
        <th className="px-3.5 py-2.5 font-semibold text-gray-900 dark:text-white whitespace-nowrap">
          {children}
        </th>
      ),
      td: ({ children }: any) => (
        <td className="px-3.5 py-2.5 border-t border-gray-100 dark:border-white/[0.06] align-top text-gray-800 dark:text-[#e4e4e7]">
          {children}
        </td>
      ),
      code: ({ inline, className, children, ...props }: any) => {
        const match = /language-([a-zA-Z0-9_+-]+)/.exec(className || "");
        const lang = (match?.[1] || "").toLowerCase();
        const codeStr = String(children || "").replace(/\n$/, "");

        if (inline || (!match && !codeStr.includes("\n"))) {
          return (
            <code
              className="px-1.5 py-0.5 rounded bg-gray-100 border border-gray-200 text-[0.9em] font-mono text-gray-900"
              {...props}
            >
              {children}
            </code>
          );
        }

        const isDiagram =
          ["mermaid", "diagram", "ascii", "art", "flowchart", "chart", "tree"].includes(lang) ||
          /[┌─│└├┤┼┬┴═║╔╗╚╝▼▲►◄→←↑↓╭╮╯╰╋━┃]/.test(codeStr);
        if (isDiagram) {
          return <DiagramSourceBlock source={codeStr} />;
        }

        const isRealCode =
          Boolean(lang) &&
          !["text", "txt", "plain", "plaintext", "prompt", "markdown", "md", "document", "writing", "email", "letter", "passage", "article", "plan", "none"].includes(lang);

        const blockKey = `${lang}-${codeStr.length}-${codeStr.slice(0, 24)}`;
        const isBlockCopied = copiedBlockKey === blockKey;

        return (
          <div className="my-5 rounded-xl border border-gray-200 bg-[#f8fafc] overflow-hidden">
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-gray-200 bg-gray-100/80">
              <span className="text-xs font-semibold tracking-wide text-gray-600">
                {formatCodeLanguageLabel(lang, codeStr)}
              </span>
              <button
                type="button"
                aria-label={isBlockCopied ? "Copied" : "Copy"}
                title={isBlockCopied ? "Copied" : "Copy"}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(codeStr);
                    setCopiedBlockKey(blockKey);
                    window.setTimeout(() => setCopiedBlockKey(null), 2000);
                  } catch {}
                }}
                className="inline-flex items-center justify-center p-1.5 rounded-md text-gray-600 hover:text-gray-900 hover:bg-gray-200/80 transition-colors cursor-pointer"
              >
                {isBlockCopied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="overflow-x-auto">
              {isRealCode ? (
                <SyntaxHighlighter
                  style={isDarkMode ? vscDarkPlus : vs}
                  language={lang}
                  PreTag="div"
                  showLineNumbers={true}
                  lineNumberStyle={{
                    minWidth: "2.5em",
                    paddingRight: "1em",
                    color: "#6b7280",
                    textAlign: "right",
                    userSelect: "none",
                  }}
                  customStyle={{
                    margin: 0,
                    padding: "1rem",
                    background: isDarkMode ? "#0b0d14" : "#f8fafc",
                    fontSize: "13.5px",
                    lineHeight: "1.6",
                    border: "none",
                  }}
                >
                  {codeStr}
                </SyntaxHighlighter>
              ) : (
                <pre className="m-0 p-4 text-[15px] leading-[1.68] font-sans text-[#0d0d0d] dark:text-[#e4e4e7] whitespace-pre-wrap break-words bg-[#f8fafc] dark:bg-[#0b0d14]">
                  {codeStr}
                </pre>
              )}
            </div>
          </div>
        );
      },
    }),
    [copiedBlockKey, isDarkMode]
  );

  const containerClasses = isExpanded
    ? "fixed inset-0 z-[130] flex items-center justify-center bg-black/45 p-0 sm:p-6"
    : "fixed inset-0 z-[125] lg:static lg:inset-auto lg:z-20 flex flex-col lg:h-full lg:w-[46vw] lg:min-w-[420px] lg:max-w-[760px] lg:shrink-0 lg:p-4 lg:pl-0";

  const panelClasses = isExpanded
    ? "w-full h-full max-w-5xl sm:rounded-[14px] bg-[#FFFFFF] dark:bg-[#141720] text-[#18181b] dark:text-[#e4e4e7] border border-gray-200 dark:border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.25)] flex flex-col overflow-hidden"
    : "w-full h-full lg:rounded-[14px] bg-[#FFFFFF] dark:bg-[#141720] text-[#18181b] dark:text-[#e4e4e7] border-0 lg:border border-gray-200 dark:border-white/10 shadow-none lg:shadow-[0_10px_36px_rgba(15,23,42,0.12)] flex flex-col overflow-hidden";

  return (
    <motion.aside
      role="region"
      aria-label={`${kindLabel} document: ${title}`}
      initial={prefersReducedMotion ? false : { opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={prefersReducedMotion ? undefined : { opacity: 0, x: 18 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={containerClasses}
      onClick={isExpanded ? onToggleExpand : undefined}
    >
      <div
        className={panelClasses}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 flex items-center justify-between gap-2 px-4 sm:px-5 py-3 bg-[#fafbfc] dark:bg-white/[0.03] border-b border-gray-200 dark:border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13px] font-semibold text-gray-700 dark:text-gray-200 shrink-0">
              {kindLabel}
            </span>
            {title && (
              <>
                <span className="text-gray-300 dark:text-white/20 shrink-0" aria-hidden="true">
                  ·
                </span>
                <h2 className="text-[14px] font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                  {title}
                </h2>
              </>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isEditing && (
              <>
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  aria-label="Cancel editing"
                  title="Cancel"
                  className="inline-flex items-center justify-center p-1.5 rounded-lg text-gray-600 hover:text-[#0d0d0d] hover:bg-gray-100 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  aria-label="Save document changes"
                  title="Save"
                  className="inline-flex items-center justify-center p-1.5 rounded-lg bg-[#0d0d0d] text-white hover:bg-gray-800 transition-colors cursor-pointer"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => handleCopy("header")}
              aria-label={copiedHeader ? "Copied" : "Copy"}
              title={copiedHeader ? "Copied" : "Copy"}
              className="p-1.5 rounded-lg text-gray-600 hover:text-[#0d0d0d] hover:bg-gray-100 transition-colors cursor-pointer"
            >
              {copiedHeader ? (
                <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={handleShare}
              aria-label={copiedShare ? "Shared" : "Share"}
              title={copiedShare ? "Shared" : "Share"}
              className="p-1.5 rounded-lg text-gray-600 hover:text-[#0d0d0d] hover:bg-gray-100 transition-colors cursor-pointer"
            >
              {copiedShare ? (
                <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
              ) : (
                <Share2 className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <div className="relative" ref={downloadMenuRef}>
              <button
                type="button"
                onClick={() => setDownloadMenuOpen((prev) => !prev)}
                aria-label="Download"
                aria-haspopup="menu"
                aria-expanded={downloadMenuOpen}
                title="Download"
                className="p-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:text-[#0d0d0d] dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
              </button>
              {downloadMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1.5 z-40 w-44 rounded-xl border border-gray-200 dark:border-white/10 bg-[#FFFFFF] dark:bg-[#1a1d28] shadow-[0_10px_30px_rgba(0,0,0,0.18)] p-1"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleDownloadAs("txt")}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-[#18181b] dark:text-[#f4f4f5] hover:bg-gray-100 dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-gray-500" />
                    <span>Download TXT</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleDownloadAs("md")}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-[#18181b] dark:text-[#f4f4f5] hover:bg-gray-100 dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-gray-500" />
                    <span>Download Markdown</span>
                  </button>
                </div>
              )}
            </div>

            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                aria-label="Edit"
                title="Edit"
                className="p-1.5 rounded-lg text-gray-600 hover:text-[#0d0d0d] hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <Pencil className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            {onToggleExpand && (
              <button
                type="button"
                onClick={onToggleExpand}
                aria-label={isExpanded ? "Collapse document panel" : "Expand document panel"}
                title={isExpanded ? "Collapse" : "Expand"}
                className="hidden lg:inline-flex p-1.5 rounded-lg text-gray-600 hover:text-[#111827] hover:bg-gray-100 transition-colors cursor-pointer"
              >
                {isExpanded ? (
                  <Minimize2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close document panel"
              title="Close"
              className="p-1.5 rounded-lg text-gray-600 hover:text-[#111827] hover:bg-gray-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable white paper body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden bg-[#FFFFFF] dark:bg-[#141720]">
          <div className="mx-auto w-full max-w-[70ch] px-5 py-6 sm:px-8 sm:py-8">
            {isEditing ? (
              <textarea
                aria-label="Edit document content"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={true}
                className="w-full min-h-[60vh] bg-[#FFFFFF] dark:bg-[#0f1118] text-[#18181b] dark:text-[#f4f4f5] text-[15.5px] sm:text-[16px] leading-[1.7] font-sans outline-none resize-none border border-gray-200 dark:border-white/10 rounded-lg p-4 focus:border-blue-500"
              />
            ) : (
              <article className="rich-doc-prose text-[15.5px] sm:text-[16.5px] leading-[1.7] text-[#18181b] dark:text-[#e4e4e7] break-words">
                <ReactMarkdown
                  urlTransform={safeMarkdownUrlTransform}
                  remarkPlugins={REMARK_PLUGINS}
                  rehypePlugins={REHYPE_PLUGINS}
                  components={markdownComponents}
                >
                  {activeText}
                </ReactMarkdown>
              </article>
            )}
          </div>
        </div>

        <footer className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-2.5 border-t border-gray-200 dark:border-white/[0.08] bg-gray-50/70 dark:bg-white/[0.03] text-xs text-gray-600 dark:text-gray-400">
          <span className="tabular-nums font-medium">
            {charCount.toLocaleString()} {charCount === 1 ? "character" : "characters"}
            {isEditing ? " · Unsaved edits" : ""}
          </span>
          <button
            type="button"
            onClick={() => handleCopy("footer")}
            aria-label={copiedFooter ? "Copied" : "Copy plain text"}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold text-gray-700 hover:bg-gray-200/70 transition-colors cursor-pointer"
          >
            {copiedFooter ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                <span className="text-emerald-700">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </footer>
      </div>
    </motion.aside>
  );
};

export default WritingCanvas;
