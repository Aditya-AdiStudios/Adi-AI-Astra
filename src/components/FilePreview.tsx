import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Code as CodeIcon,
  Copy,
  Eye,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Folder,
  Loader2,
  Presentation,
  X,
} from 'lucide-react';
import { FileArtifact, ArtifactFile } from '../types/artifact';
import { extractStructuredPreviewFromBlob, getArtifactBlobAsync } from '../services/artifactService';
import { fetchStructuredFilePreview, StructuredFilePreview } from '../services/universalFileClient';
import { DownloadButton } from './DownloadButton';

interface FilePreviewProps {
  artifact: FileArtifact;
  isOpen: boolean;
  onClose: () => void;
}

const ALLOWED_DOCX_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u',
  's', 'code', 'pre', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'br', 'hr',
  'a', 'span', 'div', 'img',
]);

function isSafeHref(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('mailto:')
  );
}

function isSafeMediaSrc(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('data:audio/') ||
    trimmed.startsWith('data:video/')
  );
}

function domNodeToReact(node: Node, key: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (['script', 'style', 'iframe', 'object', 'embed', 'form', 'link', 'meta', 'svg', 'math'].includes(tag)) {
    return null;
  }

  const children = Array.from(el.childNodes).map((child, idx) =>
    domNodeToReact(child, `${key}-${idx}`)
  );

  if (!ALLOWED_DOCX_TAGS.has(tag)) {
    return <React.Fragment key={key}>{children}</React.Fragment>;
  }

  if (tag === 'br') return <br key={key} />;
  if (tag === 'hr') return <hr key={key} className="my-4 border-neutral-200 dark:border-neutral-700" />;

  if (tag === 'img') {
    const src = el.getAttribute('src') || '';
    if (!isSafeMediaSrc(src)) return null;
    const alt = el.getAttribute('alt') || 'Embedded document image';
    return (
      <img
        key={key}
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        className="max-w-full rounded-lg my-3 border border-neutral-200 dark:border-neutral-700"
      />
    );
  }

  if (tag === 'a') {
    const href = el.getAttribute('href') || '';
    if (!isSafeHref(href)) return <React.Fragment key={key}>{children}</React.Fragment>;
    return (
      <a
        key={key}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-600 dark:text-blue-400 underline underline-offset-2"
      >
        {children}
      </a>
    );
  }

  const classMap: Record<string, string> = {
    h1: 'text-2xl font-bold mt-6 mb-3 text-neutral-900 dark:text-neutral-50',
    h2: 'text-xl font-semibold mt-5 mb-2.5 text-neutral-900 dark:text-neutral-100',
    h3: 'text-lg font-semibold mt-4 mb-2 text-neutral-900 dark:text-neutral-100',
    p: 'my-2.5 leading-relaxed text-neutral-800 dark:text-neutral-200',
    ul: 'my-2.5 pl-6 list-disc space-y-1 text-neutral-800 dark:text-neutral-200',
    ol: 'my-2.5 pl-6 list-decimal space-y-1 text-neutral-800 dark:text-neutral-200',
    blockquote: 'my-3 px-4 py-2 rounded-lg bg-neutral-100 dark:bg-neutral-800/70 text-neutral-700 dark:text-neutral-300 italic',
    table: 'w-full my-4 border-collapse text-xs border border-neutral-200 dark:border-neutral-700',
    th: 'border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 px-2.5 py-1.5 text-left font-semibold',
    td: 'border border-neutral-200 dark:border-neutral-700 px-2.5 py-1.5',
    code: 'px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[12px]',
    pre: 'my-3 p-3 rounded-lg bg-neutral-100 dark:bg-neutral-800 font-mono text-xs overflow-x-auto',
  };

  return React.createElement(
    tag,
    { key, className: classMap[tag] },
    children
  );
}

function parseCsvRows(csvText: string): string[][] {
  return csvText
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const values: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ',' && !inQuotes) {
          values.push(current.trim());
          current = '';
        } else {
          current += ch;
        }
      }
      values.push(current.trim());
      return values;
    });
}

export const FilePreview: React.FC<FilePreviewProps> = ({
  artifact,
  isOpen,
  onClose,
}) => {
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [sheetIndex, setSheetIndex] = useState(0);
  const [slideIndex, setSlideIndex] = useState(0);
  const [structured, setStructured] = useState<StructuredFilePreview | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedFileIndex(0);
    setSheetIndex(0);
    setSlideIndex(0);
    setViewMode('preview');
    setPreviewError(null);

    let revoked = false;
    let localUrl: string | null = null;

    const loadPreviewResources = async () => {
      if (
        artifact.fileType === 'svg' &&
        artifact.content &&
        !artifact.content.startsWith('__base64__:')
      ) {
        const blob = new Blob([artifact.content], { type: 'image/svg+xml' });
        localUrl = URL.createObjectURL(blob);
        if (!revoked) setObjectUrl(localUrl);
      } else if (
        artifact.fileType === 'pdf' ||
        artifact.fileType === 'image' ||
        artifact.fileType === 'audio' ||
        artifact.fileType === 'video'
      ) {
        try {
          const blob = await getArtifactBlobAsync(artifact);
          if (blob && !revoked) {
            localUrl = URL.createObjectURL(blob);
            setObjectUrl(localUrl);
          } else if (
            artifact.previewUrl &&
            isSafeMediaSrc(artifact.previewUrl) &&
            !revoked
          ) {
            setObjectUrl(artifact.previewUrl);
          }
        } catch {
          // Text fallback handles PDF if binary fetch unavailable
        }
      } else {
        setObjectUrl(null);
      }

      if (['xlsx', 'ods', 'docx', 'pptx', 'odp', 'zip', 'epub', 'odt'].includes(artifact.fileType)) {
        setIsLoadingPreview(true);
        try {
          let loaded: StructuredFilePreview | null = null;
          if (artifact.serverFileId) {
            try {
              loaded = await fetchStructuredFilePreview(artifact.serverFileId);
            } catch {
              loaded = null;
            }
          }
          if (!loaded) {
            const blob = await getArtifactBlobAsync(artifact);
            if (blob) {
              loaded = await extractStructuredPreviewFromBlob(blob, artifact);
            }
          }
          if (!revoked) setStructured(loaded);
        } catch (err: any) {
          if (!revoked) setPreviewError(err?.message || 'Unable to load rich preview.');
        } finally {
          if (!revoked) setIsLoadingPreview(false);
        }
      } else {
        setStructured(null);
      }
    };

    loadPreviewResources();

    return () => {
      revoked = true;
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
  }, [isOpen, artifact]);

  const sanitizedDocxNodes = useMemo(() => {
    if (!structured?.html || typeof DOMParser === 'undefined') return null;
    const parser = new DOMParser();
    const doc = parser.parseFromString(structured.html, 'text/html');
    return Array.from(doc.body.childNodes).map((n, i) => domNodeToReact(n, `docx-${i}`));
  }, [structured?.html]);

  const csvRows = useMemo(() => {
    if (artifact.fileType !== 'csv' || !artifact.content) return [];
    return parseCsvRows(artifact.content);
  }, [artifact.fileType, artifact.content]);

  if (!isOpen) return null;

  const files: ArtifactFile[] = artifact.files || [];
  const activeFile = files[selectedFileIndex];
  const archiveEntries =
    structured?.kind === 'archive' && Array.isArray(structured.entries)
      ? structured.entries
      : [];

  const handleCopy = (text: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const canTogglePreviewSource =
    artifact.fileType === 'svg' ||
    artifact.fileType === 'html' ||
    artifact.fileType === 'markdown';

  const headerIcon =
    artifact.fileType === 'zip' || artifact.fileType === 'epub' ? (
      <FileArchive className="w-5 h-5" />
    ) : artifact.fileType === 'xlsx' || artifact.fileType === 'ods' || artifact.fileType === 'csv' ? (
      <FileSpreadsheet className="w-5 h-5" />
    ) : artifact.fileType === 'pptx' || artifact.fileType === 'odp' ? (
      <Presentation className="w-5 h-5" />
    ) : artifact.fileType === 'pdf' || artifact.fileType === 'docx' || artifact.fileType === 'markdown' ? (
      <FileText className="w-5 h-5" />
    ) : (
      <FileCode className="w-5 h-5" />
    );

  const activeCopyText =
    artifact.fileType === 'zip'
      ? activeFile?.content || ''
      : structured?.text || artifact.content || '';

  const modalNode = (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-6 bg-black/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${artifact.name}`}
    >
      <div
        className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-neutral-900 dark:text-neutral-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-neutral-700 dark:text-neutral-200 shrink-0">
              {headerIcon}
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-sm sm:text-base truncate">{artifact.name}</h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-2 tabular-nums">
                <span>{artifact.formattedSize}</span>
                {artifact.version && artifact.version > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>v{artifact.version}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <DownloadButton artifact={artifact} variant="secondary" />
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors"
              aria-label="Close preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-hidden flex flex-col md:flex-row min-h-[380px]">
          {artifact.fileType === 'zip' && files.length > 0 && (
            <aside className="w-full md:w-64 border-b md:border-b-0 md:border-r border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60 p-3 overflow-y-auto max-h-[160px] md:max-h-none shrink-0">
              <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400 px-2 py-1.5 flex items-center gap-1.5">
                <Folder className="w-3.5 h-3.5" />
                <span>Contents ({files.length})</span>
              </div>
              <div className="flex flex-col gap-0.5 mt-1">
                {files.map((file, idx) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedFileIndex(idx)}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left ${
                      selectedFileIndex === idx
                        ? 'bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 font-medium'
                        : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <span className="truncate mr-2 font-mono">{file.path}</span>
                    {file.size !== undefined && (
                      <span className="text-[11px] opacity-70 tabular-nums shrink-0">
                        {file.size > 1024 ? `${Math.round(file.size / 1024)}K` : `${file.size}B`}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </aside>
          )}

          <div className="flex-1 flex flex-col overflow-hidden bg-neutral-50 dark:bg-neutral-950">
            <div className="flex items-center justify-between px-4 py-2 bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 text-xs">
              <span className="text-neutral-500 dark:text-neutral-400 font-mono truncate">
                {artifact.fileType === 'zip' && activeFile ? activeFile.path : artifact.title || 'Preview'}
              </span>

              <div className="flex items-center gap-2 shrink-0">
                {canTogglePreviewSource && (
                  <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800">
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors ${
                        viewMode === 'preview'
                          ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-neutral-50 shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('code')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors ${
                        viewMode === 'code'
                          ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-neutral-50 shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <CodeIcon className="w-3 h-3" />
                      <span>Source</span>
                    </button>
                  </div>
                )}

                {activeCopyText && (
                  <button
                    type="button"
                    onClick={() => handleCopy(activeCopyText)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 transition-colors"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 sm:p-5 text-sm">
              {isLoadingPreview && (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-neutral-500 dark:text-neutral-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading file preview...</span>
                </div>
              )}

              {previewError && !isLoadingPreview && (
                <div className="p-4 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 mb-3">
                  {previewError}
                </div>
              )}

              {!isLoadingPreview && artifact.fileType === 'zip' && activeFile && (
                <pre className="font-mono text-xs text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap leading-relaxed">
                  {activeFile.content}
                </pre>
              )}

              {!isLoadingPreview && archiveEntries.length > 0 && files.length === 0 && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                    {archiveEntries.length} entries
                    {structured?.totalUncompressed
                      ? ` · ${(structured.totalUncompressed / 1024).toFixed(1)} KB uncompressed`
                      : ''}
                  </div>
                  <ul className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs font-mono">
                    {archiveEntries.map((entry) => (
                      <li key={entry.name} className="px-4 py-2 flex items-center justify-between gap-4">
                        <span className="truncate text-neutral-800 dark:text-neutral-200">{entry.name}</span>
                        <span className="text-neutral-500 dark:text-neutral-400 tabular-nums shrink-0">
                          {entry.uncompressedSize > 1024
                            ? `${(entry.uncompressedSize / 1024).toFixed(1)} KB`
                            : `${entry.uncompressedSize} B`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {!isLoadingPreview && artifact.fileType === 'pdf' && (
                objectUrl ? (
                  <iframe
                    src={objectUrl}
                    title={artifact.name}
                    className="w-full h-[65vh] rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white"
                  />
                ) : (
                  <div className="max-w-2xl mx-auto bg-white text-neutral-900 rounded-xl p-6 sm:p-8 shadow-sm border border-neutral-200 font-sans">
                    <h1 className="text-xl font-bold pb-3 mb-4 border-b border-neutral-200">
                      {artifact.title || artifact.name}
                    </h1>
                    <div className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-800">
                      {artifact.content || 'Download this PDF to view its full formatted pages.'}
                    </div>
                  </div>
                )
              )}

              {!isLoadingPreview && structured?.kind === 'docx' && (
                <article className="max-w-3xl mx-auto bg-white dark:bg-neutral-900 rounded-xl p-6 sm:p-8 border border-neutral-200 dark:border-neutral-800 shadow-xs text-[15px]">
                  {sanitizedDocxNodes && sanitizedDocxNodes.length > 0 ? (
                    sanitizedDocxNodes
                  ) : (
                    <div className="whitespace-pre-wrap leading-relaxed text-neutral-800 dark:text-neutral-200">
                      {structured.text}
                    </div>
                  )}
                </article>
              )}

              {!isLoadingPreview && structured?.kind === 'text' && (
                <article className="max-w-3xl mx-auto bg-white dark:bg-neutral-900 rounded-xl p-6 sm:p-8 border border-neutral-200 dark:border-neutral-800 shadow-xs text-[15px] leading-relaxed whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">
                  {structured.text || artifact.content || 'Empty document'}
                </article>
              )}

              {!isLoadingPreview && structured?.kind === 'spreadsheet' && structured.sheets && structured.sheets.length > 0 && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-1 overflow-x-auto pb-1">
                    {structured.sheets.map((sheet, idx) => (
                      <button
                        key={sheet.name}
                        type="button"
                        onClick={() => setSheetIndex(idx)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          sheetIndex === idx
                            ? 'bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900'
                            : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                        }`}
                      >
                        {sheet.name}
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const activeSheet = structured.sheets![sheetIndex] || structured.sheets![0];
                    return (
                      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs tabular-nums">
                          <tbody>
                            {activeSheet.rows.slice(0, 200).map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={
                                  rIdx === 0
                                    ? 'bg-neutral-100 dark:bg-neutral-800 font-semibold text-neutral-900 dark:text-neutral-100'
                                    : 'border-t border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                                }
                              >
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="px-3 py-2 border-r border-neutral-200 dark:border-neutral-800 last:border-r-0 whitespace-nowrap"
                                  >
                                    {cell === null || cell === undefined ? '' : String(cell)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="px-3 py-2 border-t border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400">
                          {activeSheet.rows.length} rows
                          {activeSheet.formulas > 0 ? ` · ${activeSheet.formulas} live formulas` : ''}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {!isLoadingPreview && structured?.kind === 'presentation' && structured.slides && structured.slides.length > 0 && (
                <div className="max-w-3xl mx-auto flex flex-col gap-4">
                  {(() => {
                    const slide = structured.slides![slideIndex] || structured.slides![0];
                    return (
                      <>
                        <div className="aspect-video rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-sm p-6 sm:p-10 flex flex-col justify-center gap-4">
                          <h2 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-50 text-balance">
                            {slide.title}
                          </h2>
                          {slide.body.length > 0 && (
                            <ul className="space-y-2 text-sm sm:text-base text-neutral-700 dark:text-neutral-300 list-disc pl-5">
                              {slide.body.map((line, i) => (
                                <li key={i}>{line}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            disabled={slideIndex <= 0}
                            onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 flex items-center gap-1"
                          >
                            <ChevronLeft className="w-4 h-4" />
                            <span>Previous</span>
                          </button>
                          <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                            Slide {slideIndex + 1} of {structured.slides!.length}
                          </span>
                          <button
                            type="button"
                            disabled={slideIndex >= structured.slides!.length - 1}
                            onClick={() => setSlideIndex((i) => Math.min(structured.slides!.length - 1, i + 1))}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 flex items-center gap-1"
                          >
                            <span>Next</span>
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                        {slide.notes && (
                          <div className="p-4 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400">
                            <div className="font-semibold text-neutral-800 dark:text-neutral-200 mb-1">
                              Speaker notes
                            </div>
                            <p className="leading-relaxed whitespace-pre-wrap">{slide.notes}</p>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}

              {!isLoadingPreview && artifact.fileType === 'csv' && csvRows.length > 0 && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs tabular-nums">
                    <tbody>
                      {csvRows.map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className={
                            rIdx === 0
                              ? 'bg-neutral-100 dark:bg-neutral-800 font-semibold text-neutral-900 dark:text-neutral-100'
                              : 'border-t border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                          }
                        >
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-3 py-2 border-r border-neutral-200 dark:border-neutral-800 last:border-r-0 whitespace-nowrap"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Safe sandboxed SVG rendering via blob image URL (no raw HTML injection) */}
              {!isLoadingPreview && artifact.fileType === 'svg' && viewMode === 'preview' && objectUrl && (
                <div className="flex items-center justify-center p-8 bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800">
                  <img
                    src={objectUrl}
                    alt={artifact.name}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-[420px] object-contain"
                  />
                </div>
              )}

              {/* Sandboxed HTML preview with scripts and same-origin blocked */}
              {!isLoadingPreview && artifact.fileType === 'html' && viewMode === 'preview' && artifact.content && (
                <iframe
                  sandbox=""
                  srcDoc={artifact.content}
                  title={artifact.name}
                  className="w-full h-[60vh] rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white"
                />
              )}

              {!isLoadingPreview && artifact.fileType === 'markdown' && viewMode === 'preview' && artifact.content && (
                <article className="max-w-3xl mx-auto bg-white dark:bg-neutral-900 rounded-xl p-6 sm:p-8 border border-neutral-200 dark:border-neutral-800 prose prose-sm dark:prose-invert max-w-none">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{artifact.content}</ReactMarkdown>
                </article>
              )}

              {!isLoadingPreview && artifact.fileType === 'image' && objectUrl && isSafeMediaSrc(objectUrl) && (
                <div className="flex items-center justify-center p-4 bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800">
                  <img
                    src={objectUrl}
                    alt={artifact.name}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-[65vh] object-contain rounded-lg"
                  />
                </div>
              )}

              {!isLoadingPreview && artifact.fileType === 'audio' && objectUrl && isSafeMediaSrc(objectUrl) && (
                <div className="flex items-center justify-center py-12">
                  <audio controls src={objectUrl} className="w-full max-w-md" />
                </div>
              )}

              {!isLoadingPreview && artifact.fileType === 'video' && objectUrl && isSafeMediaSrc(objectUrl) && (
                <div className="flex items-center justify-center py-4">
                  <video controls src={objectUrl} className="max-w-full max-h-[65vh] rounded-lg bg-black" />
                </div>
              )}

              {!isLoadingPreview &&
                artifact.fileType !== 'zip' &&
                artifact.fileType !== 'pdf' &&
                artifact.fileType !== 'csv' &&
                artifact.fileType !== 'image' &&
                artifact.fileType !== 'audio' &&
                artifact.fileType !== 'video' &&
                !structured &&
                (viewMode === 'code' ||
                  (artifact.fileType !== 'svg' &&
                    artifact.fileType !== 'html' &&
                    artifact.fileType !== 'markdown')) && (
                  <pre className="font-mono text-xs text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap leading-relaxed">
                    {artifact.content || 'Preview is not available for this binary file. Use Download to open it.'}
                  </pre>
                )}
            </div>
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-neutral-500 dark:text-neutral-400">
          <span>{artifact.mimeType}</span>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 transition-colors"
            >
              Close
            </button>
            <DownloadButton
              artifact={artifact}
              className="w-full sm:w-auto"
              label={artifact.fileType === 'zip' ? `Download ${artifact.name}` : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalNode, document.body);
};
