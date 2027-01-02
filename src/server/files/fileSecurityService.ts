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

const ALLOWED_SVG_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'metadata',
  'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon',
  'text', 'tspan',
  'lineargradient', 'radialgradient', 'stop',
  'clippath', 'mask', 'pattern', 'symbol', 'use', 'marker',
  'filter', 'fegaussianblur', 'feoffset', 'femerge', 'femergenode',
  'feblend', 'fecolormatrix', 'fedropshadow', 'feflood', 'fecomposite',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'id', 'class', 'xmlns', 'xmlns:xlink', 'version', 'viewbox', 'preserveaspectratio',
  'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy',
  'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'd', 'points', 'pathlength',
  'fill', 'fill-opacity', 'fill-rule', 'clip-rule',
  'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity',
  'opacity', 'transform', 'vector-effect', 'shape-rendering', 'color',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing',
  'text-anchor', 'dominant-baseline', 'alignment-baseline',
  'offset', 'stop-color', 'stop-opacity', 'spreadmethod',
  'gradientunits', 'gradienttransform', 'patternunits', 'patterntransform',
  'clippathunits', 'maskunits', 'maskcontentunits',
  'clip-path', 'mask', 'filter', 'filterunits', 'primitiveunits',
  'stddeviation', 'in', 'in2', 'mode', 'result', 'values', 'type',
  'flood-color', 'flood-opacity', 'operator', 'k1', 'k2', 'k3', 'k4',
  'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'marker-start', 'marker-mid', 'marker-end',
  'role', 'aria-label', 'aria-hidden', 'focusable', 'tabindex',
  'href', 'xlink:href', 'style',
]);

const ALLOWED_SVG_STYLE_PROPS = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'clip-rule',
  'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity',
  'opacity', 'display', 'visibility', 'color', 'stop-color', 'stop-opacity',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor',
  'letter-spacing', 'dominant-baseline', 'mix-blend-mode',
]);

function escapeSvgAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeBasicXmlEntities(val: string): string {
  return val
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function sanitizeSvgStyleValue(rawStyle: string): string {
  const safeDecls: string[] = [];
  for (const part of rawStyle.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = decodeBasicXmlEntities(part.slice(colon + 1).trim());
    if (!ALLOWED_SVG_STYLE_PROPS.has(prop)) continue;
    if (/expression\s*\(|@import|behavior\s*:|javascript:|vbscript:|data:|https?:|\/\/|\\/i.test(val)) continue;
    if (/url\s*\(/i.test(val) && !/^url\s*\(\s*#[a-zA-Z0-9._-]+\s*\)$/i.test(val)) continue;
    safeDecls.push(`${prop}:${val}`);
  }
  return safeDecls.join(';');
}

export interface SvgSanitizeResult {
  safeSvg: string;
  removedElements: number;
  removedAttributes: number;
}

/**
 * Strict allowlist XML/SVG tokenizer-sanitizer.
 * Rejects DOCTYPE/ENTITY/CDATA/unsafe processing instructions and rebuilds SVG
 * exclusively from allowlisted elements, attributes, fragment-only refs, and safe styles.
 */
export function sanitizeSvgContentStrict(rawSvg: string): SvgSanitizeResult {
  if (!rawSvg || typeof rawSvg !== 'string') {
    throw new Error('SVG content is empty.');
  }
  const trimmed = rawSvg.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('SVG content is empty.');
  }
  if (/<!\s*(doctype|entity|element|attlist|notation)\b/i.test(trimmed)) {
    throw new Error('SVG rejected: DTD/ENTITY declarations are not allowed.');
  }
  if (/<!\[cdata\[/i.test(trimmed)) {
    throw new Error('SVG rejected: CDATA sections are not allowed.');
  }
  if (/<\?(?!xml\b)/i.test(trimmed)) {
    throw new Error('SVG rejected: XML processing instructions are not allowed.');
  }
  if (!/<svg\b/i.test(trimmed)) {
    throw new Error('SVG rejected: missing root <svg> element.');
  }

  let removedElements = 0;
  let removedAttributes = 0;
  const output: string[] = [];
  const skipStack: string[] = [];
  const openStack: string[] = [];

  // Strip optional <?xml ...?> prolog and HTML/XML comments safely
  const source = trimmed
    .replace(/^\s*<\?xml\b[^?]*\?>\s*/i, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:._-]*)((?:\s+(?:[^>"']|"[^"]*"|'[^']*')*?)?)(\/?)\s*>|([^<]+)/g;
  let match: RegExpExecArray | null;
  let lastIndex = 0;
  let sawRootSvg = false;

  while ((match = tokenRe.exec(source)) !== null) {
    if (match.index > lastIndex) {
      const gap = source.slice(lastIndex, match.index);
      if (gap.includes('<')) {
        throw new Error('SVG rejected: malformed markup detected.');
      }
    }
    lastIndex = tokenRe.lastIndex;

    const [, closingSlash, rawTagName, rawAttrs = '', selfClosing, textNode] = match;

    if (textNode !== undefined) {
      if (skipStack.length === 0) {
        // Preserve plain text inside safe text/title/desc elements; escape any angle brackets
        const safeText = textNode.replace(/</g, '&lt;').replace(/>/g, '&gt;');
        output.push(safeText);
      }
      continue;
    }

    const tag = rawTagName.toLowerCase();

    if (closingSlash) {
      if (skipStack.length > 0 && skipStack[skipStack.length - 1] === tag) {
        skipStack.pop();
        continue;
      }
      if (skipStack.length > 0) continue;
      if (ALLOWED_SVG_ELEMENTS.has(tag)) {
        const idx = openStack.lastIndexOf(tag);
        if (idx !== -1) {
          openStack.splice(idx, 1);
          output.push(`</${rawTagName}>`);
        }
      }
      continue;
    }

    if (skipStack.length > 0 || !ALLOWED_SVG_ELEMENTS.has(tag)) {
      removedElements++;
      if (!selfClosing) {
        skipStack.push(tag);
      }
      continue;
    }

    if (tag === 'svg') {
      sawRootSvg = true;
    }

    const serializedAttrs: string[] = [];
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9:._-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRe.exec(rawAttrs)) !== null) {
      const attrRawName = attrMatch[1];
      const attrName = attrRawName.toLowerCase();
      const attrRawVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';

      if (attrName.startsWith('on') || !ALLOWED_SVG_ATTRS.has(attrName)) {
        removedAttributes++;
        continue;
      }

      const decoded = decodeBasicXmlEntities(attrRawVal).trim();

      if (attrName === 'href' || attrName === 'xlink:href') {
        if (!/^#[a-zA-Z0-9._-]+$/.test(decoded)) {
          removedAttributes++;
          continue;
        }
        serializedAttrs.push(`${attrRawName}="${escapeSvgAttr(decoded)}"`);
        continue;
      }

      if (attrName === 'style') {
        const cleanStyle = sanitizeSvgStyleValue(decoded);
        if (cleanStyle) {
          serializedAttrs.push(`style="${escapeSvgAttr(cleanStyle)}"`);
        } else {
          removedAttributes++;
        }
        continue;
      }

      // Guard presentation attrs against url(external) or script schemes
      if (/(?:javascript|vbscript):|data\s*:\s*text\/html|expression\s*\(/i.test(decoded)) {
        removedAttributes++;
        continue;
      }
      if (/url\s*\(/i.test(decoded) && !/^\s*url\s*\(\s*#[a-zA-Z0-9._-]+\s*\)\s*$/i.test(decoded)) {
        removedAttributes++;
        continue;
      }
      if ((attrName === 'xmlns' || attrName === 'xmlns:xlink') && !/^https?:\/\/www\.w3\.org\//i.test(decoded)) {
        removedAttributes++;
        continue;
      }

      serializedAttrs.push(`${attrRawName}="${escapeSvgAttr(decoded)}"`);
    }

    const attrStr = serializedAttrs.length > 0 ? ` ${serializedAttrs.join(' ')}` : '';
    if (selfClosing) {
      output.push(`<${rawTagName}${attrStr}/>`);
    } else {
      openStack.push(tag);
      output.push(`<${rawTagName}${attrStr}>`);
    }
  }

  if (lastIndex < source.length && source.slice(lastIndex).includes('<')) {
    throw new Error('SVG rejected: trailing malformed markup detected.');
  }

  // Close any unclosed safe elements cleanly
  while (openStack.length > 0) {
    const tag = openStack.pop()!;
    output.push(`</${tag}>`);
  }

  const safeSvg = output.join('').trim();
  if (!sawRootSvg || !/<svg\b/i.test(safeSvg)) {
    throw new Error('SVG rejected: no safe SVG root remained after sanitization.');
  }
  return { safeSvg, removedElements, removedAttributes };
}

/**
 * Returns strictly allowlist-sanitized SVG markup or throws on unsafe/unparseable XML.
 */
export function sanitizeSvgContent(rawSvg: string): string {
  return sanitizeSvgContentStrict(rawSvg).safeSvg;
}

const uploadRateBuckets = new Map<string, number[]>();
const uploadFailureBuckets = new Map<string, number[]>();
const activeUploadSlots = new Map<string, number>();

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec?: number;
  distributed: boolean;
  backend: 'supabase' | 'local_fallback';
}

/**
 * Lightweight synchronous per-process sliding-window upload rate limiter.
 * Retained for local/fallback checks and unit tests.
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

/**
 * Shared rate limiter using persistentStore (Supabase KV) across serverless instances
 * when configured, falling back conservatively to process-local limiting otherwise.
 */
export async function checkDistributedUploadRateLimit(
  userId: string,
  scope: string,
  maxPerMinute = 40
): Promise<RateLimitResult> {
  const cleanUser = String(userId || 'anon').replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 96);
  const cleanScope = String(scope || 'upload').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 32);
  const compositeKey = `${cleanScope}:${cleanUser}`;
  const now = Date.now();
  const windowMs = 60_000;

  try {
    const { detectPersistentBackendMode, kvGet, kvSet } = await import('../storage/persistentStore.js');
    const mode = await detectPersistentBackendMode();
    if (mode === 'supabase_tables' || mode === 'supabase_kv') {
      const bucket = await kvGet<{ timestamps: number[] }>('rate_limits', compositeKey);
      const recent = Array.isArray(bucket?.timestamps)
        ? bucket!.timestamps.filter((ts) => typeof ts === 'number' && now - ts < windowMs)
        : [];
      if (recent.length >= maxPerMinute) {
        const oldest = recent[0];
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        return { allowed: false, retryAfterSec, distributed: true, backend: 'supabase' };
      }
      recent.push(now);
      await kvSet('rate_limits', compositeKey, { timestamps: recent.slice(-maxPerMinute) });
      return { allowed: true, distributed: true, backend: 'supabase' };
    }
  } catch {
    // Fall through to conservative local limiter
  }

  const localMax = Math.max(1, Math.min(maxPerMinute, 60));
  const local = checkUploadRateLimit(compositeKey, localMax);
  return { ...local, distributed: false, backend: 'local_fallback' };
}

export function recordUploadFailure(userId: string): void {
  const key = String(userId || 'anon').slice(0, 128);
  const now = Date.now();
  const windowMs = 5 * 60_000;
  const recent = (uploadFailureBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  recent.push(now);
  uploadFailureBuckets.set(key, recent.slice(-50));
}

export function isUploadAbuseBlocked(userId: string, maxFailuresIn5Min = 20): { blocked: boolean; retryAfterSec?: number } {
  const key = String(userId || 'anon').slice(0, 128);
  const now = Date.now();
  const windowMs = 5 * 60_000;
  const recent = (uploadFailureBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  uploadFailureBuckets.set(key, recent);
  if (recent.length >= maxFailuresIn5Min) {
    const oldest = recent[0];
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
  }
  return { blocked: false };
}

export function acquireUploadSlot(userId: string, maxConcurrent = 6): boolean {
  const key = String(userId || 'anon').slice(0, 128);
  const cur = activeUploadSlots.get(key) || 0;
  if (cur >= maxConcurrent) return false;
  activeUploadSlots.set(key, cur + 1);
  return true;
}

export function releaseUploadSlot(userId: string): void {
  const key = String(userId || 'anon').slice(0, 128);
  const cur = activeUploadSlots.get(key) || 0;
  if (cur <= 1) activeUploadSlots.delete(key);
  else activeUploadSlots.set(key, cur - 1);
}


