import crypto from 'crypto';
import path from 'path';
import type JSZip from 'jszip';
import {
  detectDangerousBinarySignature,
  detectMimeBySignature,
  extractExtension,
  isBlockedExecutableExtension,
  isBlockedUploadExtension,
  normalizeMimeType,
  resolveFormatFromFilename,
} from '../../shared/fileFormatRegistry.js';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 500;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const MAX_ZIP_COMPRESSION_RATIO = 120;
export const MAX_ZIP_DEPTH = 3;
export const SIGNED_DOWNLOAD_DEFAULT_TTL_MS = 15 * 60 * 1000;

let ephemeralFallbackSecret: string | null = null;

function getDownloadSigningSecret(): string {
  const candidates = [
    process.env.API_KEY_SESSION_SECRET,
    process.env.SESSION_SECRET,
    process.env.ADI_VAULT_SECRET,
    process.env.CODEX_PREVIEW_SECRET,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ];
  for (const c of candidates) {
    const trimmed = String(c || '').trim();
    if (trimmed.length >= 16) {
      return crypto.createHash('sha256').update(`adi-file-dl:${trimmed}`).digest('hex');
    }
  }
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralFallbackSecret;
}

export function sanitizeSafeFilename(rawName: string, fallback = 'document.txt'): string {
  const cleaned = String(rawName || '')
    .replace(/\0/g, '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/\\/g, '/');
  const base = path.posix.basename(cleaned).trim();
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\.{2,}/g, '.');
  if (!safe || safe === '.' || safe === '..') return fallback;
  return safe.length > 180 ? safe.slice(0, 140) + path.extname(safe).slice(0, 20) : safe;
}

export function sanitizeSafeRelativePath(rawEntryPath: string): string {
  const normalized = String(rawEntryPath || '')
    .replace(/\0/g, '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) {
    throw new Error(`Unsafe relative path blocked: "${rawEntryPath}"`);
  }
  const parts = normalized.split('/').map((p) => p.trim()).filter((p) => p && p !== '.');
  if (parts.length === 0) throw new Error(`Empty relative path blocked: "${rawEntryPath}"`);
  for (const part of parts) {
    if (part === '..' || part.includes('\0') || /^[a-zA-Z]:$/.test(part)) {
      throw new Error(`Path traversal segment blocked: "${rawEntryPath}"`);
    }
  }
  return parts.map((p) => p.replace(/[<>:"|?*\x00-\x1F]/g, '_')).join('/');
}

export function validateUploadedFile(
  filename: string,
  sizeBytes: number,
  options?: { allowScripts?: boolean; maxBytes?: number; buffer?: Uint8Array }
): { safeFilename: string; ext: string; mimeType: string } {
  const safeFilename = sanitizeSafeFilename(filename);
  const ext = extractExtension(safeFilename);
  const maxBytes = options?.maxBytes ?? MAX_UPLOAD_BYTES;
  if (sizeBytes <= 0) throw new Error(`File "${safeFilename}" is empty (0 bytes).`);
  if (sizeBytes > maxBytes) throw new Error(`File "${safeFilename}" exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`);
  if (options?.allowScripts ? isBlockedExecutableExtension(safeFilename) : isBlockedUploadExtension(safeFilename)) {
    throw new Error(`File type ".${ext || 'unknown'}" is blocked from upload for security reasons.`);
  }
  if (options?.buffer && options.buffer.length >= 4) {
    const danger = detectDangerousBinarySignature(options.buffer);
    if (danger) {
      throw new Error(`Upload rejected for "${safeFilename}": detected disguised ${danger}.`);
    }
  }
  const spec = resolveFormatFromFilename(safeFilename);
  let mimeType = spec.mimeType;
  if (options?.buffer && options.buffer.length >= 4) {
    const sigMime = detectMimeBySignature(options.buffer);
    if (sigMime) {
      if (sigMime === 'application/zip' && /\.(docx|xlsx|pptx|odt|ods|odp|epub)$/i.test(safeFilename)) {
        mimeType = spec.mimeType;
      } else if (sigMime === 'application/x-ole-storage' && /\.(doc|xls|ppt)$/i.test(safeFilename)) {
        mimeType = spec.mimeType;
      } else if (sigMime === 'video/mp4' && /\.m4a$/i.test(safeFilename)) {
        mimeType = 'audio/mp4';
      } else if (spec.category === 'other' || spec.mimeType === 'application/octet-stream') {
        mimeType = normalizeMimeType(sigMime);
      }
    }
  }
  return { safeFilename, ext: spec.ext, mimeType: normalizeMimeType(mimeType) };
}

export function inspectZipSafety(
  zip: JSZip,
  compressedSizeBytes: number,
  limits?: { maxEntries?: number; maxUncompressedBytes?: number; maxRatio?: number; maxDepth?: number }
): { entries: Array<{ name: string; dir: boolean; uncompressedSize: number; depth: number }>; totalUncompressed: number } {
  const maxEntries = limits?.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxUncompressed = limits?.maxUncompressedBytes ?? MAX_ZIP_UNCOMPRESSED_BYTES;
  const maxRatio = limits?.maxRatio ?? MAX_ZIP_COMPRESSION_RATIO;
  const maxDepth = limits?.maxDepth ?? MAX_ZIP_DEPTH;

  const files = Object.values(zip.files);
  if (files.length > maxEntries) throw new Error(`ZIP archive rejected: contains ${files.length} entries (limit is ${maxEntries}).`);

  let totalUncompressed = 0;
  const entries: Array<{ name: string; dir: boolean; uncompressedSize: number; depth: number }> = [];
  for (const entry of files) {
    const rawName = String(entry.name || '');
    const normalizedRaw = rawName.replace(/\\/g, '/');
    if (
      normalizedRaw.startsWith('/') ||
      /^[a-zA-Z]:/.test(normalizedRaw) ||
      normalizedRaw.split('/').includes('..')
    ) {
      throw new Error(`ZIP archive rejected: unsafe path "${rawName}".`);
    }
    const safeName = sanitizeSafeRelativePath(rawName.replace(/\/+$/, '') || 'entry');
    const depth = safeName.split('/').length;
    // Allow reasonable directory nesting for projects while guarding against zip-nesting bombs
    if (depth > Math.max(12, maxDepth * 4)) {
      throw new Error(`ZIP archive rejected: path nesting exceeds maximum depth (${depth}).`);
    }
    const dataMeta = (entry as any)._data;
    const uncompressedSize = typeof dataMeta?.uncompressedSize === 'number' ? dataMeta.uncompressedSize : 0;
    totalUncompressed += Math.max(0, uncompressedSize);
    if (totalUncompressed > maxUncompressed) {
      throw new Error(`ZIP archive rejected: uncompressed size exceeds ${Math.round(maxUncompressed / (1024 * 1024))} MB limit.`);
    }
    entries.push({ name: entry.dir ? `${safeName}/` : safeName, dir: entry.dir, uncompressedSize, depth });
  }
  if (compressedSizeBytes > 0 && totalUncompressed > 10 * 1024 * 1024) {
    const ratio = totalUncompressed / compressedSizeBytes;
    if (ratio > maxRatio) throw new Error(`ZIP archive rejected: suspicious compression ratio (${Math.round(ratio)}:1).`);
  }
  return { entries, totalUncompressed };
}

export function buildContentDisposition(filename: string, disposition: 'attachment' | 'inline' = 'attachment'): string {
  const safe = sanitizeSafeFilename(filename);
  const asciiFallback = safe.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export interface SignedDownloadPayload {
  fid: string;
  uid: string;
  exp: number;
}

export function mintSignedDownloadToken(userId: string, fileId: string, ttlMs = SIGNED_DOWNLOAD_DEFAULT_TTL_MS): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + Math.max(10_000, Math.min(ttlMs, 24 * 60 * 60 * 1000));
  const payload: SignedDownloadPayload = { fid: fileId, uid: userId, exp: expiresAt };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getDownloadSigningSecret()).update(body).digest('base64url');
  return { token: `${body}.${sig}`, expiresAt };
}

export function verifySignedDownloadToken(token: string, expectedFileId: string): SignedDownloadPayload | null {
  try {
    const raw = String(token || '').trim();
    const dot = raw.indexOf('.');
    if (dot <= 0) return null;
    const body = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expectedSig = crypto.createHmac('sha256', getDownloadSigningSecret()).update(body).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedDownloadPayload;
    if (!payload || payload.fid !== expectedFileId || !payload.uid || typeof payload.exp !== 'number') return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function wrapUntrustedDocumentText(filename: string, text: string): string {
  return `<untrusted_file name="${sanitizeSafeFilename(filename)}">\n${text}\n</untrusted_file>`;
}

/**
 * Strips active/scriptable elements and attributes from SVG markup
 * while preserving safe vector geometry, styles, and layout.
 */
export function sanitizeSvgContent(rawSvg: string): string {
  if (!rawSvg || typeof rawSvg !== 'string') return '';
  return rawSvg
    .replace(/<(script|foreignObject|iframe|object|embed|applet)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|applet)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(\s+(?:xlink:)?(?:href|src|action)\s*=\s*)(["'])\s*(?:javascript:|vbscript:|data:\s*text\/html)[^"']*\2/gi, '$1$2#$2')
    .replace(/(\s+(?:xlink:)?(?:href|src|action)\s*=\s*)(?:javascript:|vbscript:|data:\s*text\/html)[^\s>]+/gi, '$1"#"')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/url\s*\(\s*["']?\s*(?:javascript:|vbscript:)[^)]*\)/gi, 'none');
}

const uploadRateBuckets = new Map<string, number[]>();

/**
 * Lightweight per-user sliding-window upload rate limiter.
 */
export function checkUploadRateLimit(userId: string, maxPerMinute = 40): { allowed: boolean; retryAfterSec?: number } {
  const key = String(userId || 'anon').slice(0, 128);
  const now = Date.now();
  const windowMs = 60_000;
  const recent = (uploadRateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxPerMinute) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    uploadRateBuckets.set(key, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  uploadRateBuckets.set(key, recent);
  if (uploadRateBuckets.size > 2000) {
    for (const [k, list] of uploadRateBuckets.entries()) {
      const alive = list.filter((ts) => now - ts < windowMs);
      if (alive.length === 0) uploadRateBuckets.delete(k);
      else uploadRateBuckets.set(k, alive);
    }
  }
  return { allowed: true };
}

