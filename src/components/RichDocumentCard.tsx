import React, { useMemo, useState, useRef, useEffect, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  FileText,
  Copy,
  Check,
  Share2,
  Download,
  Maximize2,
  Loader2,
  FileCode2,
} from "lucide-react";
import { SyntaxHighlighter, vscDarkPlus, vs } from "./CodeSyntaxHighlighter";
import {
  extractSectionText,
  formatCodeLanguageLabel,
  isLikelyAsciiDiagram,
  safeMarkdownUrlTransform,
  type DetectedRichContent,
} from "../utils/contentTypeDetector";
import {
  copyRichDocument,
  markdownToStructuredPlainText,
} from "../utils/richClipboard";

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

const NON_CODE_EMBEDDED_LANGS = new Set([
  "",
  "text",
  "txt",
  "plain",
  "plaintext",
  "prompt",
  "diagram",
  "mermaid",
  "ascii",
  "art",
  "flowchart",
  "chart",
  "tree",
  "markdown",
  "md",
  "document",
  "writing",
  "email",
  "letter",
  "passage",
  "article",
  "notes",
  "report",
  "documentation",
  "none",
]);

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return "";
}

export interface RichDocumentCardProps {
  detected: DetectedRichContent;
  rawText: string;
  isDarkMode?: boolean;
  isStreaming?: boolean;
  messageId: string;
  cursorNode?: React.ReactNode;
  onCopy: (text: string) => void;
  onShare: (text: string) => void;
  onExpand?: () => void;
  copiedValue?: string | null;
  sanitizeMathFn?: (text: string) => string;
  /** Optional override to show/hide Formatted badge (defaults to true for structured/markdown docs). */
  showFormattedBadge?: boolean;
}

export const RichDocumentCard: React.FC<RichDocumentCardProps> = ({
  detected,
  rawText,
  isDarkMode = false,
  isStreaming = false,
  messageId,
  cursorNode,
  onCopy,
  onShare,
  onExpand,
  copiedValue,
  sanitizeMathFn,
  showFormattedBadge = true,
}) => {
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [localCopied, setLocalCopied] = useState(false);
  const [copiedSectionKey, setCopiedSectionKey] = useState<string | null>(null);
  const [copiedEmbeddedKey, setCopiedEmbeddedKey] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const contentType = detected.contentType;
  const isMessageMode =
    contentType === "chat_message" ||
    contentType === "professional_message" ||
    contentType === "social_post";
  const isEmailMode = contentType === "email" && Boolean(detected.emailParts);
  const isArticleLike =
    contentType === "article" ||
    contentType === "essay" ||
    contentType === "report" ||
    contentType === "documentation";
  const isCopied = localCopied;

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDownloadMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [downloadMenuOpen]);

  const handleCopyAll = useCallback(async () => {
    const textToCopy = detected.content || rawText;
    const ok = await copyRichDocument(textToCopy, { emailMode: isEmailMode });
    if (!ok) {
      onCopy(markdownToStructuredPlainText(textToCopy, { emailMode: isEmailMode }));
    }
    setLocalCopied(true);
    window.setTimeout(() => setLocalCopied(false), 1800);
  }, [detected.content, rawText, isEmailMode, onCopy]);

  const handleShareAll = useCallback(() => {
    const textToShare = markdownToStructuredPlainText(detected.content || rawText, {
      emailMode: isEmailMode,
    });
    onShare(textToShare);
  }, [detected.content, rawText, isEmailMode, onShare]);

  const triggerFileDownload = useCallback(
    (format: "txt" | "md") => {
      setIsDownloading(true);
      setDownloadMenuOpen(false);
      try {
        const baseName = (detected.title || detected.label || "document")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48) || "document";
        const body =
          format === "txt"
            ? markdownToStructuredPlainText(detected.content || rawText, {
                emailMode: isEmailMode,
              })
            : (detected.content || rawText).trim();
        const mime =
          format === "txt"
            ? "text/plain;charset=utf-8"
            : "text/markdown;charset=utf-8";
        const blob = new Blob([body], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${baseName}.${format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } finally {
        window.setTimeout(() => setIsDownloading(false), 250);
      }
    },
    [detected.content, detected.label, detected.title, isEmailMode, rawText]
  );

  const handleCopySection = useCallback(
    async (headingText: string) => {
      const section = extractSectionText(detected.content, headingText);
      if (!section) return;
      const ok = await copyRichDocument(section);
      if (!ok) {
        onCopy(markdownToStructuredPlainText(section));
      }
      setCopiedSectionKey(headingText);
      window.setTimeout(() => setCopiedSectionKey(null), 1800);
    },
    [detected.content, onCopy]
  );

  const renderWithCursor = useCallback(
    (children: React.ReactNode, keyPrefix: string) => {
      if (!isStreaming) return children;
      return React.Children.map(children, (child, cIdx) => {
        if (typeof child === "string" && child.includes("⚆_⚆")) {
          const parts = child.split("⚆_⚆");
          return (
            <React.Fragment key={`${keyPrefix}-${cIdx}`}>
              {parts[0]}
              {cursorNode}
              {parts.slice(1).join("")}
            </React.Fragment>
          );
        }
        return child;
      });
    },
    [isStreaming, cursorNode]
  );

  const markdownComponents = useMemo(
    () => ({
      h1: ({ children }: any) => {
        const text = extractPlainText(children).trim();
        return (
          <h1
            className={`${
              isArticleLike
                ? "text-[22px] sm:text-[26px] font-bold tracking-[-0.025em] leading-[1.24] mt-1 mb-2.5"
                : "text-[20px] sm:text-[23px] font-bold tracking-[-0.02em] leading-[1.28] mt-1 mb-3.5"
            } text-[#0f172a] dark:text-[#f8fafc] first:mt-0 break-words`}
          >
            {renderWithCursor(children, `h1-${text.slice(0, 8)}`)}
          </h1>
        );
      },
      h2: ({ children }: any) => {
        const headingText = extractPlainText(children).trim();
        const isSectionCopied = copiedSectionKey === headingText;
        return (
          <div className="group/sec flex items-start justify-between gap-2 mt-6 mb-2.5 first:mt-0">
            <h2 className="text-[18px] sm:text-[20px] font-semibold tracking-[-0.015em] leading-[1.32] text-[#0f172a] dark:text-[#f1f5f9] break-words min-w-0">
              {renderWithCursor(children, `h2-${headingText.slice(0, 8)}`)}
            </h2>
            {!isStreaming && headingText && (
              <button
                type="button"
                onClick={() => handleCopySection(headingText)}
                title={isSectionCopied ? "Section copied" : "Copy section"}
                aria-label={`Copy section ${headingText}`}
                className="shrink-0 mt-0.5 p-1 rounded-md text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 opacity-0 group-hover/sec:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
              >
                {isSectionCopied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        );
      },
      h3: ({ children }: any) => {
        const headingText = extractPlainText(children).trim();
        const isSectionCopied = copiedSectionKey === headingText;
        return (
          <div className="group/sec flex items-start justify-between gap-2 mt-5 mb-2 first:mt-0">
            <h3 className="text-[16px] sm:text-[17.5px] font-semibold leading-[1.36] text-[#111827] dark:text-[#e2e8f0] break-words min-w-0">
              {renderWithCursor(children, `h3-${headingText.slice(0, 8)}`)}
            </h3>
            {!isStreaming && headingText && (
              <button
                type="button"
                onClick={() => handleCopySection(headingText)}
                title={isSectionCopied ? "Section copied" : "Copy section"}
                aria-label={`Copy section ${headingText}`}
                className="shrink-0 mt-0.5 p-1 rounded-md text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 opacity-0 group-hover/sec:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
              >
                {isSectionCopied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        );
      },
      h4: ({ children }: any) => (
        <h4 className="text-[15px] sm:text-[16px] font-semibold leading-[1.4] text-[#1e293b] dark:text-[#e2e8f0] mt-4 mb-1.5 break-words">
          {renderWithCursor(children, "h4")}
        </h4>
      ),
      p: ({ children }: any) => (
        <p
          className={`${
            isMessageMode ? "text-[15px] sm:text-[15.5px] mb-3" : "text-[15px] sm:text-[16px] mb-3.5 sm:mb-4"
          } last:mb-0 leading-[1.68] text-[#18181b] dark:text-[#e4e4e7] font-normal whitespace-pre-wrap break-words [overflow-wrap:anywhere]`}
        >
          {renderWithCursor(children, "p")}
        </p>
      ),
      ul: ({ children, className }: any) => {
        const isTaskList = typeof className === "string" && className.includes("contains-task-list");
        return (
          <ul
            className={`${
              isTaskList
                ? "list-none pl-1"
                : "list-disc pl-5 sm:pl-6 marker:text-[#334155] dark:marker:text-[#94a3b8]"
            } mb-4 last:mb-0 space-y-1.5 text-[15px] sm:text-[16px] leading-[1.65] text-[#18181b] dark:text-[#e4e4e7] [&_ul]:mt-1.5 [&_ul]:mb-1.5 [&_ol]:mt-1.5 [&_ol]:mb-1.5`}
          >
            {children}
          </ul>
        );
      },
      ol: ({ children }: any) => (
        <ol className="list-decimal pl-5 sm:pl-6 mb-4 last:mb-0 space-y-1.5 text-[15px] sm:text-[16px] leading-[1.65] text-[#18181b] dark:text-[#e4e4e7] marker:text-[#334155] dark:marker:text-[#94a3b8] [&_ul]:mt-1.5 [&_ul]:mb-1.5 [&_ol]:mt-1.5 [&_ol]:mb-1.5">
          {children}
        </ol>
      ),
      li: ({ children, className }: any) => {
        const isTaskItem = typeof className === "string" && className.includes("task-list-item");
        return (
          <li
            className={`${
              isTaskItem ? "flex items-start gap-2.5 pl-0" : "pl-0.5"
            } leading-[1.65] text-[#18181b] dark:text-[#e4e4e7] break-words [overflow-wrap:anywhere]`}
          >
            {renderWithCursor(children, "li")}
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
            className="mt-[0.3em] h-4 w-4 shrink-0 rounded border-[#cbd5e1] dark:border-white/25 accent-blue-600 pointer-events-none"
          />
        ) : null,
      strong: ({ children }: any) => (
        <strong className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
          {renderWithCursor(children, "strong")}
        </strong>
      ),
      em: ({ children }: any) => (
        <em className="italic text-[#27272a] dark:text-[#d4d4d8]">
          {renderWithCursor(children, "em")}
        </em>
      ),
      del: ({ children }: any) => (
        <del className="line-through text-[#64748b] dark:text-[#94a3b8]">{children}</del>
      ),
      blockquote: ({ children }: any) => (
        <blockquote className="my-4 pl-4 py-1.5 pr-3 border-l-[3px] border-[#cbd5e1] dark:border-slate-600 bg-[#f8fafc] dark:bg-white/[0.04] rounded-r-lg text-[#334155] dark:text-[#cbd5e1] italic">
          {children}
        </blockquote>
      ),
      hr: () => <hr className="my-5 border-[#e2e8f0] dark:border-white/10" />,
      a: ({ href, children }: any) => (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:text-blue-700 dark:hover:text-blue-300 break-words [overflow-wrap:anywhere]"
        >
          {children}
        </a>
      ),
      table: ({ children }: any) => (
        <div className="my-4 w-full max-w-full overflow-x-auto rounded-xl border border-[#e2e8f0] dark:border-white/10 custom-scrollbar">
          <table className="w-full min-w-[260px] text-left text-[13.5px] sm:text-[14px] border-collapse">
            {children}
          </table>
        </div>
      ),
      thead: ({ children }: any) => (
        <thead className="bg-[#f8fafc] dark:bg-white/[0.06]">{children}</thead>
      ),
      th: ({ children }: any) => (
        <th className="px-3 sm:px-3.5 py-2.5 border-b border-[#e2e8f0] dark:border-white/10 font-semibold text-[#0f172a] dark:text-[#f8fafc] whitespace-nowrap">
          {children}
        </th>
      ),
      td: ({ children }: any) => (
        <td className="px-3 sm:px-3.5 py-2.5 border-b border-[#f1f5f9] dark:border-white/[0.06] text-[#18181b] dark:text-[#e4e4e7] align-top break-words">
          {children}
        </td>
      ),
      pre: ({ children }: any) => <>{children}</>,
      code: ({ inline, className, children, ...codeProps }: any) => {
        const match = /language-([\w-]+)/.exec(className || "");
        const lang = (match?.[1] || "").toLowerCase();
        const rawCode = String(children || "").replace(/\n$/, "");
        const isInline = inline || (!match && !rawCode.includes("\n"));

        if (isInline) {
          return (
            <code className="rich-inline-code" {...codeProps}>
              {rawCode}
            </code>
          );
        }

        const isDiagram =
          ["diagram", "mermaid", "ascii", "art", "flowchart", "chart", "tree"].includes(lang) ||
          isLikelyAsciiDiagram(rawCode);
        const isRealCode = Boolean(lang) && !NON_CODE_EMBEDDED_LANGS.has(lang) && !isDiagram;
        const embedKey = `${lang}-${rawCode.length}-${rawCode.slice(0, 20)}`;
        const isEmbedCopied = copiedEmbeddedKey === embedKey;

        return (
          <div className="my-4 w-full max-w-full min-w-0 rounded-xl overflow-hidden border border-[#e2e8f0] dark:border-white/10 bg-[#f8fafc] dark:bg-[#0b0d14]">
            <div className="flex items-center justify-between px-3 py-1.5 bg-[#f1f5f9] dark:bg-white/[0.05] border-b border-[#e2e8f0] dark:border-white/10">
              <span className="text-[11px] font-medium tracking-wide text-[#475569] dark:text-[#94a3b8]">
                {isDiagram ? (lang === "mermaid" ? "Mermaid" : "Diagram") : formatCodeLanguageLabel(lang, rawCode)}
              </span>
              <button
                type="button"
                title={isEmbedCopied ? "Copied" : "Copy"}
                aria-label={isEmbedCopied ? "Copied" : "Copy snippet"}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(rawCode);
                  } catch {
                    onCopy(rawCode);
                  }
                  setCopiedEmbeddedKey(embedKey);
                  window.setTimeout(() => setCopiedEmbeddedKey(null), 1800);
                }}
                className="p-1 rounded-md text-[#64748b] hover:text-[#0f172a] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                {isEmbedCopied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="overflow-x-auto custom-scrollbar max-w-full">
              {isRealCode ? (
                <SyntaxHighlighter
                  language={lang}
                  style={isDarkMode ? vscDarkPlus : vs}
                  PreTag="div"
                  showLineNumbers={true}
                  lineNumberStyle={{
                    minWidth: "2.3em",
                    paddingRight: "0.9em",
                    color: "#64748b",
                    textAlign: "right",
                    userSelect: "none",
                  }}
                  customStyle={{
                    margin: 0,
                    padding: "0.875rem 1rem",
                    background: isDarkMode ? "#0b0d14" : "#f8fafc",
                    fontSize: "13px",
                    lineHeight: "1.55",
                    border: "none",
                  }}
                >
                  {rawCode}
                </SyntaxHighlighter>
              ) : (
                <pre
                  className={`rich-code-block m-0 p-3.5 text-[13px] leading-[1.55] text-[#0f172a] dark:text-[#e2e8f0] ${
                    isDiagram ? "whitespace-pre" : "whitespace-pre-wrap break-words"
                  }`}
                >
                  <code>{rawCode}</code>
                </pre>
              )}
            </div>
          </div>
        );
      },
    }),
    [
      isArticleLike,
      isMessageMode,
      isStreaming,
      isDarkMode,
      copiedSectionKey,
      copiedEmbeddedKey,
      renderWithCursor,
      handleCopySection,
      onCopy,
    ]
  );

  const prepareMd = useCallback(
    (text: string, appendCursor: boolean) => {
      const sanitized = sanitizeMathFn ? sanitizeMathFn(text) : text;
      return appendCursor ? `${sanitized} ⚆_⚆` : sanitized;
    },
    [sanitizeMathFn]
  );

  const subtitleAlreadyShownInHeader = Boolean(detected.subtitle);

  // For Article mode with detected subtitle, remove the redundant duplicate subtitle line only if it's rendered in dedicated style
  const renderBodyContent = () => {
    if (isEmailMode && detected.emailParts) {
      const parts = detected.emailParts;
      const nonSubjectHeaders = parts.headers.filter(
        (h) => h.label.toLowerCase() !== "subject"
      );
      return (
        <div className="space-y-4">
          {(parts.subject || nonSubjectHeaders.length > 0) && (
            <div className="pb-3.5 border-b border-[#e5e7eb] dark:border-white/10 space-y-1.5">
              {nonSubjectHeaders.map((h) => (
                <div
                  key={`${h.label}-${h.value}`}
                  className="flex flex-wrap items-baseline gap-1.5 text-[13px] leading-snug"
                >
                  <span className="font-medium text-[#64748b] dark:text-[#94a3b8]">
                    {h.label}:
                  </span>
                  <span className="text-[#18181b] dark:text-[#e4e4e7] break-words">
                    {h.value}
                  </span>
                </div>
              ))}
              {parts.subject && (
                <div className="flex flex-wrap items-baseline gap-2 pt-0.5">
                  <span className="text-[12.5px] font-medium uppercase tracking-wide text-[#64748b] dark:text-[#94a3b8]">
                    Subject
                  </span>
                  <h2 className="text-[17px] sm:text-[18.5px] font-semibold leading-snug text-[#0f172a] dark:text-[#f8fafc] break-words">
                    {parts.subject}
                  </h2>
                </div>
              )}
            </div>
          )}

          {parts.greeting && (
            <p className="text-[15.5px] leading-[1.6] font-medium text-[#0f172a] dark:text-[#f4f4f5] break-words">
              {parts.greeting}
            </p>
          )}

          <div className="rich-doc-prose">
            <ReactMarkdown
              urlTransform={safeMarkdownUrlTransform}
              remarkPlugins={REMARK_PLUGINS}
              rehypePlugins={REHYPE_PLUGINS}
              components={markdownComponents}
            >
              {prepareMd(parts.body, Boolean(isStreaming && !parts.closing))}
            </ReactMarkdown>
          </div>

          {(parts.closing || parts.signature) && (
            <div className="pt-2 space-y-1 text-[15px] sm:text-[15.5px] leading-[1.6] text-[#18181b] dark:text-[#e4e4e7]">
              {parts.closing && (
                <p className="text-[#334155] dark:text-[#cbd5e1]">{parts.closing}</p>
              )}
              {parts.signature && (
                <p className="font-medium text-[#0f172a] dark:text-[#f8fafc] whitespace-pre-line break-words">
                  {parts.signature}
                  {isStreaming && cursorNode}
                </p>
              )}
            </div>
          )}
        </div>
      );
    }

    const mdContent = prepareMd(detected.content, isStreaming);

    return (
      <div className="rich-doc-prose">
        {isArticleLike && subtitleAlreadyShownInHeader && detected.title && !/^#{1,2}\s+/m.test(detected.content.trim().split("\n")[0] || "") && (
          <div className="mb-4 pb-3 border-b border-[#f1f5f9] dark:border-white/[0.07]">
            <h1 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.025em] leading-[1.24] text-[#0f172a] dark:text-[#f8fafc] break-words">
              {detected.title}
            </h1>
            <p className="mt-1.5 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748b] dark:text-[#94a3b8]">
              {detected.subtitle}
            </p>
          </div>
        )}
        <ReactMarkdown
          urlTransform={safeMarkdownUrlTransform}
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          components={markdownComponents}
        >
          {mdContent}
        </ReactMarkdown>
      </div>
    );
  };

  return (
    <div
      data-content-type={contentType}
      className="my-4 w-full max-w-full min-w-0 rounded-[14px] bg-[#FFFFFF] dark:bg-[#141720] text-[#18181b] dark:text-[#e4e4e7] border border-[#e5e7eb] dark:border-white/10 shadow-[0_2px_12px_rgba(15,23,42,0.06)] dark:shadow-[0_6px_24px_rgba(0,0,0,0.35)] flex flex-col font-sans antialiased overflow-hidden"
    >
      {/* Header: clean text-only label | icon-only Copy -> Share -> Download -> Expand */}
      <div className="flex items-center justify-between gap-2 px-3.5 sm:px-4 py-2.5 bg-[#fafbfc] dark:bg-white/[0.03] border-b border-[#ebedf0] dark:border-white/[0.08]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13.5px] font-semibold text-[#18181b] dark:text-[#f4f4f5] truncate">
            {detected.label}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyAll}
            title={isCopied ? "Copied" : "Copy"}
            aria-label={isCopied ? "Copied" : "Copy"}
            className="inline-flex items-center justify-center p-1.5 rounded-lg text-[#64748b] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            {isCopied ? (
              <Check className="w-4 h-4 text-emerald-500" />
            ) : (
              <Copy className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={handleShareAll}
            title="Share"
            aria-label="Share"
            className="inline-flex items-center justify-center p-1.5 rounded-lg text-[#64748b] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
          </button>

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setDownloadMenuOpen((prev) => !prev)}
              disabled={isDownloading}
              title="Download"
              aria-label="Download"
              aria-haspopup="menu"
              aria-expanded={downloadMenuOpen}
              className="inline-flex items-center justify-center p-1.5 rounded-lg text-[#64748b] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isDownloading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
            </button>

            {downloadMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1.5 z-40 w-44 rounded-xl border border-[#e2e8f0] dark:border-white/10 bg-[#FFFFFF] dark:bg-[#1a1d28] shadow-[0_10px_30px_rgba(0,0,0,0.16)] p-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => triggerFileDownload("txt")}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-[#18181b] dark:text-[#f4f4f5] hover:bg-[#f1f5f9] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#64748b] dark:text-[#94a3b8]" />
                  <span>Download TXT</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => triggerFileDownload("md")}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-[#18181b] dark:text-[#f4f4f5] hover:bg-[#f1f5f9] dark:hover:bg-white/10 transition-colors text-left cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-[#64748b] dark:text-[#94a3b8]" />
                  <span>Download Markdown</span>
                </button>
              </div>
            )}
          </div>

          {onExpand && !isStreaming && (
            <button
              type="button"
              onClick={onExpand}
              title="Reading view"
              aria-label="Open reading view"
              className="inline-flex items-center justify-center p-1.5 rounded-lg text-[#64748b] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Body area */}
      <div
        id={`pdf-content-${messageId}`}
        className={`${
          isMessageMode ? "px-4 sm:px-6 py-4 sm:py-5" : "px-4 sm:px-7 py-5 sm:py-6"
        } w-full min-w-0 overflow-x-hidden`}
      >
        {renderBodyContent()}
      </div>
    </div>
  );
};

export default RichDocumentCard;
