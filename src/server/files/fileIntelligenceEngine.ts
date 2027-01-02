import { execFile } from 'child_process';
import crypto from 'crypto';
import { diffLines } from 'diff';
import fs from 'fs';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import path from 'path';
import readline from 'readline';
import { promisify } from 'util';

import { createBoundedCache } from '../core/boundedCache.js';
import { getPersistentDataDir } from '../storage/persistentStore.js';
import { detectDangerousBinarySignature, inferMimeTypeFromRegistry, isTextBasedFormat } from '../../shared/fileFormatRegistry.js';
import { renderEpubBuffer, renderOdtBuffer, renderRtfContent, renderStyledDocxBuffer, renderStyledHtml, renderStyledPdfBuffer, renderSubtitles, type DocumentColorTheme, type DocumentTemplateKind } from './documentRenderer.js';
import { inspectZipSafety, MAX_UPLOAD_BYTES, sanitizeSafeFilename, sanitizeSvgContent } from './fileSecurityService.js';
import { renderOdpBuffer, renderPresentationPdfBuffer, renderStyledPptxBuffer, type SlideSpec, type SlideThemeName } from './presentationEngine.js';
import { parseXlsxForPreview, renderOdsBuffer, renderStyledXlsxBuffer, summarizeSheetStatistics, type SheetSpec } from './spreadsheetEngine.js';

let excelJsLoader: Promise<any> | null = null;
let mammothLoader: Promise<any> | null = null;
function loadExcelJS() {
  if (!excelJsLoader) excelJsLoader = import('exceljs').then((m: any) => m.default || m);
  return excelJsLoader;
}
function loadMammoth() {
  if (!mammothLoader) mammothLoader = import('mammoth').then((m: any) => m.default || m);
  return mammothLoader;
}

const execFileAsync = promisify(execFile);

export function getUserFilesRoot(): string {
  const custom = (process.env.ADI_FILES_DIR || '').trim();
  const root = custom ? path.resolve(custom) : path.resolve(getPersistentDataDir(), '.adi_user_files');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

/**
 * Returns true only when an explicit durable directory is configured (never ephemeral os.tmpdir()).
 */
export function isDurableVaultStorage(): boolean {
  return Boolean((process.env.ADI_FILES_DIR || process.env.ADI_PERSISTENT_DATA_DIR || '').trim());
}

export type SupportedFileFormat =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'csv'
  | 'txt'
  | 'json'
  | 'xml'
  | 'md'
  | 'pptx'
  | 'zip'
  | 'image'
  | 'audio'
  | 'video'
  | 'other';

export interface StoredFileRecord {
  id: string;
  userId: string;
  filename: string;
  relativePath: string;
  ext: string;
  format: SupportedFileFormat;
  mimeType: string;
  size: number;
  createdAt: number;
  updatedAt: number;
  folder?: string;
}

export interface FileJobRecord {
  id: string;
  userId: string;
  type: 'index' | 'summarize' | 'convert' | 'extract_zip' | 'create_zip';
  status: 'queued' | 'running' | 'completed' | 'failed';
  progressPct: number;
  fileId?: string;
  result?: any;
  error?: string;
  createdAt: number;
  completedAt?: number;
}

const fileJobs = createBoundedCache<string, FileJobRecord>({
  maxEntries: 100,
  ttlMs: 15 * 60 * 1000,
});

export function sanitizeUserNamespace(userId: string): string {
  const safe = String(userId || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safe || safe === '.' || safe === '..') {
    throw new Error('Invalid user identity for file vault.');
  }
  return safe;
}

function getUserDir(userId: string): string {
  const dir = path.resolve(getUserFilesRoot(), sanitizeUserNamespace(userId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function resolveUserFilePath(userId: string, relPath: string): string {
  const root = getUserDir(userId);
  const cleaned = String(relPath || '').replace(/^[/\\]+/, '');
  const resolved = path.resolve(root, cleaned);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Access denied: path escapes user file directory.');
  }
  return resolved;
}

function resolveUserPath(userId: string, relPath: string): string {
  return resolveUserFilePath(userId, relPath);
}

function getIndexPath(userId: string): string {
  return path.join(getUserDir(userId), '.adi_file_index.json');
}

function loadUserIndex(userId: string): StoredFileRecord[] {
  const idxPath = getIndexPath(userId);
  try {
    if (fs.existsSync(idxPath)) {
      const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {}
  return [];
}

function saveUserIndex(userId: string, records: StoredFileRecord[]) {
  const idxPath = getIndexPath(userId);
  const tmpPath = `${idxPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(records, null, 2), 'utf8');
  fs.renameSync(tmpPath, idxPath);
}

export function detectFileFormat(filename: string, mimeType = ''): SupportedFileFormat {
  const ext = path.extname(filename).toLowerCase().replace('.', '');
  if (ext === 'pdf' || mimeType === 'application/pdf') return 'pdf';
  if (ext === 'docx' || ext === 'doc' || mimeType.includes('wordprocessingml')) return 'docx';
  if (ext === 'xlsx' || ext === 'xls' || ext === 'ods' || mimeType.includes('spreadsheetml')) return 'xlsx';
  if (ext === 'csv' || ext === 'tsv' || mimeType === 'text/csv') return 'csv';
  if (['txt', 'log', 'rtf', 'srt', 'vtt'].includes(ext)) return 'txt';
  if (ext === 'json' || ext === 'webmanifest' || ext === 'geojson') return 'json';
  if (ext === 'xml' || ext === 'svg' || ext === 'html' || ext === 'htm') return 'xml';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'pptx' || ext === 'ppt' || ext === 'odp' || mimeType.includes('presentationml')) return 'pptx';
  if (ext === 'zip' || ext === 'epub' || ext === 'odt') return 'zip';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext) || mimeType.startsWith('image/')) return 'image';
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'].includes(ext) || mimeType.startsWith('audio/')) return 'audio';
  if (['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext) || mimeType.startsWith('video/')) return 'video';
  if (isTextBasedFormat(filename)) return 'txt';
  return 'other';
}

function inferMimeType(filename: string, provided?: string): string {
  return inferMimeTypeFromRegistry(filename, provided);
}

export function listUserFiles(userId: string): StoredFileRecord[] {
  return loadUserIndex(userId).filter((r) => fs.existsSync(resolveUserPath(userId, r.relativePath)));
}

export function getUserFileRecord(userId: string, fileId: string): StoredFileRecord | null {
  const record = loadUserIndex(userId).find((f) => f.id === fileId && f.userId === userId);
  if (!record) return null;
  if (!fs.existsSync(resolveUserPath(userId, record.relativePath))) return null;
  return record;
}

export function deleteUserFile(userId: string, fileId: string): boolean {
  const index = loadUserIndex(userId);
  const target = index.find((f) => f.id === fileId && f.userId === userId);
  if (!target) return false;
  const abs = resolveUserPath(userId, target.relativePath);
  if (fs.existsSync(abs)) fs.unlinkSync(abs);
  saveUserIndex(userId, index.filter((f) => f.id !== fileId));
  return true;
}

export function renameUserFile(userId: string, fileId: string, newFilename: string): StoredFileRecord | null {
  const index = loadUserIndex(userId);
  const idx = index.findIndex((f) => f.id === fileId && f.userId === userId);
  if (idx === -1) return null;
  const current = index[idx];
  const safeNew = sanitizeSafeFilename(newFilename, current.filename);
  const finalName = path.extname(safeNew) ? safeNew : `${safeNew}${current.ext}`;
  const mime = inferMimeType(finalName);
  const updated: StoredFileRecord = { ...current, filename: finalName, ext: path.extname(finalName).toLowerCase(), format: detectFileFormat(finalName, mime), mimeType: mime, updatedAt: Date.now() };
  index[idx] = updated;
  saveUserIndex(userId, index);
  return updated;
}

export function saveUserFileBuffer(
  userId: string,
  filename: string,
  buffer: Buffer,
  options?: { mimeType?: string; folder?: string; existingFileId?: string }
): StoredFileRecord {
  const safeName = path.basename(filename || `file-${Date.now()}.txt`).replace(/[^\w.\- ()]/g, '_');
  const id = options?.existingFileId || `file_${crypto.randomBytes(8).toString('hex')}`;
  const folderPrefix = options?.folder ? String(options.folder).replace(/[^\w\-/]/g, '_') + '/' : '';
  const relPath = `${folderPrefix}${id}_${safeName}`;
  const absPath = resolveUserPath(userId, relPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer);

  const mime = inferMimeType(safeName, options?.mimeType);
  const record: StoredFileRecord = {
    id,
    userId,
    filename: safeName,
    relativePath: relPath,
    ext: path.extname(safeName).toLowerCase(),
    format: detectFileFormat(safeName, mime),
    mimeType: mime,
    size: buffer.length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    folder: options?.folder,
  };

  const index = loadUserIndex(userId).filter((f) => f.id !== id);
  index.unshift(record);
  saveUserIndex(userId, index);
  return record;
}

const MAX_CHUNK_BYTES = 10 * 1024 * 1024;
const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1000;
const uploadSessionMutexes = new Map<string, Promise<any>>();

interface UploadSessionManifest {
  uploadId: string;
  userId: string;
  filename: string;
  mimeType?: string;
  expectedSize?: number;
  expectedTotalChunks?: number;
  expectedSha256?: string;
  nextChunkIndex: number;
  receivedChunks: number;
  bytesWritten: number;
  createdAt: number;
  expiresAt: number;
}

function getUploadPaths(userId: string, safeUploadId: string, safeName: string) {
  return {
    partPath: resolveUserPath(userId, `.upload_${safeUploadId}_${safeName}.part`),
    metaPath: resolveUserPath(userId, `.upload_${safeUploadId}_${safeName}.meta.json`),
  };
}

function cleanupUploadArtifacts(partPath: string, metaPath: string): boolean {
  let removed = false;
  for (const p of [partPath, metaPath]) {
    try {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
        removed = true;
      }
    } catch {}
  }
  return removed;
}

function loadUploadManifest(metaPath: string): UploadSessionManifest | null {
  try {
    if (fs.existsSync(metaPath)) {
      return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as UploadSessionManifest;
    }
  } catch {}
  return null;
}

function saveUploadManifest(metaPath: string, manifest: UploadSessionManifest): void {
  const tmpPath = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest), 'utf8');
  fs.renameSync(tmpPath, metaPath);
}

export function appendUploadChunk(
  userId: string,
  uploadId: string,
  filename: string,
  chunk: Buffer,
  isFinal: boolean,
  mimeType?: string,
  options?: {
    expectedSize?: number;
    chunkIndex?: number;
    totalChunks?: number;
    expectedSha256?: string;
    maxChunkBytes?: number;
    maxTotalBytes?: number;
  }
): { uploadId: string; bytesWritten: number; nextChunkIndex: number; sha256?: string; storagePath?: string; record?: StoredFileRecord } {
  const safeUploadId = String(uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUploadId) throw new Error('Invalid uploadId');
  const safeName = sanitizeSafeFilename(path.basename(filename || 'upload.bin'), 'upload.bin').replace(/[^\w.\- ()]/g, '_');
  const { partPath, metaPath } = getUploadPaths(userId, safeUploadId, safeName);

  const maxChunkBytes = options?.maxChunkBytes ?? MAX_CHUNK_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? MAX_UPLOAD_BYTES;
  if (chunk.length > maxChunkBytes) {
    cleanupUploadArtifacts(partPath, metaPath);
    throw new Error(`Chunk size (${chunk.length} bytes) exceeds maximum chunk limit (${Math.round(maxChunkBytes / (1024 * 1024))} MB).`);
  }

  let manifest = loadUploadManifest(metaPath);
  const now = Date.now();
  if (manifest) {
    if (manifest.userId !== userId) {
      throw new Error('Forbidden: upload session belongs to a different user.');
    }
    if (now > manifest.expiresAt) {
      cleanupUploadArtifacts(partPath, metaPath);
      throw new Error(`Upload session "${safeUploadId}" has expired. Please restart the upload.`);
    }
  } else {
    if (
      typeof options?.expectedSize === 'number' &&
      options.expectedSize > maxTotalBytes
    ) {
      throw new Error(`Upload "${safeName}" exceeds the ${Math.round(maxTotalBytes / (1024 * 1024))} MB limit.`);
    }
    manifest = {
      uploadId: safeUploadId,
      userId,
      filename: safeName,
      mimeType,
      expectedSize: typeof options?.expectedSize === 'number' && options.expectedSize > 0 ? options.expectedSize : undefined,
      expectedTotalChunks: typeof options?.totalChunks === 'number' && options.totalChunks > 0 ? Math.floor(options.totalChunks) : undefined,
      expectedSha256: typeof options?.expectedSha256 === 'string' && /^[a-f0-9]{64}$/i.test(options.expectedSha256.trim())
        ? options.expectedSha256.trim().toLowerCase()
        : undefined,
      nextChunkIndex: 0,
      receivedChunks: 0,
      bytesWritten: 0,
      createdAt: now,
      expiresAt: now + UPLOAD_SESSION_TTL_MS,
    };
  }

  // Enforce sequential chunk ordering when chunkIndex is provided (reject duplicates & out-of-order chunks)
  if (typeof options?.chunkIndex === 'number' && Number.isFinite(options.chunkIndex)) {
    const idx = Math.floor(options.chunkIndex);
    if (idx < manifest.nextChunkIndex) {
      throw new Error(`Duplicate chunk rejected for "${safeName}" (received index ${idx}, expected ${manifest.nextChunkIndex}).`);
    }
    if (idx > manifest.nextChunkIndex) {
      throw new Error(`Out-of-order chunk rejected for "${safeName}" (received index ${idx}, expected ${manifest.nextChunkIndex}).`);
    }
  }

  if (manifest.bytesWritten + chunk.length > maxTotalBytes) {
    cleanupUploadArtifacts(partPath, metaPath);
    throw new Error(`Upload "${safeName}" exceeds the ${Math.round(maxTotalBytes / (1024 * 1024))} MB limit.`);
  }

  if (chunk.length > 0) {
    // Reject disguised executable binaries on the very first chunk
    if (manifest.bytesWritten === 0 && chunk.length >= 4) {
      const danger = detectDangerousBinarySignature(chunk);
      if (danger) {
        cleanupUploadArtifacts(partPath, metaPath);
        throw new Error(`Upload rejected for "${safeName}": detected disguised ${danger}.`);
      }
    }
    fs.appendFileSync(partPath, chunk);
    manifest.bytesWritten += chunk.length;
  }

  manifest.nextChunkIndex += 1;
  manifest.receivedChunks += 1;
  manifest.expiresAt = now + UPLOAD_SESSION_TTL_MS;
  if (typeof options?.expectedSize === 'number' && options.expectedSize > 0 && !manifest.expectedSize) {
    manifest.expectedSize = options.expectedSize;
  }
  if (typeof options?.totalChunks === 'number' && options.totalChunks > 0 && !manifest.expectedTotalChunks) {
    manifest.expectedTotalChunks = Math.floor(options.totalChunks);
  }
  if (typeof options?.expectedSha256 === 'string' && /^[a-f0-9]{64}$/i.test(options.expectedSha256.trim()) && !manifest.expectedSha256) {
    manifest.expectedSha256 = options.expectedSha256.trim().toLowerCase();
  }

  const bytesWritten = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
  manifest.bytesWritten = bytesWritten;

  if (!isFinal) {
    saveUploadManifest(metaPath, manifest);
    return { uploadId: safeUploadId, bytesWritten, nextChunkIndex: manifest.nextChunkIndex };
  }

  // Finalize checks
  if (manifest.expectedTotalChunks && manifest.receivedChunks !== manifest.expectedTotalChunks) {
    cleanupUploadArtifacts(partPath, metaPath);
    throw new Error(
      `Missing chunks for "${safeName}" (received ${manifest.receivedChunks} of ${manifest.expectedTotalChunks} chunks).`
    );
  }

  if (bytesWritten <= 0) {
    cleanupUploadArtifacts(partPath, metaPath);
    throw new Error(`Upload "${safeName}" finalized with 0 bytes.`);
  }

  if (manifest.expectedSize && bytesWritten !== manifest.expectedSize) {
    cleanupUploadArtifacts(partPath, metaPath);
    throw new Error(
      `Upload integrity check failed for "${safeName}" (received ${bytesWritten} bytes, expected ${manifest.expectedSize} bytes).`
    );
  }

  // Verify final bytes: dangerous signature, SHA-256 hash, and strict SVG allowlist sanitization
  let finalBytes = fs.readFileSync(partPath);
  const finalDanger = detectDangerousBinarySignature(finalBytes);
  if (finalDanger) {
    cleanupUploadArtifacts(partPath, metaPath);
    throw new Error(`Upload rejected for "${safeName}": detected disguised ${finalDanger}.`);
  }

  const actualSha256 = crypto.createHash('sha256').update(finalBytes).digest('hex');
  if (manifest.expectedSha256 && actualSha256 !== manifest.expectedSha256) {
    cleanupUploadArtifacts(partPath, metaPath);
    throw new Error(`Upload integrity hash mismatch for "${safeName}". Please retry.`);
  }

  const mime = inferMimeType(safeName, mimeType || manifest.mimeType);
  if (mime === 'image/svg+xml' || safeName.toLowerCase().endsWith('.svg')) {
    try {
      const sanitized = sanitizeSvgContent(finalBytes.toString('utf8'));
      finalBytes = Buffer.from(sanitized, 'utf8');
      fs.writeFileSync(partPath, finalBytes);
    } catch (svgErr: any) {
      cleanupUploadArtifacts(partPath, metaPath);
      throw new Error(svgErr?.message || `SVG "${safeName}" failed safety sanitization.`);
    }
  }

  const fileId = `file_${crypto.randomBytes(8).toString('hex')}`;
  const finalRel = `${fileId}_${safeName}`;
  const finalAbs = resolveUserPath(userId, finalRel);
  const finalSize = finalBytes.length;
  const finalSha256 = crypto.createHash('sha256').update(finalBytes).digest('hex');

  // Atomic commit and cleanup of upload session manifest
  fs.renameSync(partPath, finalAbs);
  try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch {}

  const record: StoredFileRecord = {
    id: fileId,
    userId,
    filename: safeName,
    relativePath: finalRel,
    ext: path.extname(safeName).toLowerCase(),
    format: detectFileFormat(safeName, mime),
    mimeType: mime,
    size: finalSize,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const index = loadUserIndex(userId);
  index.unshift(record);
  saveUserIndex(userId, index);
  return {
    uploadId: safeUploadId,
    bytesWritten: finalSize,
    nextChunkIndex: manifest.nextChunkIndex,
    sha256: finalSha256,
    storagePath: finalRel,
    record,
  };
}

/**
 * Concurrency-safe async wrapper serializing chunk appends per upload session.
 */
export async function appendUploadChunkSafe(
  userId: string,
  uploadId: string,
  filename: string,
  chunk: Buffer,
  isFinal: boolean,
  mimeType?: string,
  options?: Parameters<typeof appendUploadChunk>[6]
): Promise<ReturnType<typeof appendUploadChunk>> {
  const key = `${userId}:${String(uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const prev = uploadSessionMutexes.get(key) || Promise.resolve();
  let result!: ReturnType<typeof appendUploadChunk>;
  const next = prev.then(
    () => { result = appendUploadChunk(userId, uploadId, filename, chunk, isFinal, mimeType, options); },
    () => { result = appendUploadChunk(userId, uploadId, filename, chunk, isFinal, mimeType, options); }
  );
  const wrapped = next.catch(() => undefined);
  uploadSessionMutexes.set(key, wrapped);
  try {
    await next;
    return result;
  } finally {
    if (uploadSessionMutexes.get(key) === wrapped) {
      uploadSessionMutexes.delete(key);
    }
  }
}

export function cancelUploadChunk(userId: string, uploadId: string, filename: string): boolean {
  const safeUploadId = String(uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUploadId) return false;
  const safeName = sanitizeSafeFilename(path.basename(filename || 'upload.bin'), 'upload.bin').replace(/[^\w.\- ()]/g, '_');
  const { partPath, metaPath } = getUploadPaths(userId, safeUploadId, safeName);
  return cleanupUploadArtifacts(partPath, metaPath);
}

export function cleanupStaleUploadChunks(userId: string, maxAgeMs = UPLOAD_SESSION_TTL_MS): number {
  let removed = 0;
  try {
    const userDir = resolveUserPath(userId, '.');
    const cutoff = Date.now() - maxAgeMs;
    for (const entry of fs.readdirSync(userDir)) {
      if (!entry.startsWith('.upload_') || (!entry.endsWith('.part') && !entry.endsWith('.meta.json'))) continue;
      const full = path.join(userDir, entry);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) {
          fs.unlinkSync(full);
          removed++;
        }
      } catch {}
    }
  } catch {}
  return removed;
}

export function getUserFileStream(userId: string, fileId: string): { record: StoredFileRecord; stream: fs.ReadStream } {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('File not found or access denied.');
  const abs = resolveUserPath(userId, record.relativePath);
  return { record, stream: fs.createReadStream(abs) };
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<\/(w:p|a:p|p|tr|div|h[1-6]|li)>/gi, '\n')
    .replace(/<\/(w:tc|td|th)>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

export function parseCsvRecords(text: string): { headers: string[]; rows: string[][] } {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const sample = lines[0];
  const delimiter = sample.includes('\t') && !sample.includes(',') ? '\t' : ',';

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const parsed = lines.map(parseLine);
  return { headers: parsed[0] || [], rows: parsed.slice(1) };
}

async function readTextLinesPaginated(absPath: string, page: number, pageSize: number) {
  const startLine = (page - 1) * pageSize;
  const endLine = startLine + pageSize;
  const collected: string[] = [];
  let totalLines = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(absPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (totalLines >= startLine && totalLines < endLine) {
      collected.push(line);
    }
    totalLines++;
  }

  return {
    text: collected.join('\n'),
    page,
    pageSize,
    totalItems: totalLines,
    totalPages: Math.max(1, Math.ceil(totalLines / pageSize)),
  };
}

function readImageDimensions(buf: Buffer, ext: string): { width?: number; height?: number } {
  if (ext === '.png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if ((ext === '.jpg' || ext === '.jpeg') && buf.length > 4) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      const len = buf.readUInt16BE(offset + 2);
      if (marker === 0xc0 || marker === 0xc2) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + len;
    }
  }
  return {};
}

async function probeMediaMetadata(absPath: string): Promise<Record<string, any>> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', absPath],
      { timeout: 8000 }
    );
    const parsed = JSON.parse(stdout || '{}');
    return {
      durationSec: parsed.format?.duration ? Number(parsed.format.duration) : undefined,
      bitRate: parsed.format?.bit_rate ? Number(parsed.format.bit_rate) : undefined,
      formatName: parsed.format?.format_name,
      streams: (parsed.streams || []).map((s: any) => ({
        codecType: s.codec_type,
        codecName: s.codec_name,
        width: s.width,
        height: s.height,
        sampleRate: s.sample_rate,
      })),
    };
  } catch (err: any) {
    return { note: `ffprobe unavailable or unreadable stream: ${err?.message || 'unknown'}` };
  }
}

export async function readFilePaginated(
  userId: string,
  fileId: string,
  options: { page?: number; pageSize?: number; extractImages?: boolean } = {}
) {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('File not found or access denied.');
  const absPath = resolveUserPath(userId, record.relativePath);
  const page = Math.max(1, Number(options.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(options.pageSize || 50)));

  if (record.format === 'txt' || record.format === 'md' || record.format === 'json' || record.format === 'xml') {
    const paged = await readTextLinesPaginated(absPath, page, pageSize);
    return { record, ...paged };
  }

  if (record.format === 'csv') {
    const paged = await readTextLinesPaginated(absPath, page, pageSize);
    const allPreview = parseCsvRecords(paged.text);
    return {
      record,
      ...paged,
      tables: [{ name: record.filename, headers: allPreview.headers, rows: allPreview.rows }],
    };
  }

  if (record.format === 'pdf') {
    const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(fs.readFileSync(absPath));
    const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
    const totalPages = doc.numPages || 1;
    const startPage = Math.min(totalPages, (page - 1) * pageSize + 1);
    const endPage = Math.min(totalPages, startPage + pageSize - 1);
    const pageTexts: string[] = [];
    for (let p = startPage; p <= endPage; p++) {
      const pdfPage = await doc.getPage(p);
      const tc = await pdfPage.getTextContent();
      const str = (tc.items || []).map((i: any) => i.str || '').join(' ');
      pageTexts.push(`--- Page ${p} ---\n${str}`);
    }
    return {
      record,
      text: pageTexts.join('\n\n'),
      page,
      pageSize,
      totalItems: totalPages,
      totalPages: Math.max(1, Math.ceil(totalPages / pageSize)),
    };
  }

  if (record.format === 'docx') {
    const mammoth = await loadMammoth();
    const buf = fs.readFileSync(absPath);
    const mammothRes = await mammoth.extractRawText({ buffer: buf });
    const zip = await JSZip.loadAsync(buf);
    const docXml = (await zip.file('word/document.xml')?.async('string')) || '';
    const tables: Array<{ headers: string[]; rows: string[][] }> = [];
    const tblMatches = docXml.match(/<w:tbl[\s\S]*?<\/w:tbl>/g) || [];
    for (const tbl of tblMatches.slice(0, 10)) {
      const rowMatches = tbl.match(/<w:tr[\s\S]*?<\/w:tr>/g) || [];
      const rows = rowMatches.map((tr) => {
        const cellMatches = tr.match(/<w:tc[\s\S]*?<\/w:tc>/g) || [];
        return cellMatches.map((tc) => stripXmlTags(tc));
      });
      if (rows.length > 0) tables.push({ headers: rows[0], rows: rows.slice(1) });
    }
    const extractedImages: string[] = [];
    if (options.extractImages) {
      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (!entry.dir && entryName.startsWith('word/media/')) {
          const imgBuf = await entry.async('nodebuffer');
          const imgRec = saveUserFileBuffer(userId, path.basename(entryName), imgBuf, { folder: `extracted_${record.id}` });
          extractedImages.push(imgRec.id);
        }
      }
    }
    const lines = mammothRes.value.split('\n');
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return {
      record,
      text: slice.join('\n'),
      tables,
      extractedImageFileIds: extractedImages,
      page,
      pageSize,
      totalItems: lines.length,
      totalPages: Math.max(1, Math.ceil(lines.length / pageSize)),
    };
  }

  if (record.format === 'xlsx') {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(absPath);
    const tables: Array<{ name: string; headers: string[]; rows: string[][] }> = [];
    const lines: string[] = [];
    wb.eachSheet((ws) => {
      const sheetRows: string[][] = [];
      ws.eachRow((row) => {
        const vals = (row.values as any[]).slice(1).map((v) => (v == null ? '' : String(v)));
        sheetRows.push(vals);
        lines.push(`[${ws.name}] ${vals.join(' | ')}`);
      });
      if (sheetRows.length > 0) {
        tables.push({ name: ws.name, headers: sheetRows[0], rows: sheetRows.slice(1) });
      }
    });
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return {
      record,
      text: slice.join('\n'),
      tables,
      page,
      pageSize,
      totalItems: lines.length,
      totalPages: Math.max(1, Math.ceil(lines.length / pageSize)),
    };
  }

  if (record.format === 'pptx') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const slideNames = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const slidesText: string[] = [];
    const startIdx = (page - 1) * pageSize;
    for (const sName of slideNames.slice(startIdx, startIdx + pageSize)) {
      const xml = await zip.file(sName)!.async('string');
      slidesText.push(`--- ${path.basename(sName, '.xml')} ---\n${stripXmlTags(xml)}`);
    }
    const extractedImages: string[] = [];
    if (options.extractImages) {
      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (!entry.dir && entryName.startsWith('ppt/media/')) {
          const imgBuf = await entry.async('nodebuffer');
          const imgRec = saveUserFileBuffer(userId, path.basename(entryName), imgBuf, { folder: `extracted_${record.id}` });
          extractedImages.push(imgRec.id);
        }
      }
    }
    return {
      record,
      text: slidesText.join('\n\n'),
      extractedImageFileIds: extractedImages,
      page,
      pageSize,
      totalItems: slideNames.length,
      totalPages: Math.max(1, Math.ceil(slideNames.length / pageSize)),
    };
  }

  if (record.ext.toLowerCase() === '.rtf') {
    const raw = fs.readFileSync(absPath, 'utf8');
    const clean = raw
      .replace(/\\par[d]?\b/gi, '\n')
      .replace(/\\tab\b/gi, '\t')
      .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\[a-z]+-?\d*\s?/gi, '')
      .replace(/[{}]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const lines = clean.split('\n');
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return { record, text: slice.join('\n'), page, pageSize, totalItems: lines.length, totalPages: Math.max(1, Math.ceil(lines.length / pageSize)) };
  }

  if (record.ext.toLowerCase() === '.ods') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const xml: string = (await zip.file('content.xml')?.async('string')) || '';
    const tables: Array<{ name: string; headers: string[]; rows: string[][] }> = [];
    const lines: string[] = [];
    const tableBlocks: string[] = xml.match(/<table:table\b[\s\S]*?<\/table:table>/gi) || [];
    tableBlocks.forEach((tbl: string, tIdx: number) => {
      const nameMatch = tbl.match(/table:name="([^"]+)"/i);
      const sheetName = nameMatch ? nameMatch[1] : `Sheet${tIdx + 1}`;
      const rowMatches: string[] = tbl.match(/<table:table-row\b[\s\S]*?<\/table:table-row>/gi) || [];
      const sheetRows: string[][] = [];
      for (const rowXml of rowMatches) {
        const cellMatches: string[] = rowXml.match(/<table:table-cell\b[\s\S]*?(?:\/>|<\/table:table-cell>)/gi) || [];
        const vals = cellMatches.map((c) => stripXmlTags(c).replace(/\s+/g, ' ').trim());
        if (vals.some(Boolean)) {
          sheetRows.push(vals);
          lines.push(`[${sheetName}] ${vals.join(' | ')}`);
        }
      }
      if (sheetRows.length > 0) {
        tables.push({ name: sheetName, headers: sheetRows[0], rows: sheetRows.slice(1) });
      }
    });
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return { record, text: slice.join('\n'), tables, page, pageSize, totalItems: lines.length, totalPages: Math.max(1, Math.ceil(lines.length / pageSize)) };
  }

  if (record.ext.toLowerCase() === '.odp') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const xml = (await zip.file('content.xml')?.async('string')) || '';
    const pageBlocks = xml.match(/<draw:page\b[\s\S]*?<\/draw:page>/gi) || [];
    const slidesText = pageBlocks.map((pg, idx) => `--- Slide ${idx + 1} ---\n${stripXmlTags(pg)}`);
    const startIdx = (page - 1) * pageSize;
    return {
      record,
      text: slidesText.slice(startIdx, startIdx + pageSize).join('\n\n'),
      page,
      pageSize,
      totalItems: pageBlocks.length,
      totalPages: Math.max(1, Math.ceil(Math.max(1, pageBlocks.length) / pageSize)),
    };
  }

  if (record.ext.toLowerCase() === '.odt') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const xml = (await zip.file('content.xml')?.async('string')) || '';
    const clean = stripXmlTags(xml);
    const lines = clean.split('\n');
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return { record, text: slice.join('\n'), page, pageSize, totalItems: lines.length, totalPages: Math.max(1, Math.ceil(lines.length / pageSize)) };
  }

  if (record.ext.toLowerCase() === '.epub') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const docNames = Object.keys(zip.files)
      .filter((k) => /\.(xhtml|html|htm)$/i.test(k) && !zip.files[k].dir)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const sections: string[] = [];
    for (const name of docNames) {
      const html = await zip.file(name)!.async('string');
      sections.push(stripXmlTags(html));
    }
    const lines = sections.join('\n\n').split('\n');
    const slice = lines.slice((page - 1) * pageSize, page * pageSize);
    return { record, text: slice.join('\n'), page, pageSize, totalItems: lines.length, totalPages: Math.max(1, Math.ceil(lines.length / pageSize)) };
  }

  if (record.format === 'zip') {
    const buf = fs.readFileSync(absPath);
    const zip = await JSZip.loadAsync(buf);
    const safety = inspectZipSafety(zip, buf.length);
    return { record, text: safety.entries.map((e) => `${e.dir ? '[DIR] ' : ''}${e.name}`).join('\n'), entries: safety.entries, page: 1, pageSize: safety.entries.length, totalItems: safety.entries.length, totalPages: 1 };
  }

  if (record.format === 'image') {
    const buf = fs.readFileSync(absPath);
    const dims = readImageDimensions(buf, record.ext);
    return {
      record,
      text: `Image file ${record.filename} (${record.mimeType}, ${record.size} bytes${dims.width ? `, ${dims.width}x${dims.height}` : ''})`,
      metadata: dims,
      page: 1,
      pageSize: 1,
      totalItems: 1,
      totalPages: 1,
    };
  }

  if (record.format === 'audio' || record.format === 'video') {
    const mediaMeta = await probeMediaMetadata(absPath);
    return {
      record,
      text: `${record.format.toUpperCase()} file ${record.filename} (${record.size} bytes)`,
      metadata: mediaMeta,
      page: 1,
      pageSize: 1,
      totalItems: 1,
      totalPages: 1,
    };
  }

  return { record, text: `Binary file (${record.size} bytes)`, page: 1, pageSize: 1, totalItems: 1, totalPages: 1 };
}

export async function extractFullDocumentText(userId: string, fileId: string, maxChars = 120_000): Promise<string> {
  const first = await readFilePaginated(userId, fileId, { page: 1, pageSize: 200 });
  const parts = [first.text || ''];
  let totalChars = parts[0].length;
  for (let p = 2; p <= first.totalPages && totalChars < maxChars; p++) {
    const next = await readFilePaginated(userId, fileId, { page: p, pageSize: 200 });
    parts.push(next.text || '');
    totalChars += (next.text || '').length;
  }
  return parts.join('\n').slice(0, maxChars);
}

export async function searchInsideDocument(userId: string, fileId: string, query: string, maxMatches = 25) {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('File not found or access denied.');
  const q = String(query || '').trim().toLowerCase();
  if (!q) throw new Error('Search query is required.');

  const matches: Array<{ lineNumber: number; text: string }> = [];
  if (['txt', 'md', 'csv', 'json', 'xml'].includes(record.format)) {
    const absPath = resolveUserPath(userId, record.relativePath);
    const rl = readline.createInterface({
      input: fs.createReadStream(absPath, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    let ln = 0;
    for await (const line of rl) {
      ln++;
      if (line.toLowerCase().includes(q)) {
        matches.push({ lineNumber: ln, text: line.slice(0, 300) });
        if (matches.length >= maxMatches) {
          rl.close();
          break;
        }
      }
    }
    return { fileId, filename: record.filename, query, matches };
  }

  const fullText = await extractFullDocumentText(userId, fileId);
  const lines = fullText.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].toLowerCase().includes(q)) {
      matches.push({ lineNumber: i + 1, text: lines[i].slice(0, 300) });
      if (matches.length >= maxMatches) break;
    }
  }
  return { fileId, filename: record.filename, query, matches };
}

export async function compareDocuments(userId: string, fileIdA: string, fileIdB: string) {
  const [textA, textB] = await Promise.all([
    extractFullDocumentText(userId, fileIdA, 80_000),
    extractFullDocumentText(userId, fileIdB, 80_000),
  ]);
  const hunks = diffLines(textA, textB);
  let addedLines = 0;
  let removedLines = 0;
  let unchangedLines = 0;
  const previewDiff: string[] = [];

  for (const part of hunks) {
    const count = part.value.split('\n').filter(Boolean).length;
    if (part.added) {
      addedLines += count;
      previewDiff.push(`+ ${part.value.trim().slice(0, 300)}`);
    } else if (part.removed) {
      removedLines += count;
      previewDiff.push(`- ${part.value.trim().slice(0, 300)}`);
    } else {
      unchangedLines += count;
    }
  }

  const total = addedLines + removedLines + unchangedLines;
  const similarityPct = total > 0 ? Math.round((unchangedLines / total) * 1000) / 10 : 100;

  return {
    fileIdA,
    fileIdB,
    addedLines,
    removedLines,
    unchangedLines,
    similarityPct,
    diffPreview: previewDiff.slice(0, 40).join('\n'),
  };
}

export async function generateDocumentFile(
  userId: string,
  params: {
    format: string; filename: string; title?: string; subtitle?: string; author?: string; content?: string;
    sheets?: SheetSpec[]; slides?: SlideSpec[]; template?: DocumentTemplateKind; theme?: DocumentColorTheme;
    slideTheme?: SlideThemeName; aspectRatio?: '16:9' | '4:3'; includeCoverPage?: boolean; includeToc?: boolean;
    includePageNumbers?: boolean; includeSummarySheet?: boolean; headerText?: string; footerText?: string;
    bibliography?: string[]; pageSize?: 'a4' | 'letter'; presentationPdf?: boolean;
  }
): Promise<StoredFileRecord> {
  const fmt = String(params.format || 'txt').toLowerCase().replace(/^\./, '');
  if (fmt === 'doc' || fmt === 'xls' || fmt === 'ppt') throw new Error(`Legacy binary ".${fmt}" files cannot be created directly. Use ".${fmt}x" instead.`);
  const ext = `.${fmt}`;
  const rawBase = sanitizeSafeFilename(params.filename || `document${ext}`, `document${ext}`);
  const baseName = rawBase.toLowerCase().endsWith(ext) ? rawBase : `${rawBase}${ext}`;
  const docInput = { title: params.title, subtitle: params.subtitle, author: params.author, content: params.content, template: params.template, theme: params.theme, includeCoverPage: params.includeCoverPage, includeToc: params.includeToc, includePageNumbers: params.includePageNumbers, headerText: params.headerText, footerText: params.footerText, bibliography: params.bibliography, pageSize: params.pageSize };

  if (fmt === 'xlsx') {
    const sheets: SheetSpec[] = params.sheets?.length ? params.sheets : [{ name: 'Sheet1', headers: ['Content'], rows: [[params.content || '']] }];
    return saveUserFileBuffer(userId, baseName, await renderStyledXlsxBuffer({ title: params.title, creator: params.author || 'Adi AI', sheets, includeSummarySheet: params.includeSummarySheet }));
  }
  if (fmt === 'ods') {
    const sheets: SheetSpec[] = params.sheets?.length ? params.sheets : [{ name: 'Sheet1', headers: ['Content'], rows: [[params.content || '']] }];
    return saveUserFileBuffer(userId, baseName, await renderOdsBuffer(sheets));
  }
  if (fmt === 'docx') return saveUserFileBuffer(userId, baseName, await renderStyledDocxBuffer(docInput));
  if (fmt === 'odt') return saveUserFileBuffer(userId, baseName, await renderOdtBuffer(docInput));
  if (fmt === 'epub') return saveUserFileBuffer(userId, baseName, await renderEpubBuffer(docInput));
  if (fmt === 'rtf') return saveUserFileBuffer(userId, baseName, Buffer.from(renderRtfContent(docInput), 'utf8'));
  if (fmt === 'html' || fmt === 'htm') {
    const rawContent = String(params.content || '');
    return saveUserFileBuffer(userId, baseName, Buffer.from(/^\s*<!doctype html|<html/i.test(rawContent) ? rawContent : renderStyledHtml(docInput), 'utf8'));
  }
  if (fmt === 'pptx') {
    const slides: SlideSpec[] = params.slides?.length ? params.slides : [{ title: params.title || 'Presentation', subtitle: params.subtitle, bullets: String(params.content || 'Generated by Adi AI').split('\n').filter(Boolean) }];
    return saveUserFileBuffer(userId, baseName, await renderStyledPptxBuffer({ title: params.title, subtitle: params.subtitle, author: params.author, theme: params.slideTheme || 'indigo', aspectRatio: params.aspectRatio || '16:9', slides }));
  }
  if (fmt === 'odp') {
    const slides: SlideSpec[] = params.slides?.length ? params.slides : [{ title: params.title || 'Presentation', bullets: String(params.content || '').split('\n').filter(Boolean) }];
    return saveUserFileBuffer(userId, baseName, await renderOdpBuffer({ title: params.title, slides }));
  }
  if (fmt === 'pdf') {
    const buf = params.presentationPdf && params.slides?.length ? renderPresentationPdfBuffer({ title: params.title, subtitle: params.subtitle, theme: params.slideTheme || 'indigo', slides: params.slides }) : renderStyledPdfBuffer(docInput);
    return saveUserFileBuffer(userId, baseName, buf);
  }
  if (fmt === 'srt' || fmt === 'vtt') return saveUserFileBuffer(userId, baseName, Buffer.from(renderSubtitles(String(params.content || ''), fmt), 'utf8'));
  if (fmt === 'csv' && params.sheets?.[0]) {
    const s = params.sheets[0];
    return saveUserFileBuffer(userId, baseName, Buffer.from([s.headers, ...(s.rows || [])].map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n'), 'utf8'));
  }
  return saveUserFileBuffer(userId, baseName, Buffer.from(String(params.content || ''), 'utf8'));
}

function extractMarkdownTablesFromText(text: string): SheetSpec[] {
  const lines = String(text || '').split('\n');
  const sheets: SheetSpec[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].includes('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim())) {
      const splitRow = (r: string) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const headers = splitRow(lines[i]); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim().length > 0) { rows.push(splitRow(lines[i])); i++; }
      if (headers.length > 0) sheets.push({ name: `Table${sheets.length + 1}`, headers, rows, includeTotalsRow: true });
      continue;
    }
    i++;
  }
  return sheets;
}

export async function convertUserFile(userId: string, fileId: string, targetFormat: string): Promise<StoredFileRecord> {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('Source file not found or access denied.');
  const tgt = String(targetFormat || '').toLowerCase().replace(/^\./, '');
  if (tgt === 'doc' || tgt === 'xls' || tgt === 'ppt') throw new Error(`Cannot export to legacy binary ".${tgt}". Export to ".${tgt}x" instead.`);
  const base = path.basename(record.filename, record.ext);
  const readRes = await readFilePaginated(userId, fileId, { page: 1, pageSize: 200 });
  const text = await extractFullDocumentText(userId, fileId, 120_000);

  if (tgt === 'json') return generateDocumentFile(userId, { format: 'json', filename: `${base}.json`, content: JSON.stringify(readRes.tables?.length ? { tables: readRes.tables } : { filename: record.filename, text }, null, 2) });
  if (tgt === 'xlsx' || tgt === 'ods') {
    const detected = readRes.tables?.length ? readRes.tables : extractMarkdownTablesFromText(text);
    const sheets: SheetSpec[] = detected.length > 0 ? detected.map((t: any, idx: number) => ({ name: t.name || `Sheet${idx + 1}`, headers: t.headers || ['Content'], rows: t.rows || [] })) : [{ name: 'Extracted', headers: ['Line', 'Content'], rows: text.split('\n').filter((l) => l.trim().length > 0).slice(0, 500).map((l, idx) => [idx + 1, l.trim()]) }];
    return generateDocumentFile(userId, { format: tgt, filename: `${base}.${tgt}`, sheets });
  }
  if (tgt === 'csv' && readRes.tables?.length) return generateDocumentFile(userId, { format: 'csv', filename: `${base}.csv`, sheets: readRes.tables });
  if (tgt === 'pptx' || tgt === 'odp') {
    const sections = text.split(/(?:\n#{1,2}\s+|\n--- Slide |\n--- Page )/i).filter((s) => s.trim().length > 0);
    const slides: SlideSpec[] = sections.slice(0, 25).map((sec, idx) => { const lines = sec.split('\n').map((l) => l.trim()).filter(Boolean); return { title: (lines[0] || `Slide ${idx + 1}`).replace(/^-+\s*/, '').replace(/\s*-+$/, '').slice(0, 80), bullets: lines.slice(1, 8).map((l) => l.replace(/^[-*•]\s*/, '')) }; });
    return generateDocumentFile(userId, { format: tgt, filename: `${base}.${tgt}`, title: base, slides });
  }
  return generateDocumentFile(userId, { format: tgt, filename: `${base}.${tgt}`, title: base, content: text });
}

export async function buildStructuredFilePreview(userId: string, fileId: string) {
  const record = getUserFileRecord(userId, fileId);
  if (!record) throw new Error('File not found or access denied.');
  const absPath = resolveUserFilePath(userId, record.relativePath);
  const ext = record.ext.toLowerCase();
  if (ext === '.xlsx') {
    const sheets = await parseXlsxForPreview(absPath);
    return { kind: 'spreadsheet', record, sheetCount: sheets.length, sheets, stats: sheets.map((s) => ({ name: s.name, rowCount: s.rows.length, formulas: s.formulas, columns: summarizeSheetStatistics(s) })) };
  }
  if (ext === '.docx') {
    const mammoth = await loadMammoth();
    const buf = fs.readFileSync(absPath);
    const htmlRes = await mammoth.convertToHtml({ buffer: buf });
    const rawRes = await mammoth.extractRawText({ buffer: buf });
    return { kind: 'docx', record, html: htmlRes.value || '', text: rawRes.value || '', wordCount: (rawRes.value || '').split(/\s+/).filter(Boolean).length };
  }
  if (ext === '.pptx') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const slideNames = Object.keys(zip.files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const slides: Array<{ index: number; title: string; body: string[]; notes?: string }> = [];
    for (let i = 0; i < slideNames.length; i++) {
      const lines = stripXmlTags(await zip.file(slideNames[i])!.async('string')).split('\n').map((l) => l.trim()).filter(Boolean);
      const notePath = `ppt/notesSlides/notesSlide${i + 1}.xml`;
      slides.push({ index: i + 1, title: lines[0] || `Slide ${i + 1}`, body: lines.slice(1), notes: zip.file(notePath) ? stripXmlTags(await zip.file(notePath)!.async('string')) || undefined : undefined });
    }
    return { kind: 'presentation', record, slideCount: slides.length, slides };
  }
  if (ext === '.pdf') {
    const paged = await readFilePaginated(userId, fileId, { page: 1, pageSize: 10 });
    return { kind: 'pdf', record, pageCount: paged.totalItems, text: paged.text };
  }
  if (ext === '.ods') {
    const paged = await readFilePaginated(userId, fileId, { page: 1, pageSize: 200 });
    const sheets = (paged.tables || []).map((t: any) => ({
      name: t.name || 'Sheet1',
      headers: t.headers || [],
      rows: [t.headers || [], ...(t.rows || [])].filter((r) => r.length > 0),
      formulas: 0,
    }));
    return { kind: 'spreadsheet', record, sheetCount: sheets.length, sheets };
  }
  if (ext === '.odp') {
    const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
    const xml = (await zip.file('content.xml')?.async('string')) || '';
    const pageBlocks = xml.match(/<draw:page\b[\s\S]*?<\/draw:page>/gi) || [];
    const slides = pageBlocks.map((pg, idx) => {
      const lines = stripXmlTags(pg).split('\n').map((l) => l.trim()).filter(Boolean);
      return { index: idx + 1, title: lines[0] || `Slide ${idx + 1}`, body: lines.slice(1) };
    });
    return { kind: 'presentation', record, slideCount: slides.length, slides };
  }
  if (ext === '.odt' || ext === '.epub' || ext === '.rtf') {
    const fullText = await extractFullDocumentText(userId, fileId, 120_000);
    return { kind: 'docx', record, text: fullText, wordCount: fullText.split(/\s+/).filter(Boolean).length };
  }
  if (ext === '.zip') {
    const buf = fs.readFileSync(absPath);
    const safety = inspectZipSafety(await JSZip.loadAsync(buf), buf.length);
    return { kind: 'archive', record, entries: safety.entries, totalUncompressed: safety.totalUncompressed };
  }
  return { kind: 'text', record, ...(await readFilePaginated(userId, fileId, { page: 1, pageSize: 200 })) };
}

export async function createZipArchiveFromUserFiles(
  userId: string,
  archiveName: string,
  fileIds: string[]
): Promise<StoredFileRecord> {
  const zip = new JSZip();
  let added = 0;
  for (const fid of fileIds) {
    const rec = getUserFileRecord(userId, fid);
    if (!rec) continue;
    const abs = resolveUserPath(userId, rec.relativePath);
    zip.file(rec.filename, fs.readFileSync(abs));
    added++;
  }
  if (added === 0) throw new Error('No accessible files found for ZIP archive.');
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const safeZipName = archiveName.toLowerCase().endsWith('.zip') ? archiveName : `${archiveName}.zip`;
  return saveUserFileBuffer(userId, safeZipName, buf);
}

export function enqueueFileJob(
  userId: string,
  type: FileJobRecord['type'],
  runner: () => Promise<any>,
  fileId?: string
): FileJobRecord {
  const job: FileJobRecord = {
    id: `fjob_${crypto.randomBytes(8).toString('hex')}`,
    userId,
    type,
    status: 'queued',
    progressPct: 0,
    fileId,
    createdAt: Date.now(),
  };
  fileJobs.set(job.id, job);

  setImmediate(async () => {
    job.status = 'running';
    job.progressPct = 25;
    try {
      const result = await runner();
      job.status = 'completed';
      job.progressPct = 100;
      job.result = result;
      job.completedAt = Date.now();
    } catch (err: any) {
      job.status = 'failed';
      job.error = err?.message || 'Background file job failed';
      job.completedAt = Date.now();
    }
  });

  return job;
}

export function getFileJob(userId: string, jobId: string): FileJobRecord | null {
  const job = fileJobs.get(jobId);
  if (!job || job.userId !== userId) return null;
  return job;
}
