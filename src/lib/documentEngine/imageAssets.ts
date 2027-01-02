/**
 * Shared browser + Node image asset resolver, security validator, dimension reader,
 * and document integrity inspector for Adi AI PDF & DOCX generation.
 */

export interface DocumentImageAsset {
  id?: string;
  label?: string;
  fileName?: string;
  url: string;
  mimeType?: string;
  caption?: string;
  width?: number;
  height?: number;
  /** Optional raw bytes when already available in memory (Node tests or local blobs). */
  bytes?: Uint8Array;
}

export interface ResolvedImageData {
  bytes: Uint8Array;
  dataUrl: string;
  mimeType: string;
  format: "PNG" | "JPEG" | "GIF" | "BMP";
  docxType: "png" | "jpg" | "gif" | "bmp";
  widthPx: number;
  heightPx: number;
  sourceLabel: string;
}

export interface ImageEmbeddingFailure {
  ref: string;
  alt: string;
  reason: string;
}

export interface ImageEmbeddingDiagnostics {
  context: "pdf" | "docx";
  requested: number;
  embedded: number;
  failed: number;
  autoAppended: number;
  sources: string[];
  failures: ImageEmbeddingFailure[];
}

export interface DocumentValidationReport {
  valid: boolean;
  hasMagicHeader: boolean;
  imageCount: number;
  errors: string[];
}

const FABRICATED_URL_PATTERNS: RegExp[] = [
  /files\.oaiusercontent\.com/i,
  /oaiusercontent\.com/i,
  /example\.com\/(?:image|img|photo|file)/i,
  /via\.placeholder\.com/i,
  /placehold\.it/i,
  /dummyimage\.com/i,
];

export function isFabricatedExternalUrl(url: string): boolean {
  const s = (url || "").trim();
  if (!s) return true;
  if (FABRICATED_URL_PATTERNS.some((re) => re.test(s))) return true;
  if (/^https?:\/\/(?:file|attachment|upload)[-_]?\d+\b/i.test(s)) return true;
  return false;
}

export function isAllowedRemoteImageUrl(url: string): boolean {
  const s = (url || "").trim();
  if (!s || isFabricatedExternalUrl(s)) return false;
  if (/^(?:javascript|vbscript|file):/i.test(s)) return false;
  if (s.startsWith("data:image/")) return true;
  if (s.startsWith("blob:")) return true;
  if (s.startsWith("idb-media:") || s.startsWith("idb-img:")) return true;
  if (s.startsWith("/api/files/") || s.startsWith("/api/media/")) return true;
  if (s.startsWith("http://") || s.startsWith("https://")) {
    try {
      const parsed = new URL(s);
      const host = parsed.hostname.toLowerCase();
      // Reject internal/link-local hosts to prevent SSRF during browser/server fetch
      if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "0.0.0.0" ||
        host === "169.254.169.254" ||
        host.endsWith(".local")
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Redacts signed tokens, query parameters, and large base64 payloads for safe diagnostics logs.
 */
export function sanitizeRefForLog(ref: string): string {
  const s = (ref || "").trim();
  if (!s) return "(empty)";
  if (s.startsWith("data:")) {
    const semi = s.indexOf(",");
    return semi !== -1 ? `${s.slice(0, Math.min(semi, 40))},[base64-redacted]` : "data:[redacted]";
  }
  if (s.startsWith("blob:")) return "blob:[local]";
  if (s.includes("?")) {
    const [base, query] = s.split("?", 2);
    if (/token|sig|signature|key|auth|x-goog|x-amz/i.test(query)) {
      return `${base}?[redacted]`;
    }
    return `${base}?${query.slice(0, 48)}`;
  }
  return s.length > 96 ? `${s.slice(0, 93)}...` : s;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, "");
  if (typeof atob === "function") {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // Node fallback without atob
  const buf = (globalThis as any).Buffer?.from(clean, "base64");
  if (buf) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  throw new Error("Base64 decoding is unavailable in this environment.");
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  const Buf = (globalThis as any).Buffer;
  if (Buf) return Buf.from(bytes).toString("base64");
  throw new Error("Base64 encoding is unavailable in this environment.");
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${uint8ArrayToBase64(bytes)}`;
}

export function parseDataUrl(dataUrl: string): { mimeType: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/i.exec((dataUrl || "").trim());
  if (!match) return null;
  try {
    return {
      mimeType: match[1].toLowerCase().trim(),
      bytes: base64ToUint8Array(match[2]),
    };
  } catch {
    return null;
  }
}

export function detectBytesImageMime(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  return null;
}

/**
 * Pure binary image dimension parser (works identically in browser and Node without DOM/Canvas).
 * Supports PNG, GIF, BMP, JPEG (SOF0/SOF1/SOF2), and basic WEBP.
 */
export function readImageDimensionsFromBytes(bytes: Uint8Array): { width: number; height: number } | null {
  if (!bytes || bytes.length < 10) return null;

  // PNG: 8-byte signature + IHDR chunk (width @ 16, height @ 20, big-endian uint32)
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { width, height };
  }

  // GIF: "GIF87a" or "GIF89a" (width @ 6, height @ 8, little-endian uint16)
  if (
    bytes.length >= 10 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (width > 0 && height > 0) return { width, height };
  }

  // BMP: "BM" (width @ 18, height @ 22, little-endian int32)
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = Math.abs(view.getInt32(18, true));
    const height = Math.abs(view.getInt32(22, true));
    if (width > 0 && height > 0) return { width, height };
  }

  // JPEG: scan SOF markers (0xFFC0..0xFFC3, 0xFFC5..0xFFC7, 0xFFC9..0xFFCB, 0xFFCD..0xFFCF)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (len < 2 || i + 2 + len > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        if (width > 0 && height > 0) return { width, height };
        break;
      }
      i += 2 + len;
    }
  }

  // WEBP VP8X / VP8L / VP8
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8X") {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      if (width > 0 && height > 0) return { width, height };
    } else if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = ((bytes[26] | (bytes[27] << 8)) & 0x3fff);
      const height = ((bytes[28] | (bytes[29] << 8)) & 0x3fff);
      if (width > 0 && height > 0) return { width, height };
    }
  }

  return null;
}

/**
 * Matches a markdown/HTML image reference (`attachment:1`, `image-2`, `file-1`, filename, or URL)
 * to one of the uploaded `DocumentImageAsset` items.
 */
export function matchImageRefToAsset(
  ref: string,
  alt: string,
  assets: DocumentImageAsset[],
  explicitIndex?: number
): DocumentImageAsset | null {
  if (!assets || assets.length === 0) return null;

  if (typeof explicitIndex === "number" && explicitIndex >= 1 && explicitIndex <= assets.length) {
    return assets[explicitIndex - 1];
  }

  const trimmed = (ref || "").trim();
  const lower = trimmed.toLowerCase();

  // Exact URL or ID match
  const exact = assets.find(
    (a) =>
      (a.url && a.url === trimmed) ||
      (a.id && a.id.toLowerCase() === lower) ||
      (a.fileName && a.fileName.toLowerCase() === lower) ||
      (a.label && a.label.toLowerCase() === lower)
  );
  if (exact) return exact;

  // attachment:N, image:N, img-N, file-N, or fabricated https://files.oaiusercontent.com/file-N
  const numMatch = /(?:attachment|image|img|photo|file)[:\-_/\s]*(\d+)/i.exec(trimmed);
  if (numMatch) {
    const idx = parseInt(numMatch[1], 10);
    if (idx >= 1 && idx <= assets.length) {
      return assets[idx - 1];
    }
  }

  // Ordinal hint inside alt text (e.g. "Moon Image 2")
  const altNumMatch = /(?:image|img|photo|pic|picture|figure|fig)[\s#\-_]*(\d+)/i.exec(alt || "");
  if (altNumMatch) {
    const idx = parseInt(altNumMatch[1], 10);
    if (idx >= 1 && idx <= assets.length) {
      return assets[idx - 1];
    }
  }

  // Partial filename match
  if (lower) {
    const fileMatch = assets.find(
      (a) => a.fileName && lower.includes(a.fileName.toLowerCase())
    );
    if (fileMatch) return fileMatch;
  }

  return null;
}

/**
 * Selects a subset of uploaded assets when the user explicitly requests ordinals
 * (e.g., "only use the first and third photos", "use image 2"). Returns all assets otherwise.
 */
export function selectAssetsForUserRequest(
  userRequest: string,
  assets: DocumentImageAsset[]
): DocumentImageAsset[] {
  if (!assets || assets.length <= 1 || !userRequest) return assets || [];
  const lower = userRequest.toLowerCase();
  if (/\b(?:all|every|each)\s+(?:of\s+the\s+)?(?:images?|photos?|pictures?|uploads?)\b/i.test(lower)) {
    return assets;
  }

  const chosen = new Set<number>();
  const wordToIdx: Record<string, number> = {
    first: 1, "1st": 1, one: 1,
    second: 2, "2nd": 2, two: 2,
    third: 3, "3rd": 3, three: 3,
    fourth: 4, "4th": 4, four: 4,
    fifth: 5, "5th": 5, five: 5,
    last: assets.length,
  };

  if (/\bonly\b|\bjust\b|\bselect\b|\buse\s+(?:the\s+)?(?:first|second|third|fourth|fifth|last|\d+)/i.test(lower)) {
    for (const [word, idx] of Object.entries(wordToIdx)) {
      const re = new RegExp(`\\b${word}\\b`, "i");
      if (re.test(lower) && idx >= 1 && idx <= assets.length) {
        chosen.add(idx - 1);
      }
    }
    const numRe = /\b(?:image|photo|pic|picture|number|#)\s*(\d+)\b/gi;
    let m: RegExpExecArray | null;
    while ((m = numRe.exec(lower)) !== null) {
      const idx = parseInt(m[1], 10);
      if (idx >= 1 && idx <= assets.length) chosen.add(idx - 1);
    }
  }

  if (chosen.size === 0) return assets;
  return Array.from(chosen)
    .sort((a, b) => a - b)
    .map((idx) => assets[idx]);
}

async function convertBytesViaBrowserCanvas(
  bytes: Uint8Array,
  mimeType: string
): Promise<{ bytes: Uint8Array; mimeType: "image/png" | "image/jpeg"; width: number; height: number } | null> {
  if (typeof document === "undefined" || typeof Image === "undefined" || typeof Blob === "undefined") {
    return null;
  }
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
    type: mimeType || "image/png",
  });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const maxPx = 1400;
    const w = img.naturalWidth || 1;
    const h = img.naturalHeight || 1;
    const scale = Math.min(1, maxPx / Math.max(w, h));
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const useJpeg = mimeType.includes("jpeg") || mimeType.includes("jpg") || mimeType.includes("heic");
    if (useJpeg) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.drawImage(img, 0, 0, outW, outH);
    const outMime: "image/png" | "image/jpeg" = useJpeg ? "image/jpeg" : "image/png";
    const dataUrl = canvas.toDataURL(outMime, 0.9);
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) return null;
    return { bytes: parsed.bytes, mimeType: outMime, width: outW, height: outH };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function finalizeResolvedBytes(
  bytes: Uint8Array,
  rawMime: string,
  sourceLabel: string,
  hintW?: number,
  hintH?: number
): ResolvedImageData | null {
  const detectedMime = detectBytesImageMime(bytes) || rawMime || "image/png";
  if (detectedMime === "image/webp" || detectedMime === "image/svg+xml" || detectedMime === "image/heic") {
    return null;
  }
  const isJpeg = detectedMime === "image/jpeg" || detectedMime === "image/jpg";
  const isGif = detectedMime === "image/gif";
  const isBmp = detectedMime === "image/bmp";
  const format: "PNG" | "JPEG" | "GIF" | "BMP" = isJpeg
    ? "JPEG"
    : isGif
      ? "GIF"
      : isBmp
        ? "BMP"
        : "PNG";
  const docxType: "png" | "jpg" | "gif" | "bmp" = isJpeg
    ? "jpg"
    : isGif
      ? "gif"
      : isBmp
        ? "bmp"
        : "png";
  const normalizedMime = isJpeg
    ? "image/jpeg"
    : isGif
      ? "image/gif"
      : isBmp
        ? "image/bmp"
        : "image/png";

  const dims = readImageDimensionsFromBytes(bytes);
  const widthPx = dims?.width || hintW || 600;
  const heightPx = dims?.height || hintH || 400;

  return {
    bytes,
    dataUrl: bytesToDataUrl(bytes, normalizedMime),
    mimeType: normalizedMime,
    format,
    docxType,
    widthPx,
    heightPx,
    sourceLabel,
  };
}

/**
 * Resolves an image reference (or matched `DocumentImageAsset`) into verified binary bytes
 * compatible with both jsPDF and docx in browser AND headless Node environments.
 */
export async function resolveDocumentImageAsset(
  ref: string,
  alt: string,
  assets: DocumentImageAsset[] = [],
  explicitIndex?: number
): Promise<{ data?: ResolvedImageData; error?: string; resolvedAsset?: DocumentImageAsset }> {
  const matched = matchImageRefToAsset(ref, alt, assets, explicitIndex);
  const targetUrl = matched?.url || (ref || "").trim();
  const label = matched?.fileName || matched?.label || alt || sanitizeRefForLog(targetUrl);

  // If the matched asset already carries verified raw bytes (e.g., Node/memory buffer)
  if (matched?.bytes && matched.bytes.byteLength > 0) {
    let bytes = matched.bytes;
    let mime = detectBytesImageMime(bytes) || matched.mimeType || "image/png";
    let w = matched.width;
    let h = matched.height;
    if (mime === "image/webp" || mime === "image/heic" || mime === "image/svg+xml") {
      const converted = await convertBytesViaBrowserCanvas(bytes, mime);
      if (converted) {
        bytes = converted.bytes;
        mime = converted.mimeType;
        w = converted.width;
        h = converted.height;
      } else {
        return { error: `Unsupported image format (${mime}) for ${label}.` };
      }
    }
    const finalized = finalizeResolvedBytes(bytes, mime, label, w, h);
    if (finalized) return { data: finalized, resolvedAsset: matched };
    return { error: `Failed to parse embedded bytes for ${label}.` };
  }

  if (!targetUrl) {
    return { error: `Missing image source for "${alt || "image"}".` };
  }

  if (isFabricatedExternalUrl(targetUrl)) {
    return { error: `Blocked fabricated or invalid image URL (${sanitizeRefForLog(targetUrl)}).` };
  }

  // Case 1: Inline data URL
  if (targetUrl.startsWith("data:")) {
    const parsed = parseDataUrl(targetUrl);
    if (!parsed) return { error: `Malformed data URL for ${label}.` };
    let { bytes, mimeType } = parsed;
    let w = matched?.width;
    let h = matched?.height;
    const detected = detectBytesImageMime(bytes) || mimeType;
    if (detected === "image/webp" || detected === "image/heic" || detected === "image/svg+xml") {
      const converted = await convertBytesViaBrowserCanvas(bytes, detected);
      if (!converted) return { error: `Could not convert ${detected} image for ${label}.` };
      bytes = converted.bytes;
      mimeType = converted.mimeType;
      w = converted.width;
      h = converted.height;
    }
    const finalized = finalizeResolvedBytes(bytes, mimeType, label, w, h);
    if (!finalized) return { error: `Unsupported data URL format for ${label}.` };
    return { data: finalized, resolvedAsset: matched || undefined };
  }

  // Case 2: IndexedDB cached media reference (browser only)
  if (targetUrl.startsWith("idb-media:") || targetUrl.startsWith("idb-img:")) {
    try {
      const { resolveVerifiedAttachment } = await import("../../services/mediaStorage");
      const resolved = await resolveVerifiedAttachment(
        targetUrl,
        { fileName: label, mimeType: matched?.mimeType },
        { provider: "generic" }
      );
      if (resolved.ok === false) {
        return { error: resolved.reason || `Local cached image not found for ${label}.` };
      }
      const found = { data: resolved.data, mimeType: resolved.mimeType };
      let bytes = base64ToUint8Array(found.data);
      let mime = detectBytesImageMime(bytes) || found.mimeType || "image/png";
      let w = matched?.width;
      let h = matched?.height;
      if (mime === "image/webp" || mime === "image/heic" || mime === "image/svg+xml") {
        const converted = await convertBytesViaBrowserCanvas(bytes, mime);
        if (!converted) return { error: `Could not rasterize ${mime} image for ${label}.` };
        bytes = converted.bytes;
        mime = converted.mimeType;
        w = converted.width;
        h = converted.height;
      }
      const finalized = finalizeResolvedBytes(bytes, mime, label, w, h);
      if (!finalized) return { error: `Invalid image bytes in local cache for ${label}.` };
      return { data: finalized, resolvedAsset: matched || undefined };
    } catch (err: any) {
      return { error: `Failed reading local cached image ${label}: ${err?.message || "unknown error"}` };
    }
  }

  if (!isAllowedRemoteImageUrl(targetUrl)) {
    return { error: `Blocked disallowed or unresolvable image URL (${sanitizeRefForLog(targetUrl)}).` };
  }

  // Case 3: blob:, /api/files/, /api/media/, or safe https:// URL
  try {
    const headers: Record<string, string> = {};
    if (targetUrl.startsWith("/api/files/")) {
      const { auth } = await import("../../services/firebase");
      const fbUser = auth?.currentUser;
      if (fbUser && !fbUser.isAnonymous) {
        const token = await fbUser.getIdToken();
        headers.Authorization = `Bearer ${token}`;
      }
    }

    let fetchUrl = targetUrl;
    if (targetUrl.startsWith("/api/")) {
      const { resolveApiUrl } = await import("../../config/api");
      fetchUrl = resolveApiUrl(targetUrl);
    }

    const resp = await fetch(fetchUrl, { headers });
    if (!resp.ok) {
      return { error: `HTTP ${resp.status} while fetching image ${label}.` };
    }
    const buf = await resp.arrayBuffer();
    let bytes: Uint8Array = new Uint8Array(buf);
    let mime =
      detectBytesImageMime(bytes) ||
      (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() ||
      matched?.mimeType ||
      "image/png";
    let w = matched?.width;
    let h = matched?.height;

    if (mime === "image/webp" || mime === "image/heic" || mime === "image/svg+xml") {
      const converted = await convertBytesViaBrowserCanvas(bytes, mime);
      if (!converted) return { error: `Could not convert ${mime} image for ${label}.` };
      bytes = converted.bytes;
      mime = converted.mimeType;
      w = converted.width;
      h = converted.height;
    }

    const finalized = finalizeResolvedBytes(bytes, mime, label, w, h);
    if (!finalized) return { error: `Unsupported image payload for ${label}.` };
    return { data: finalized, resolvedAsset: matched || undefined };
  } catch (err: any) {
    return { error: `Failed to fetch image ${label}: ${err?.message || "network error"}` };
  }
}

/**
 * Inspects generated PDF bytes to verify the `%PDF-` signature and count real embedded image XObjects.
 */
export function inspectPdfBytes(bytes: Uint8Array): { validPdf: boolean; imageObjectCount: number } {
  if (!bytes || bytes.byteLength < 500) {
    return { validPdf: false, imageObjectCount: 0 };
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
  if (magic !== "%PDF-") {
    return { validPdf: false, imageObjectCount: 0 };
  }
  const text = new TextDecoder("latin1").decode(bytes);
  const matches = text.match(/\/Subtype\s*\/Image\b/g);
  return { validPdf: true, imageObjectCount: matches ? matches.length : 0 };
}

/**
 * Inspects generated DOCX ZIP bytes to verify the `PK\x03\x04` header and list `word/media/*` entries.
 */
export async function inspectZipMediaEntries(
  bytes: Uint8Array
): Promise<{ validZip: boolean; mediaEntries: string[] }> {
  if (!bytes || bytes.byteLength < 200 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return { validZip: false, mediaEntries: [] };
  }
  try {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(bytes);
    const mediaEntries = Object.keys(zip.files).filter(
      (name) => name.startsWith("word/media/") && !zip.files[name].dir
    );
    return { validZip: true, mediaEntries };
  } catch {
    return { validZip: false, mediaEntries: [] };
  }
}

/**
 * Logs structured, redacted image embedding diagnostics without exposing tokens or base64 data.
 */
export function logImageEmbeddingDiagnostics(diagnostics: ImageEmbeddingDiagnostics): void {
  const safeReport = {
    context: diagnostics.context,
    requested: diagnostics.requested,
    embedded: diagnostics.embedded,
    failed: diagnostics.failed,
    autoAppended: diagnostics.autoAppended,
    sources: diagnostics.sources.map((s) => sanitizeRefForLog(s)),
    failures: diagnostics.failures.map((f) => ({
      ref: sanitizeRefForLog(f.ref),
      alt: f.alt,
      reason: f.reason,
    })),
  };
  console.info("[DocumentEngine:ImageEmbedding]", safeReport);
}
