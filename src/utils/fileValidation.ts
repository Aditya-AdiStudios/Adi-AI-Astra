/**
 * File validation and optimization engine for Adi AI.
 * Handles mime-type validation, size restrictions, security checks,
 * friendly user error messages, and client-side image optimization.
 */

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
}

// Prohibited executable and potentially dangerous file extensions
const BLOCKED_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'sh', 'vbs', 'msi', 'scr', 'com', 'pif', 'hta', 'cpl', 'jar'
]);

// Known MIME mappings by extension for files with missing or generic browser MIME types
const EXTENSION_TO_MIME: Record<string, { mime: string; category: FileCategory }> = {
  // Images
  jpg: { mime: 'image/jpeg', category: 'image' },
  jpeg: { mime: 'image/jpeg', category: 'image' },
  png: { mime: 'image/png', category: 'image' },
  webp: { mime: 'image/webp', category: 'image' },
  gif: { mime: 'image/gif', category: 'image' },
  svg: { mime: 'image/svg+xml', category: 'image' },
  bmp: { mime: 'image/bmp', category: 'image' },
  heic: { mime: 'image/heic', category: 'image' },
  heif: { mime: 'image/heif', category: 'image' },
  avif: { mime: 'image/avif', category: 'image' },
  tif: { mime: 'image/tiff', category: 'image' },
  tiff: { mime: 'image/tiff', category: 'image' },
  ico: { mime: 'image/x-icon', category: 'image' },
  
  // Videos
  mp4: { mime: 'video/mp4', category: 'video' },
  webm: { mime: 'video/webm', category: 'video' },
  mov: { mime: 'video/quicktime', category: 'video' },
  m4v: { mime: 'video/x-m4v', category: 'video' },
  avi: { mime: 'video/x-msvideo', category: 'video' },
  mkv: { mime: 'video/x-matroska', category: 'video' },

  // Audio
  mp3: { mime: 'audio/mpeg', category: 'audio' },
  wav: { mime: 'audio/wav', category: 'audio' },
  ogg: { mime: 'audio/ogg', category: 'audio' },
  m4a: { mime: 'audio/mp4', category: 'audio' },
  aac: { mime: 'audio/aac', category: 'audio' },
  flac: { mime: 'audio/flac', category: 'audio' },

  // Documents & Spreadsheets & Presentations
  pdf: { mime: 'application/pdf', category: 'document' },
  doc: { mime: 'application/msword', category: 'document' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', category: 'document' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', category: 'document' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', category: 'document' },
  xls: { mime: 'application/vnd.ms-excel', category: 'document' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', category: 'document' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', category: 'document' },
  ppt: { mime: 'application/vnd.ms-powerpoint', category: 'document' },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', category: 'document' },
  epub: { mime: 'application/epub+zip', category: 'document' },
  txt: { mime: 'text/plain', category: 'document' },
  rtf: { mime: 'application/rtf', category: 'document' },
  csv: { mime: 'text/csv', category: 'document' },
  tsv: { mime: 'text/tab-separated-values', category: 'document' },
  json: { mime: 'application/json', category: 'document' },
  md: { mime: 'text/markdown', category: 'document' },
  markdown: { mime: 'text/markdown', category: 'document' },
  xml: { mime: 'application/xml', category: 'document' },
  yaml: { mime: 'application/x-yaml', category: 'document' },
  yml: { mime: 'application/x-yaml', category: 'document' },
  toml: { mime: 'text/plain', category: 'document' },
  ini: { mime: 'text/plain', category: 'document' },
  env: { mime: 'text/plain', category: 'document' },
  log: { mime: 'text/plain', category: 'document' },
  srt: { mime: 'application/x-subrip', category: 'document' },
  vtt: { mime: 'text/vtt', category: 'document' },
  tex: { mime: 'text/x-tex', category: 'document' },

  // Archives
  zip: { mime: 'application/zip', category: 'archive' },
  tar: { mime: 'application/x-tar', category: 'archive' },
  gz: { mime: 'application/gzip', category: 'archive' },

  // Source Code
  js: { mime: 'text/javascript', category: 'code' },
  mjs: { mime: 'text/javascript', category: 'code' },
  cjs: { mime: 'text/javascript', category: 'code' },
  jsx: { mime: 'text/javascript', category: 'code' },
  ts: { mime: 'text/typescript', category: 'code' },
  tsx: { mime: 'text/typescript', category: 'code' },
  html: { mime: 'text/html', category: 'code' },
  htm: { mime: 'text/html', category: 'code' },
  css: { mime: 'text/css', category: 'code' },
  scss: { mime: 'text/x-scss', category: 'code' },
  less: { mime: 'text/x-less', category: 'code' },
  vue: { mime: 'text/plain', category: 'code' },
  svelte: { mime: 'text/plain', category: 'code' },
  py: { mime: 'text/x-python', category: 'code' },
  pyw: { mime: 'text/x-python', category: 'code' },
  java: { mime: 'text/x-java-source', category: 'code' },
  c: { mime: 'text/x-c', category: 'code' },
  h: { mime: 'text/x-c', category: 'code' },
  cpp: { mime: 'text/x-c++', category: 'code' },
  hpp: { mime: 'text/x-c++', category: 'code' },
  cs: { mime: 'text/x-csharp', category: 'code' },
  php: { mime: 'text/x-php', category: 'code' },
  rb: { mime: 'text/x-ruby', category: 'code' },
  kt: { mime: 'text/x-kotlin', category: 'code' },
  swift: { mime: 'text/x-swift', category: 'code' },
  rs: { mime: 'text/rust', category: 'code' },
  go: { mime: 'text/x-go', category: 'code' },
  sql: { mime: 'text/sql', category: 'code' },
  graphql: { mime: 'application/graphql', category: 'code' },
  sh: { mime: 'text/x-sh', category: 'code' },
  ps1: { mime: 'text/plain', category: 'code' },
};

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
  return fileName.split('.').pop()?.toLowerCase().trim() || '';
}

/**
 * Determines category and normalized MIME type of a file.
 */
export function detectFileCategory(file: File | Blob, fileName?: string): { category: FileCategory; normalizedMime: string } {
  const name = fileName || ('name' in file ? file.name : '');
  const ext = getFileExtension(name);
  const rawType = (file.type || '').toLowerCase();

  // 1. Check known extension table
  if (ext && EXTENSION_TO_MIME[ext]) {
    return {
      category: EXTENSION_TO_MIME[ext].category,
      normalizedMime: EXTENSION_TO_MIME[ext].mime,
    };
  }

  // 2. Fall back to raw MIME type checking
  if (rawType.startsWith('image/')) return { category: 'image', normalizedMime: rawType };
  if (rawType.startsWith('video/')) return { category: 'video', normalizedMime: rawType };
  if (rawType.startsWith('audio/')) return { category: 'audio', normalizedMime: rawType };
  if (rawType.startsWith('text/')) return { category: 'document', normalizedMime: rawType };
  if (rawType.includes('pdf')) return { category: 'document', normalizedMime: 'application/pdf' };
  if (rawType.includes('spreadsheetml') || rawType.includes('ms-excel') || rawType.includes('opendocument.spreadsheet')) {
    return { category: 'document', normalizedMime: rawType };
  }
  if (rawType.includes('presentationml') || rawType.includes('ms-powerpoint') || rawType.includes('opendocument.presentation')) {
    return { category: 'document', normalizedMime: rawType };
  }
  if (rawType.includes('wordprocessingml') || rawType.includes('msword') || rawType.includes('opendocument.text')) {
    return { category: 'document', normalizedMime: rawType };
  }
  if (rawType.includes('zip') || rawType.includes('compressed')) return { category: 'archive', normalizedMime: 'application/zip' };

  return { category: 'unknown', normalizedMime: rawType || 'application/octet-stream' };
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);

/**
 * Detects real image format from magic bytes (PNG, JPEG, GIF, WEBP, BMP, TIFF, SVG, HEIC/HEIF, AVIF).
 */
export function detectImageFormatBySignature(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return 'image/tiff';
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (HEIC_BRANDS.has(brand)) return 'image/heic';
    for (let offset = 16; offset + 4 <= Math.min(bytes.length, 64); offset += 4) {
      const compat = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
      ).toLowerCase();
      if (compat === 'avif' || compat === 'avis') return 'image/avif';
      if (HEIC_BRANDS.has(compat)) return 'image/heic';
    }
  }
  if (bytes.length >= 5) {
    const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 256)).trimStart().toLowerCase();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
      return 'image/svg+xml';
    }
  }
  return null;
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
    return detectImageFormatBySignature(new Uint8Array(slice));
  } catch {
    return null;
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

  // 2. Check for prohibited security-sensitive executables
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: `Files with the extension ".${ext}" cannot be uploaded for security reasons.`,
      category: 'unknown',
      normalizedMime: 'application/x-executable',
      suggestedAction: 'Please choose an image, document, video, audio, or text file instead.',
    };
  }

  const { category, normalizedMime } = detectFileCategory(file, fileName);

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
  let defaultMaxMB = 50;
  if (context === 'profile') {
    defaultMaxMB = 10;
  } else if (context === 'chat') {
    if (category === 'video') defaultMaxMB = 80;
    else if (category === 'audio') defaultMaxMB = 30;
    else if (category === 'image') defaultMaxMB = 25;
    else defaultMaxMB = 40;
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
