import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Edit3,
  Eye,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Loader2,
  MoreVertical,
  Presentation,
  RefreshCw,
  Share2,
  Subtitles,
  Trash2,
} from 'lucide-react';
import { getFormatSpec } from '../shared/fileFormatRegistry';
import { FileArtifact } from '../types/artifact';
import {
  convertStoredFile,
  deleteStoredFile,
  mintSignedFileDownloadUrl,
  renameStoredFile,
} from '../services/universalFileClient';
import { DownloadButton } from './DownloadButton';
import { FilePreview } from './FilePreview';

interface ArtifactCardProps {
  artifact: FileArtifact;
  className?: string;
  onRetry?: () => void;
  onUpdate?: (next: FileArtifact) => void;
  onDelete?: (artifactId: string) => void;
  onNewArtifact?: (artifact: FileArtifact) => void;
}

function getFileIcon(fileType: FileArtifact['fileType']) {
  const cls = 'w-5 h-5';
  switch (fileType) {
    case 'pdf':
      return <FileText className={`${cls} text-rose-600 dark:text-rose-400`} />;
    case 'docx':
    case 'odt':
    case 'rtf':
    case 'document':
      return <FileText className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'xlsx':
    case 'ods':
    case 'csv':
      return <FileSpreadsheet className={`${cls} text-emerald-600 dark:text-emerald-400`} />;
    case 'pptx':
    case 'odp':
      return <Presentation className={`${cls} text-amber-600 dark:text-amber-400`} />;
    case 'zip':
      return <FileArchive className={`${cls} text-indigo-600 dark:text-indigo-400`} />;
    case 'epub':
      return <BookOpen className={`${cls} text-teal-600 dark:text-teal-400`} />;
    case 'json':
      return <FileJson className={`${cls} text-amber-600 dark:text-amber-400`} />;
    case 'svg':
    case 'image':
      return <FileImage className={`${cls} text-cyan-600 dark:text-cyan-400`} />;
    case 'audio':
      return <FileAudio className={`${cls} text-violet-600 dark:text-violet-400`} />;
    case 'video':
      return <FileVideo className={`${cls} text-pink-600 dark:text-pink-400`} />;
    case 'srt':
    case 'vtt':
      return <Subtitles className={`${cls} text-sky-600 dark:text-sky-400`} />;
    case 'markdown':
    case 'text':
      return <FileText className={`${cls} text-neutral-600 dark:text-neutral-300`} />;
    default:
      return <FileCode className={`${cls} text-sky-600 dark:text-sky-400`} />;
  }
}

function getIconSurface(fileType: FileArtifact['fileType']): string {
  switch (fileType) {
    case 'pdf':
      return 'bg-rose-50 dark:bg-rose-500/10 border-rose-200/70 dark:border-rose-500/20';
    case 'docx':
    case 'odt':
    case 'rtf':
    case 'document':
      return 'bg-blue-50 dark:bg-blue-500/10 border-blue-200/70 dark:border-blue-500/20';
    case 'xlsx':
    case 'ods':
    case 'csv':
      return 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200/70 dark:border-emerald-500/20';
    case 'pptx':
    case 'odp':
      return 'bg-amber-50 dark:bg-amber-500/10 border-amber-200/70 dark:border-amber-500/20';
    case 'zip':
      return 'bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200/70 dark:border-indigo-500/20';
    default:
      return 'bg-neutral-100 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700';
  }
}

function getTypeLabel(artifact: FileArtifact): string {
  const ext = artifact.name.split('.').pop()?.toLowerCase() || '';
  const spec = getFormatSpec(ext);
  if (spec) return spec.label;
  switch (artifact.fileType) {
    case 'zip':
      return 'ZIP Archive';
    case 'pdf':
      return 'PDF Document';
    case 'docx':
      return 'Word Document';
    case 'xlsx':
      return 'Excel Workbook';
    case 'pptx':
      return 'PowerPoint Presentation';
    case 'csv':
      return 'CSV Spreadsheet';
    case 'json':
      return 'JSON Data';
    case 'markdown':
      return 'Markdown';
    case 'html':
      return 'HTML Document';
    case 'code':
      return `${ext.toUpperCase() || 'Source'} Code`;
    default:
      return `${artifact.fileType.toUpperCase()} File`;
  }
}

function mapExtToArtifactType(ext: string): FileArtifact['fileType'] {
  const clean = ext.replace(/^\./, '').toLowerCase();
  const known: FileArtifact['fileType'][] = [
    'zip', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'json', 'html', 'xml', 'yaml', 'toml',
    'ini', 'sql', 'svg', 'rtf', 'odt', 'ods', 'odp', 'epub', 'srt', 'vtt',
  ];
  if (known.includes(clean as FileArtifact['fileType'])) return clean as FileArtifact['fileType'];
  if (clean === 'md' || clean === 'markdown') return 'markdown';
  if (clean === 'txt' || clean === 'log') return 'text';
  return 'code';
}

export const ArtifactCard: React.FC<ArtifactCardProps> = ({
  artifact: initialArtifact,
  className = '',
  onRetry,
  onUpdate,
  onDelete,
  onNewArtifact,
}) => {
  const [artifact, setArtifact] = useState<FileArtifact>(initialArtifact);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(initialArtifact.name);
  const [showConvertPicker, setShowConvertPicker] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setArtifact(initialArtifact);
    setRenameValue(initialArtifact.name);
  }, [initialArtifact]);

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setShowConvertPicker(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [menuOpen]);

  const convertibleTargets = useMemo(() => {
    const ext = artifact.name.split('.').pop()?.toLowerCase() || '';
    const spec = getFormatSpec(ext);
    return (spec?.convertibleTo || []).filter((t) => t !== ext);
  }, [artifact.name]);

  const metadataParts = useMemo(() => {
    const parts: string[] = [getTypeLabel(artifact)];
    if (artifact.formattedSize) parts.push(artifact.formattedSize);
    if (artifact.pageCount && artifact.pageCount > 0) {
      parts.push(`${artifact.pageCount} ${artifact.pageCount === 1 ? 'page' : 'pages'}`);
    } else if (artifact.sheetCount && artifact.sheetCount > 0) {
      parts.push(`${artifact.sheetCount} ${artifact.sheetCount === 1 ? 'sheet' : 'sheets'}`);
    } else if (artifact.slideCount && artifact.slideCount > 0) {
      parts.push(`${artifact.slideCount} ${artifact.slideCount === 1 ? 'slide' : 'slides'}`);
    } else if (artifact.filesCount !== undefined && artifact.filesCount > 0) {
      parts.push(
        artifact.fileType === 'pdf'
          ? `${artifact.filesCount} ${artifact.filesCount === 1 ? 'page' : 'pages'}`
          : `${artifact.filesCount} ${artifact.filesCount === 1 ? 'file' : 'files'}`
      );
    }
    if (artifact.version && artifact.version > 1) {
      parts.push(`v${artifact.version}`);
    }
    return parts;
  }, [artifact]);

  const handleShare = async () => {
    setActionError(null);
    try {
      let shareUrl = '';
      if (artifact.serverFileId) {
        const res = await mintSignedFileDownloadUrl(artifact.serverFileId);
        shareUrl = new URL(res.url, window.location.origin).toString();
      } else if (artifact.signedDownloadUrl && artifact.signedDownloadUrl.startsWith('/api/files/')) {
        shareUrl = new URL(artifact.signedDownloadUrl, window.location.origin).toString();
      }

      if (navigator.share && shareUrl) {
        await navigator.share({ title: artifact.name, url: shareUrl });
        return;
      }

      if (shareUrl && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2000);
        return;
      }

      if (artifact.content && navigator.clipboard) {
        await navigator.clipboard.writeText(artifact.content);
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2000);
        return;
      }

      setActionError('Sign in or save this file to generate a shareable link.');
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setActionError(err?.message || 'Unable to share this file.');
      }
    }
  };

  const handleRenameSubmit = async () => {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === artifact.name) {
      setIsRenaming(false);
      setRenameValue(artifact.name);
      return;
    }
    setActionError(null);
    if (artifact.serverFileId) {
      try {
        setBusyAction('Renaming...');
        const res = await renameStoredFile(artifact.serverFileId, trimmed);
        const updated: FileArtifact = {
          ...artifact,
          name: res.file?.filename || trimmed,
          downloadUrl: res.file?.downloadUrl || artifact.downloadUrl,
          signedDownloadUrl: res.file?.signedDownloadUrl || artifact.signedDownloadUrl,
          expiresAt: res.file?.expiresAt || artifact.expiresAt,
        };
        setArtifact(updated);
        onUpdate?.(updated);
      } catch (err: any) {
        setActionError(err?.message || 'Rename failed.');
      } finally {
        setBusyAction(null);
        setIsRenaming(false);
      }
    } else {
      const updated = { ...artifact, name: trimmed };
      setArtifact(updated);
      onUpdate?.(updated);
      setIsRenaming(false);
    }
  };

  const handleConvert = async (targetFormat: string) => {
    if (!artifact.serverFileId) {
      setActionError('Format conversion requires a saved server file.');
      return;
    }
    setActionError(null);
    setMenuOpen(false);
    setShowConvertPicker(false);
    try {
      setBusyAction(`Converting to ${targetFormat.toUpperCase()}...`);
      const res = await convertStoredFile(artifact.serverFileId, targetFormat);
      const f = res.file;
      if (f) {
        const converted: FileArtifact = {
          id: `art-conv-${f.id}`,
          serverFileId: f.id,
          name: f.filename,
          title: f.filename,
          mimeType: f.mimeType || 'application/octet-stream',
          size: f.size || 0,
          formattedSize: f.size ? `${(f.size / 1024).toFixed(f.size > 1024 * 1024 ? 0 : 1)} KB` : '0 KB',
          downloadUrl: f.downloadUrl,
          signedDownloadUrl: f.signedDownloadUrl,
          expiresAt: f.expiresAt,
          createdAt: Date.now(),
          fileType: mapExtToArtifactType(f.ext || targetFormat),
          parentFileId: artifact.serverFileId,
        };
        onNewArtifact?.(converted);
        setArtifact(converted);
      }
    } catch (err: any) {
      setActionError(err?.message || `Failed to convert to ${targetFormat.toUpperCase()}.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async () => {
    setMenuOpen(false);
    setActionError(null);
    if (artifact.serverFileId) {
      try {
        setBusyAction('Deleting...');
        await deleteStoredFile(artifact.serverFileId);
        onDelete?.(artifact.id);
      } catch (err: any) {
        setActionError(err?.message || 'Delete failed.');
      } finally {
        setBusyAction(null);
      }
    } else {
      onDelete?.(artifact.id);
    }
  };

  if (artifact.error) {
    return (
      <div
        className={`my-3 p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-100 flex flex-col gap-2 max-w-lg ${className}`}
      >
        <div className="flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span className="font-semibold text-sm">Could not create {artifact.name || 'file'}</span>
        </div>
        <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">{artifact.error}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="self-start mt-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-rose-900/40 border border-rose-200 dark:border-rose-700 text-rose-700 dark:text-rose-100 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition-colors flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  if (artifact.isGenerating) {
    return (
      <div
        className={`my-3 p-4 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-col gap-3 max-w-lg ${className}`}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center shrink-0">
            <Loader2 className="w-4 h-4 animate-spin text-neutral-700 dark:text-neutral-200" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
              {artifact.name || 'Preparing file'}
            </div>
            <div className="text-xs text-neutral-500 dark:text-neutral-400">
              Generating real downloadable file...
            </div>
          </div>
        </div>
        {artifact.progressSteps && artifact.progressSteps.length > 0 && (
          <ul className="flex flex-col gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            {artifact.progressSteps.map((step) => (
              <li
                key={step.id}
                className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400"
              >
                {step.status === 'done' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : step.status === 'running' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
                ) : step.status === 'failed' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                ) : (
                  <span className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0 text-neutral-400">
                    -
                  </span>
                )}
                <span className={step.status === 'running' ? 'text-neutral-900 dark:text-neutral-100 font-medium' : ''}>
                  {step.label}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        className={`my-3 p-4 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors w-full max-w-lg flex flex-col gap-3 shadow-xs ${className}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div
              className={`w-11 h-11 rounded-lg border flex items-center justify-center shrink-0 ${getIconSurface(artifact.fileType)}`}
            >
              {getFileIcon(artifact.fileType)}
            </div>
            <div className="min-w-0 flex-1 flex flex-col gap-1">
              {isRenaming ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRenameSubmit();
                      if (e.key === 'Escape') {
                        setIsRenaming(false);
                        setRenameValue(artifact.name);
                      }
                    }}
                    autoFocus
                    className="w-full px-2 py-1 text-sm rounded-md bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-600 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                  <button
                    type="button"
                    onClick={handleRenameSubmit}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 shrink-0"
                  >
                    Save
                  </button>
                </div>
              ) : (
                <h4
                  className="font-semibold text-sm text-neutral-900 dark:text-neutral-100 truncate"
                  title={artifact.name}
                >
                  {artifact.name}
                </h4>
              )}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                {metadataParts.map((part, idx) => (
                  <React.Fragment key={`${part}-${idx}`}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span>{part}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>

          <div className="relative shrink-0" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="More file options"
              className="w-9 h-9 rounded-lg flex items-center justify-center text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 mt-1 w-48 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 shadow-lg py-1 z-30">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setIsRenaming(true);
                  }}
                  className="w-full px-3 py-2 text-left text-xs text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-2"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Rename</span>
                </button>
                {artifact.serverFileId && convertibleTargets.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowConvertPicker((v) => !v)}
                      className="w-full px-3 py-2 text-left text-xs text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Convert format</span>
                      </span>
                      <span className="text-neutral-400">{showConvertPicker ? '−' : '+'}</span>
                    </button>
                    {showConvertPicker && (
                      <div className="px-2 pb-1.5 flex flex-wrap gap-1">
                        {convertibleTargets.slice(0, 8).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => handleConvert(fmt)}
                            className="px-2 py-1 text-[11px] font-medium rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 transition-colors whitespace-nowrap"
                          >
                            .{fmt.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {(artifact.serverFileId || onDelete) && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="w-full px-3 py-2 text-left text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {busyAction && (
          <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{busyAction}</span>
          </div>
        )}

        {actionError && (
          <p className="text-xs text-rose-600 dark:text-rose-400 leading-snug">{actionError}</p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-neutral-100 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => setIsPreviewOpen(true)}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-100 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-100 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[38px]"
            aria-label="Share file"
          >
            {shareCopied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copied link</span>
              </>
            ) : (
              <>
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </>
            )}
          </button>

          <div className="flex-1 min-w-[140px]">
            <DownloadButton artifact={artifact} className="w-full min-h-[38px]" />
          </div>
        </div>
      </div>

      <FilePreview
        artifact={artifact}
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
      />
    </>
  );
};
