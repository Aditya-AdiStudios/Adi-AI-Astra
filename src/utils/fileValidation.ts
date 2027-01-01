/**
 * File validation and optimization engine for Adi AI.
 * Handles mime-type validation, size restrictions, security checks,
 * friendly user error messages, and client-side image optimization.
 */

import {
  detectDangerousBinarySignature,
  detectMimeBySignature,
  extractExtension,
  getFormatCapabilities,
  isBlockedUploadExtension,
  normalizeMimeType,
  resolveFormatFromFilename,
  type FileFormatCategory,
} from '../shared/fileFormatRegistry';

export type FileCategory = 'image' | 'video' | 'audio' | 'document' | 'code' | 'archive' | 'unknown';

export interface ValidationOptions {
  context?: 'chat' | 'codex' | 'profile' | 'general';
  allowedCategories?: FileCategory[];
  maxSizeMB?: number;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  category: FileCategory;
  normalizedMime: string;
  suggestedAction?: string;
  limitationNote?: string;
}

function mapRegistryCategoryToFileCategory(cat: FileFormatCategory): FileCategory {
  if (cat === 'image') return 'image';
  if (cat === 'video') return 'video';
  if (cat === 'audio') return 'audio';
  if (cat === 'archive') return 'archive';
  if (cat === 'code' || cat === 'web' || cat === 'config') return 'code';
  if (cat === 'document' || cat === 'spreadsheet' || cat === 'presentation' || cat === 'data' || cat === 'subtitle' || cat === 'ebook') {
    return 'document';
  }
  return 'unknown';
}

/**
 * Sanitizes a user-supplied filename for safe display, logging, and storage keys.
 */
export function sanitizeAttachmentFileName(rawName: string, fallback = 'attachment.bin'): string {
  const cleaned = String(rawName || '')
    .replace(/\0/g, '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/\\/g, '/');
  const base = cleaned.split('/').pop()?.trim() || '';
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\.{2,}/g, '.');
  if (!safe || safe === '.' || safe === '..') return fallback;
  return safe.length > 160 ? safe.slice(0, 120) + (safe.includes('.') ? safe.slice(safe.lastIndexOf('.')).slice(0, 20) : '') : safe;
}

/**
 * Formats byte count into human-readable size string (e.g., "1.4 MB").
 */
export function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const size = bytes / Math.pow(1024, i);
  return `${size.toFixed(size >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * Extracts file extension in lowercase.
 */
export function getFileExtension(fileName: string): string {
  if (!fileName || !fileName.includes('.')) return '';
  return extractExtension(fileName);
}

/**
 * Determines category and normalized MIME type of a file using the centralized registry.
 */
export function detectFileCategory(file: File | Blob, fileName?: string): { category: FileCategory; normalizedMime: string } {
  const name = fileName || ('name' in file ? file.name : '');
  const rawType = normalizeMimeType(file.type || '');
  const spec = resolveFormatFromFilename(name, rawType);
  const category = mapRegistryCategoryToFileCategory(spec.category);

  // Prefer registry MIME when browser sends empty/generic octet-stream or image/jpg alias
  const normalizedMime =
    rawType && rawType !== 'application/octet-stream' && spec.ext !== 'jpg' && spec.ext !== 'jpeg'
      ? (spec.mimeType !== 'application/octet-stream' ? spec.mimeType : rawType)
      : spec.mimeType || rawType || 'application/octet-stream';

  return { category, normalizedMime: normalizeMimeType(normalizedMime) };
}

/**
 * Detects real image format from magic bytes (delegates to centralized registry).
 */
export function detectImageFormatBySignature(bytes: Uint8Array): string | null {
  const detected = detectMimeBySignature(bytes);
  return detected && detected.startsWith('image/') ? detected : null;
}

export function isHeicBytes(bytes: Uint8Array): boolean {
  const sig = detectImageFormatBySignature(bytes);
  return sig === 'image/heic' || sig === 'image/heif';
}

export function isHeicFileNameOrMime(name?: string, mime?: string): boolean {
  const ext = getFileExtension(name || '');
  const m = (mime || '').toLowerCase();
  return ext === 'heic' || ext === 'heif' || m === 'image/heic' || m === 'image/heif' || m.includes('heic') || m.includes('heif');
}

export async function inspectFileFormat(fileOrBlob: File | Blob): Promise<string | null> {
  try {
    const slice = await fileOrBlob.slice(0, 256).arrayBuffer();
    return detectMimeBySignature(new Uint8Array(slice));
  } catch {
    return null;
  }
}

/**
 * Async magic-byte check to catch executable files disguised with benign extensions/MIME types.
 */
export async function validateFileSignature(fileOrBlob: File | Blob, fileName?: string): Promise<{ valid: boolean; error?: string; detectedMime?: string | null }> {
  try {
    const head = new Uint8Array(await fileOrBlob.slice(0, 256).arrayBuffer());
    const danger = detectDangerousBinarySignature(head);
    if (danger) {
      return {
        valid: false,
        error: `Security check blocked "${sanitizeAttachmentFileName(fileName || ('name' in fileOrBlob ? fileOrBlob.name : 'file'))}": detected disguised ${danger}.`,
      };
    }
    const detectedMime = detectMimeBySignature(head);
    return { valid: true, detectedMime };
  } catch {
    return { valid: true, detectedMime: null };
  }
}

export async function isHeicFile(fileOrBlob: File | Blob): Promise<boolean> {
  const name = 'name' in fileOrBlob ? fileOrBlob.name : '';
  if (isHeicFileNameOrMime(name, fileOrBlob.type)) return true;
  const detected = await inspectFileFormat(fileOrBlob);
  return detected === 'image/heic' || detected === 'image/heif';
}

type Heic2AnyFn = (opts: { blob: Blob; toType: string; quality?: number }) => Promise<Blob | Blob[]>;
let heic2AnyLoaderPromise: Promise<Heic2AnyFn> | null = null;

/**
 * Lazily loads `/vendor/heic2any.min.js` at runtime via a <script> tag so the
 * large Emscripten HEIC decoder never gets parsed/bundled by Vite/Rollup.
 */
async function loadLocalHeic2Any(): Promise<Heic2AnyFn> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('HEIC conversion is only available in the browser.');
  }
  const existing = (window as unknown as { heic2any?: Heic2AnyFn }).heic2any;
  if (typeof existing === 'function') return existing;
  if (heic2AnyLoaderPromise) return heic2AnyLoaderPromise;

  heic2AnyLoaderPromise = new Promise<Heic2AnyFn>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/heic2any.min.js';
    script.async = true;
    script.onload = () => {
      const fn = (window as unknown as { heic2any?: Heic2AnyFn }).heic2any;
      if (typeof fn === 'function') {
        resolve(fn);
      } else {
        heic2AnyLoaderPromise = null;
        reject(new Error('HEIC decoder loaded without exposing heic2any.'));
      }
    };
    script.onerror = () => {
      heic2AnyLoaderPromise = null;
      reject(new Error('Failed to load local HEIC decoder (/vendor/heic2any.min.js).'));
    };
    document.head.appendChild(script);
  });
  return heic2AnyLoaderPromise;
}

/**
 * Converts HEIC/HEIF blobs to browser-renderable JPEG blobs.
 * Returns the original blob unchanged for non-HEIC images.
 */
export async function convertHeicToBrowserBlob(
  fileOrBlob: File | Blob,
  options: { toType?: 'image/jpeg' | 'image/png'; quality?: number } = {}
): Promise<{ blob: Blob; converted: boolean; mimeType: string }> {
  const heic = await isHeicFile(fileOrBlob);
  if (!heic) {
    return {
      blob: fileOrBlob,
      converted: false,
      mimeType: fileOrBlob.type || 'application/octet-stream',
    };
  }
  const toType = options.toType || 'image/jpeg';
  const quality = options.quality ?? 0.9;

  // Fast path: browsers with native HEIC decode (e.g. Safari) can render via Image/createImageBitmap directly
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(fileOrBlob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width || 1;
      canvas.height = bitmap.height || 1;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (toType === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close?.();
        const convertedBlob = await new Promise<Blob | null>((res) =>
          canvas.toBlob(res, toType, quality)
        );
        if (convertedBlob && convertedBlob.size > 0) {
          return { blob: convertedBlob, converted: true, mimeType: convertedBlob.type || toType };
        }
      }
    } catch {
      // Fall through to WASM/asm.js heic2any decoder for Chrome/Android/Firefox
    }
  }

  const heic2any = await loadLocalHeic2Any();
  const result = await heic2any({ blob: fileOrBlob, toType, quality });
  const outBlob = Array.isArray(result) ? result[0] : result;
  if (!outBlob || outBlob.size === 0) {
    throw new Error('HEIC image conversion returned an empty result.');
  }
  return { blob: outBlob, converted: true, mimeType: outBlob.type || toType };
}

/**
 * Validates a file against allowed categories, security constraints, and size limits.
 * Returns a descriptive user-facing message upon failure.
 */
export function validateFile(file: File | Blob, options: ValidationOptions = {}): ValidationResult {
  const { context = 'general' } = options;
  const fileName = 'name' in file ? file.name : 'Uploaded file';
  const ext = getFileExtension(fileName);
  const fileSize = file.size;

  // 1. Check for empty/zero-byte files
  if (fileSize <= 0) {
    return {
      valid: false,
      error: `The file "${fileName}" is empty (0 bytes) and cannot be processed.`,
      category: 'unknown',
      normalizedMime: file.type || '',
      suggestedAction: 'Please select a valid non-empty file.',
    };
  }

  // 2. Check for prohibited security-sensitive executables / launchers
  if (ext && isBlockedUploadExtension(fileName)) {
    return {
      valid: false,
      error: `Files with the extension ".${ext}" cannot be uploaded for security reasons.`,
      category: 'unknown',
      normalizedMime: 'application/x-executable',
      suggestedAction: 'Please choose an image, document, video, audio, or text file instead.',
    };
  }

  const { category, normalizedMime } = detectFileCategory(file, fileName);
  const capabilities = getFormatCapabilities(fileName, normalizedMime);

  // 3. Context-specific rules
  if (context === 'profile') {
    // Profile avatar ONLY supports images
    if (category !== 'image') {
      return {
        valid: false,
        error: `Only image files (JPEG, PNG, WEBP, GIF, SVG) can be used as a profile picture. Received: ${ext ? `.${ext}` : 'non-image file'}.`,
        category,
        normalizedMime,
        suggestedAction: 'Please choose a photo or image file.',
      };
    }
  }

  // 4. Custom allowed categories check
  if (options.allowedCategories && options.allowedCategories.length > 0) {
    if (!options.allowedCategories.includes(category)) {
      const allowedStr = options.allowedCategories.join(', ');
      return {
        valid: false,
        error: `The file "${fileName}" (${category}) is not supported in this section. Supported formats: ${allowedStr}.`,
        category,
        normalizedMime,
        suggestedAction: `Please upload one of the following formats: ${allowedStr}.`,
      };
    }
  }

  // 5. Size limits by category and context
  let defaultMaxMB = capabilities.maxSizeMB || 50;
  if (context === 'profile') {
    defaultMaxMB = 10;
  } else if (context === 'chat') {
    if (category === 'video') defaultMaxMB = Math.max(80, capabilities.maxSizeMB);
    else if (category === 'audio') defaultMaxMB = Math.max(30, capabilities.maxSizeMB);
    else if (category === 'image') defaultMaxMB = Math.max(25, capabilities.maxSizeMB);
    else defaultMaxMB = Math.max(40, capabilities.maxSizeMB);
  } else if (context === 'codex') {
    if (category === 'archive') defaultMaxMB = 60;
    else if (category === 'video') defaultMaxMB = 60;
    else defaultMaxMB = 35;
  }

  const maxMB = options.maxSizeMB || defaultMaxMB;
  const maxBytes = maxMB * 1024 * 1024;

  if (fileSize > maxBytes) {
    return {
      valid: false,
      error: `File "${fileName}" (${formatFileSize(fileSize)}) exceeds the maximum allowed size of ${maxMB} MB.`,
      category,
      normalizedMime,
      suggestedAction: `Please compress or select a file under ${maxMB} MB.`,
    };
  }

  return {
    valid: true,
    category,
    normalizedMime,
    limitationNote: capabilities.limitationNote,
  };
}

/**
 * Optimizes, resizes, and compresses images on the client side before upload/transmission.
 * Prevents massive payloads (like 12MB phone camera photos) from crashing models, stalling uploads,
 * or causing Gemini vision API timeouts, while maintaining pristine visual clarity for text and chapters.
 */
export async function compressAndOptimizeImage(
  fileOrBlob: File | Blob,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    preferredFormat?: 'image/jpeg' | 'image/webp' | 'image/png';
    targetMaxBytes?: number;
    includeDataUrl?: boolean;
  } = {}
): Promise<{
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  originalSize: number;
  compressedSize: number;
}> {
  const {
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.82,
    preferredFormat = 'image/webp',
    targetMaxBytes = 500 * 1024,
    includeDataUrl = true,
  } = options;

  const originalSize = fileOrBlob.size;
  const rawMime = (fileOrBlob.type || '').toLowerCase();

  // Pre-convert HEIC/HEIF photos into browser-renderable JPEG before canvas optimization
  let workingBlob: Blob = fileOrBlob;
  if (await isHeicFile(fileOrBlob)) {
    const conv = await convertHeicToBrowserBlob(fileOrBlob, { toType: 'image/jpeg', quality: 0.92 });
    workingBlob = conv.blob;
  }

  const mime = (workingBlob.type || rawMime).toLowerCase();

  // SVG images shouldn't be rasterized via canvas if they are vector
  if (mime.includes('svg')) {
    const dataUrl = includeDataUrl
      ? await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(new Error('Failed to read SVG image'));
          reader.readAsDataURL(workingBlob);
        })
      : '';
    return {
      blob: workingBlob,
      dataUrl,
      width: 800,
      height: 800,
      originalSize,
      compressedSize: originalSize,
    };
  }

  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(workingBlob);
    const img = new Image();

    // Set a safety timeout in case the image fails to load entirely
    const timer = setTimeout(() => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Image loading timed out. The file may be corrupt.'));
    }, 15000);

    img.onload = async () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objUrl);

      try {
        const srcW = img.naturalWidth || img.width || 1;
        const srcH = img.naturalHeight || img.height || 1;

        const encodeAttempt = (edgeW: number, edgeH: number, fmt: string, q: number): Promise<Blob | null> => {
          const ratio = Math.min(1, edgeW / srcW, edgeH / srcH);
          const width = Math.max(1, Math.round(srcW * ratio));
          const height = Math.max(1, Math.round(srcH * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { alpha: fmt === 'image/png' || fmt === 'image/webp' });
          if (!ctx) throw new Error('Canvas 2D context creation failed');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          if (fmt === 'image/jpeg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
          }
          ctx.drawImage(img, 0, 0, width, height);
          return new Promise<Blob | null>((res) => canvas.toBlob(res, fmt, q));
        };

        const getDims = (edgeW: number, edgeH: number) => {
          const ratio = Math.min(1, edgeW / srcW, edgeH / srcH);
          return {
            width: Math.max(1, Math.round(srcW * ratio)),
            height: Math.max(1, Math.round(srcH * ratio)),
          };
        };

        let targetFormat: string = preferredFormat;
        let outBlob = await encodeAttempt(maxWidth, maxHeight, targetFormat, quality);
        if (!outBlob || (targetFormat === 'image/webp' && outBlob.type !== 'image/webp')) {
          targetFormat = 'image/jpeg';
          outBlob = await encodeAttempt(maxWidth, maxHeight, targetFormat, quality);
        }
        if (!outBlob) {
          reject(new Error('Failed to generate image blob from canvas'));
          return;
        }

        let dims = getDims(maxWidth, maxHeight);

        if (targetMaxBytes > 0 && outBlob.size > targetMaxBytes && targetFormat !== 'image/png') {
          for (const q of [0.72, 0.62, 0.52]) {
            if (q >= quality) continue;
            const retry = await encodeAttempt(maxWidth, maxHeight, targetFormat, q);
            if (retry && retry.size < outBlob.size) {
              outBlob = retry;
              if (outBlob.size <= targetMaxBytes) break;
            }
          }
          if (outBlob.size > targetMaxBytes && Math.max(maxWidth, maxHeight) > 960) {
            const retryW = Math.max(960, Math.round(maxWidth * 0.78));
            const retryH = Math.max(960, Math.round(maxHeight * 0.78));
            const retry = await encodeAttempt(retryW, retryH, targetFormat, 0.68);
            if (retry && retry.size < outBlob.size) {
              outBlob = retry;
              dims = getDims(retryW, retryH);
            }
          }
        }

        // If the compressed blob is somehow larger than an already-compact original, prefer original
        const useOriginal =
          outBlob.size > originalSize &&
          originalSize <= targetMaxBytes &&
          srcW <= maxWidth &&
          srcH <= maxHeight;

        const finalBlob = useOriginal ? workingBlob : outBlob;
        const finalWidth = useOriginal ? srcW : dims.width;
        const finalHeight = useOriginal ? srcH : dims.height;

        const dataUrl = includeDataUrl
          ? await new Promise<string>((res, rej) => {
              const r = new FileReader();
              r.onload = () => res(r.result as string);
              r.onerror = () => rej(r.error);
              r.readAsDataURL(finalBlob);
            })
          : '';

        resolve({
          blob: finalBlob,
          dataUrl,
          width: finalWidth,
          height: finalHeight,
          originalSize,
          compressedSize: finalBlob.size,
        });
      } catch (canvasErr: any) {
        reject(new Error(`Failed to process image: ${canvasErr.message}`));
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objUrl);
      reject(new Error('The image file appears corrupted or unreadable. Please check the file and try again.'));
    };

    img.src = objUrl;
  });
}
