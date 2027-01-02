/**
 * Unified Attachment Pipeline & Resolver for Adi AI.
 *
 * Centralizes:
 * - Safe structured lifecycle logging (never logs bytes, base64, tokens, or document text)
 * - Ephemeral in-memory registry of original File/Blob objects until delivery
 * - Unified attachment payload resolution (File, Blob, data URL, idb-media:, idb-img:,
 *   Supabase URL, /api/media/, /api/files/, or attachmentId)
 * - Non-empty binary & base64 validation + magic-byte MIME normalization
 * - Safe client-side conversion for non-native image formats (HEIC/HEIF/BMP/TIFF/ICO/AVIF)
 * - Video thumbnail + representative frame extraction & audio duration probing
 * - Client-side chunked binary upload to `/api/files/upload-stream` with retry & abort
 * - Exact attachment-to-metadata matching (never unsafe array-index pairing)
 */

import {
  detectDangerousBinarySignature,
  detectMimeBySignature,
  getFormatCapabilities,
  normalizeMimeType,
  resolveFormatFromFilename,
} from "../shared/fileFormatRegistry";
import { resolveApiUrl } from "../config/api";
import type { MediaMetadata } from "../types";
import { sanitizeAttachmentFileName } from "../utils/fileValidation";

export type AttachmentStageStatus =
  | "queued"
  | "preparing"
  | "processing"
  | "ready"
  | "failed"
  | "cancelled";

export interface AttachmentLogEvent {
  attachmentId: string;
  fileName?: string;
  mimeType?: string;
  originalSize?: number;
  uploadStage?: string;
  storageProvider?: string;
  extractionStage?: string;
  aiProvider?: string;
  model?: string;
  failureReason?: string;
  retryCount?: number;
}

/**
 * Emits a structured diagnostic log for attachment lifecycle transitions.
 * Strictly excludes file bytes, base64 payloads, auth tokens, and document text.
 */
export function logAttachmentEvent(event: AttachmentLogEvent, level: "info" | "warn" | "error" = "info"): void {
  const safePayload = {
    attachmentId: String(event.attachmentId || "unknown"),
    fileName: event.fileName ? sanitizeAttachmentFileName(event.fileName) : undefined,
    mimeType: event.mimeType ? normalizeMimeType(event.mimeType) : undefined,
    originalSize: typeof event.originalSize === "number" ? event.originalSize : undefined,
    uploadStage: event.uploadStage,
    storageProvider: event.storageProvider,
    extractionStage: event.extractionStage,
    aiProvider: event.aiProvider,
    model: event.model,
    failureReason: event.failureReason ? String(event.failureReason).slice(0, 240) : undefined,
    retryCount: typeof event.retryCount === "number" ? event.retryCount : undefined,
    ts: Date.now(),
  };
  if (level === "error") {
    console.error("[AttachmentPipeline]", safePayload);
  } else if (level === "warn") {
    console.warn("[AttachmentPipeline]", safePayload);
  } else if (typeof import.meta !== "undefined" && (import.meta as any).env?.DEV) {
    console.info("[AttachmentPipeline]", safePayload);
  }
}

interface EphemeralBlobEntry {
  blob: Blob;
  fileName: string;
  mimeType: string;
  size: number;
  previewUrl?: string;
  createdAt: number;
}

// Ephemeral in-memory registry keeping original File/Blob until send/delivery
// so blob: URL revocations or failed cloud uploads never silently lose the user's bytes.
const MAX_EPHEMERAL_BLOBS = 64;
const ephemeralBlobs = new Map<string, EphemeralBlobEntry>();
const ephemeralKeyByUrl = new Map<string, string>();

export function registerOriginalBlob(
  attachmentId: string,
  blob: Blob,
  meta?: { fileName?: string; mimeType?: string; previewUrl?: string }
): void {
  if (!attachmentId || !blob || blob.size <= 0) return;
  const entry: EphemeralBlobEntry = {
    blob,
    fileName: sanitizeAttachmentFileName(meta?.fileName || ("name" in blob ? (blob as File).name : "attachment")),
    mimeType: normalizeMimeType(meta?.mimeType || blob.type || "application/octet-stream"),
    size: blob.size,
    previewUrl: meta?.previewUrl,
    createdAt: Date.now(),
  };
  ephemeralBlobs.set(attachmentId, entry);
  if (meta?.previewUrl) {
    ephemeralKeyByUrl.set(meta.previewUrl, attachmentId);
  }
  if (ephemeralBlobs.size > MAX_EPHEMERAL_BLOBS) {
    const oldestKey = ephemeralBlobs.keys().next().value;
    if (oldestKey) {
      releaseOriginalBlob(oldestKey);
    }
  }
}

export function bindUrlToOriginalBlob(attachmentId: string, url: string): void {
  if (!attachmentId || !url || !ephemeralBlobs.has(attachmentId)) return;
  ephemeralKeyByUrl.set(url, attachmentId);
}

export function getOriginalBlob(idOrUrl: string): EphemeralBlobEntry | null {
  if (!idOrUrl) return null;
  const direct = ephemeralBlobs.get(idOrUrl);
  if (direct) return direct;
  const mappedId = ephemeralKeyByUrl.get(idOrUrl);
  if (mappedId) {
    return ephemeralBlobs.get(mappedId) || null;
  }
  return null;
}

export function releaseOriginalBlob(attachmentId: string): void {
  const entry = ephemeralBlobs.get(attachmentId);
  if (!entry) return;
  ephemeralBlobs.delete(attachmentId);
  for (const [url, id] of ephemeralKeyByUrl.entries()) {
    if (id === attachmentId) ephemeralKeyByUrl.delete(url);
  }
}

/**
 * Exact metadata matcher for an attachment reference.
 * Avoids unsafe array-index pairing when items are deduplicated, reordered, or skipped.
 */
export function matchMediaMetadata(
  attachmentRef: string,
  mediaItems?: MediaMetadata[]
): MediaMetadata | undefined {
  if (!attachmentRef || !mediaItems || mediaItems.length === 0) return undefined;
  // 1. Exact stable ID / storage path / content hash match first
  const stableMatch = mediaItems.find((m) => {
    if (!m) return false;
    if (m.fileId && (m.fileId === attachmentRef || attachmentRef.includes(m.fileId))) return true;
    if (m.storagePath && m.storagePath !== "memory-only" && m.storagePath !== "inline-data" && (m.storagePath === attachmentRef || attachmentRef.includes(m.storagePath))) return true;
    if (m.mediaId && (m.mediaId === attachmentRef || attachmentRef === `idb-media:${m.mediaId}` || attachmentRef === `idb-img:${m.mediaId}`)) return true;
    if (m.contentHash && m.contentHash.length >= 16 && attachmentRef.includes(m.contentHash)) return true;
    return false;
  });
  if (stableMatch) return stableMatch;
  // 2. Fallback to exact URL match or non-local mediaId substring
  return mediaItems.find((m) => {
    if (!m) return false;
    if (m.downloadURL && m.downloadURL === attachmentRef) return true;
    if (m.mediaId && !m.mediaId.startsWith("mem_") && !m.mediaId.startsWith("local_") && attachmentRef.includes(m.mediaId)) {
      return true;
    }
    return false;
  });
}

/**
 * Builds a stable deduplication signature for user-selected files.
 */
export function computeFileSelectionSignature(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}::${normalizeMimeType(file.type)}`;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const cleaned = String(base64 || "").replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  if (!cleaned) return new Uint8Array(0);
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(cleaned, "base64"));
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (!bytes || bytes.length === 0) return "";
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Strictly validates that a base64 payload is non-empty and produces at least 1 byte.
 */
export function isValidNonEmptyBase64(data?: string | null): boolean {
  if (!data || typeof data !== "string") return false;
  const trimmed = data.trim();
  if (trimmed.length < 4) return false;
  return /^[A-Za-z0-9+/=\r\n]+$/.test(trimmed);
}

/**
 * Converts a browser-loadable non-native image blob (BMP, TIFF, ICO, AVIF, etc.)
 * into PNG or JPEG so vision models accept it reliably.
 */
export async function convertImageBlobForAi(
  blob: Blob,
  mimeType: string,
  fileName?: string
): Promise<{ blob: Blob; mimeType: string; converted: boolean }> {
  const norm = normalizeMimeType(mimeType || blob.type);
  if (norm === "image/png" || norm === "image/jpeg" || norm === "image/webp" || norm === "image/gif") {
    return { blob, mimeType: norm, converted: false };
  }
  if (norm === "image/svg+xml") {
    return { blob, mimeType: norm, converted: false };
  }
  if (typeof document === "undefined") {
    return { blob, mimeType: norm, converted: false };
  }

  // HEIC/HEIF path uses existing dedicated decoder
  if (norm === "image/heic" || norm === "image/heif" || /\.(heic|heif)$/i.test(fileName || "")) {
    const { convertHeicToBrowserBlob } = await import("../utils/fileValidation");
    const conv = await convertHeicToBrowserBlob(blob, { toType: "image/jpeg", quality: 0.9 });
    return { blob: conv.blob, mimeType: normalizeMimeType(conv.mimeType || "image/jpeg"), converted: conv.converted };
  }

  // BMP / TIFF / ICO / AVIF browser raster conversion to PNG
  const targetMime = norm === "image/avif" ? "image/webp" : "image/png";
  try {
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, bitmap.width || 1);
      canvas.height = Math.max(1, bitmap.height || 1);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close?.();
        const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, targetMime, 0.92));
        if (out && out.size > 0) {
          return { blob: out, mimeType: out.type || targetMime, converted: true };
        }
      }
    }
  } catch {
    // Fall through to <img> element decoding
  }

  try {
    const url = URL.createObjectURL(blob);
    const convertedBlob = await new Promise<Blob | null>((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => {
        URL.revokeObjectURL(url);
        resolve(null);
      }, 10000);
      img.onload = () => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, img.naturalWidth || img.width || 1);
          canvas.height = Math.max(1, img.naturalHeight || img.height || 1);
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(null);
          ctx.drawImage(img, 0, 0);
          canvas.toBlob((res) => resolve(res), targetMime, 0.92);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
    if (convertedBlob && convertedBlob.size > 0) {
      return { blob: convertedBlob, mimeType: convertedBlob.type || targetMime, converted: true };
    }
  } catch {}

  return { blob, mimeType: norm, converted: false };
}

/**
 * Resolves a MIME type by combining explicit MIME, extension registry, and magic bytes.
 */
export async function resolveAccurateMime(
  blob: Blob,
  fileName?: string,
  hintMime?: string
): Promise<{ mimeType: string; dangerousSignature: string | null }> {
  let head = new Uint8Array(0);
  try {
    head = new Uint8Array(await blob.slice(0, 256).arrayBuffer());
  } catch {}
  const dangerousSignature = detectDangerousBinarySignature(head);
  const sigMime = detectMimeBySignature(head);
  const regSpec = resolveFormatFromFilename(fileName || "", hintMime || blob.type || "");
  const normHint = normalizeMimeType(hintMime || blob.type || "");

  // Keep specialized OOXML/ODF/EPUB MIME when magic bytes simply say application/zip
  if (sigMime === "application/zip" && /\.(docx|xlsx|pptx|odt|ods|odp|epub)$/i.test(fileName || "")) {
    return { mimeType: regSpec.mimeType, dangerousSignature };
  }
  // Keep specific legacy Office MIME when magic bytes say OLE compound file
  if (sigMime === "application/x-ole-storage" && /\.(doc|xls|ppt)$/i.test(fileName || "")) {
    return { mimeType: regSpec.mimeType, dangerousSignature };
  }
  // Keep audio/mp4 for .m4a when container reports generic video/mp4
  if (sigMime === "video/mp4" && /\.m4a$/i.test(fileName || "")) {
    return { mimeType: "audio/mp4", dangerousSignature };
  }
  // Keep video/x-matroska for .mkv
  if (sigMime === "video/webm" && /\.mkv$/i.test(fileName || "")) {
    return { mimeType: "video/x-matroska", dangerousSignature };
  }

  if (sigMime) {
    return { mimeType: normalizeMimeType(sigMime), dangerousSignature };
  }
  if (regSpec.mimeType && regSpec.mimeType !== "application/octet-stream") {
    return { mimeType: normalizeMimeType(regSpec.mimeType), dangerousSignature };
  }
  return { mimeType: normHint || "application/octet-stream", dangerousSignature };
}

export interface VideoPreviewResult {
  thumbnailDataUrl?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  frames?: Array<{ mimeType: string; data: string; timestampSec: number }>;
}

/**
 * Generates a lightweight thumbnail + metadata (and optional representative frames)
 * for a browser-playable video file. Never throws if codec is unsupported in browser.
 */
export async function generateVideoThumbnailAndMeta(
  fileOrBlob: File | Blob,
  options: { extractFrames?: number; maxEdge?: number } = {}
): Promise<VideoPreviewResult> {
  if (typeof document === "undefined") return {};
  const maxEdge = options.maxEdge ?? 360;
  const extractFrames = options.extractFrames ?? 0;

  return new Promise((resolve) => {
    const objUrl = URL.createObjectURL(fileOrBlob);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (result: VideoPreviewResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {}
      URL.revokeObjectURL(objUrl);
      resolve(result);
    };

    const timer = setTimeout(() => finish({}), 8000);

    const captureFrame = (): { dataUrl: string; base64: string } | null => {
      const vw = video.videoWidth || 0;
      const vh = video.videoHeight || 0;
      if (vw <= 0 || vh <= 0) return null;
      const scale = Math.min(1, maxEdge / Math.max(vw, vh));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
      const comma = dataUrl.indexOf(",");
      return { dataUrl, base64: comma !== -1 ? dataUrl.slice(comma + 1) : "" };
    };

    const seekTo = (timeSec: number) =>
      new Promise<void>((res) => {
        const onSeeked = () => {
          video.removeEventListener("seeked", onSeeked);
          res();
        };
        video.addEventListener("seeked", onSeeked, { once: true });
        try {
          video.currentTime = Math.max(0, timeSec);
        } catch {
          video.removeEventListener("seeked", onSeeked);
          res();
        }
        setTimeout(() => {
          video.removeEventListener("seeked", onSeeked);
          res();
        }, 2500);
      });

    video.onloadedmetadata = async () => {
      const duration = Number.isFinite(video.duration) ? video.duration : undefined;
      const width = video.videoWidth || undefined;
      const height = video.videoHeight || undefined;
      const thumbTime = duration && duration > 0.5 ? Math.min(1, duration * 0.15) : 0;
      await seekTo(thumbTime);
      const thumb = captureFrame();
      const frames: Array<{ mimeType: string; data: string; timestampSec: number }> = [];

      if (extractFrames > 0 && duration && duration > 0) {
        for (let i = 0; i < extractFrames; i++) {
          const ts = Number((((i + 0.5) / extractFrames) * duration).toFixed(1));
          await seekTo(ts);
          const f = captureFrame();
          if (f?.base64) {
            frames.push({ mimeType: "image/jpeg", data: f.base64, timestampSec: ts });
          }
        }
      }

      finish({
        thumbnailDataUrl: thumb?.dataUrl,
        durationSeconds: duration,
        width,
        height,
        frames: frames.length > 0 ? frames : undefined,
      });
    };

    video.onerror = () => finish({});
    video.src = objUrl;
  });
}

/**
 * Reads duration metadata from a browser-playable audio file without failing on unsupported codecs.
 */
export async function getAudioDurationSeconds(fileOrBlob: File | Blob): Promise<number | undefined> {
  if (typeof document === "undefined") return undefined;
  return new Promise((resolve) => {
    const objUrl = URL.createObjectURL(fileOrBlob);
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    let settled = false;
    const finish = (dur?: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        audio.removeAttribute("src");
        audio.load();
      } catch {}
      URL.revokeObjectURL(objUrl);
      resolve(dur);
    };
    const timer = setTimeout(() => finish(undefined), 5000);
    audio.onloadedmetadata = () => {
      finish(Number.isFinite(audio.duration) ? audio.duration : undefined);
    };
    audio.onerror = () => finish(undefined);
    audio.src = objUrl;
  });
}

export interface ChunkedUploadResult {
  fileId: string;
  downloadURL: string;
  signedDownloadUrl?: string;
  storagePath: string;
  bytesWritten: number;
  mimeType: string;
  sha256?: string;
  durable?: boolean;
}

const DEFAULT_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB keeps every chunk comfortably under Vercel's 4.5 MB limit

/**
 * Uploads a Blob/File reliably to `/api/files/upload-stream` using binary chunks,
 * sequence headers, per-chunk retry with backoff, abort cancellation, and stale-part cleanup.
 */
export async function chunkedUploadToVault(
  blob: Blob,
  options: {
    fileName: string;
    mimeType: string;
    idToken: string;
    attachmentId?: string;
    chunkSize?: number;
    maxRetries?: number;
    signal?: AbortSignal;
    onProgress?: (pct: number) => void;
  }
): Promise<ChunkedUploadResult> {
  if (!blob || blob.size <= 0) {
    throw new Error(`Cannot upload "${options.fileName}": file data is empty (0 bytes).`);
  }
  if (!options.idToken) {
    throw new Error("Sign in required to save uploaded files.");
  }

  const safeName = sanitizeAttachmentFileName(options.fileName);
  const mimeType = normalizeMimeType(options.mimeType || blob.type || "application/octet-stream");
  const chunkSize = Math.max(256 * 1024, Math.min(options.chunkSize ?? DEFAULT_CHUNK_BYTES, 3.5 * 1024 * 1024));
  const maxRetries = options.maxRetries ?? 2;
  const totalChunks = Math.max(1, Math.ceil(blob.size / chunkSize));
  const expectedSha256 = await computeBlobSha256Hex(blob);
  const uploadId = `upl_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const endpoint = resolveApiUrl("/api/files/upload-stream");

  const abortCleanup = () => {
    fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.idToken}`,
        "x-upload-id": uploadId,
        "x-upload-cancel": "true",
        "x-file-name": safeName,
      },
      body: new Uint8Array(0),
    }).catch(() => {});
  };

  let lastResult: any = null;
  for (let idx = 0; idx < totalChunks; idx++) {
    if (options.signal?.aborted) {
      abortCleanup();
      throw new DOMException("Upload cancelled", "AbortError");
    }

    const start = idx * chunkSize;
    const end = Math.min(blob.size, start + chunkSize);
    const chunkBuf = await blob.slice(start, end).arrayBuffer();
    const isFinal = idx === totalChunks - 1;

    let attempt = 0;
    let chunkSucceeded = false;
    let lastErr: Error | null = null;

    while (attempt <= maxRetries && !chunkSucceeded) {
      attempt++;
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30_000);
        const onParentAbort = () => controller.abort();
        options.signal?.addEventListener("abort", onParentAbort, { once: true });

        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${options.idToken}`,
              "Content-Type": "application/octet-stream",
              "x-file-name": safeName,
              "x-file-mime": mimeType,
              "x-upload-id": uploadId,
              "x-chunk-index": String(idx),
              "x-chunk-total": String(totalChunks),
              "x-expected-size": String(blob.size),
              ...(expectedSha256 ? { "x-expected-sha256": expectedSha256 } : {}),
              "x-upload-final": isFinal ? "true" : "false",
            },
            body: chunkBuf,
            signal: controller.signal,
          });

          if (!res.ok) {
            let errText = `Upload chunk ${idx + 1}/${totalChunks} failed (${res.status})`;
            try {
              const j = await res.json();
              if (j?.error) errText = j.error;
            } catch {}
            // Do not retry 4xx validation/auth errors
            if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
              throw new Error(errText);
            }
            throw new Error(errText);
          }

          lastResult = await res.json();
          chunkSucceeded = true;
        } finally {
          clearTimeout(timeoutId);
          options.signal?.removeEventListener("abort", onParentAbort);
        }
      } catch (err: any) {
        if (options.signal?.aborted) {
          abortCleanup();
          throw new DOMException("Upload cancelled", "AbortError");
        }
        lastErr = err instanceof Error ? err : new Error(String(err));
        logAttachmentEvent(
          {
            attachmentId: options.attachmentId || uploadId,
            fileName: safeName,
            mimeType,
            originalSize: blob.size,
            uploadStage: `chunk_${idx + 1}_of_${totalChunks}`,
            storageProvider: "server_vault",
            failureReason: lastErr.message,
            retryCount: attempt,
          },
          "warn"
        );
        if (attempt > maxRetries || /blocked|empty|exceeds|sign in|401|403|400/i.test(lastErr.message)) {
          abortCleanup();
          throw lastErr;
        }
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }

    if (options.onProgress) {
      options.onProgress(Math.round(((idx + 1) / totalChunks) * 100));
    }
  }

  const fileRecord = lastResult?.file || lastResult?.record;
  const fileId = fileRecord?.id || "";
  const downloadURL = fileRecord?.downloadUrl || (fileId ? `/api/files/${fileId}/download` : "");
  if (!downloadURL) {
    throw new Error(`Upload finalized for "${safeName}", but server did not return a download reference.`);
  }

  return {
    fileId,
    downloadURL,
    signedDownloadUrl: fileRecord?.signedDownloadUrl,
    storagePath: fileRecord?.relativePath || `files/${fileId}`,
    bytesWritten: Number(lastResult?.bytesWritten || blob.size),
    mimeType: normalizeMimeType(fileRecord?.mimeType || mimeType),
    sha256: lastResult?.sha256 || expectedSha256,
    durable: typeof lastResult?.durable === "boolean" ? lastResult.durable : undefined,
  };
}

/**
 * Checks whether an attachment reference points to a permanent (reload-safe) resource.
 */
export function isPermanentAttachmentRef(ref?: string): boolean {
  if (!ref || typeof ref !== "string") return false;
  if (ref.startsWith("blob:")) return false;
  if (ref.startsWith("idb-media:") || ref.startsWith("idb-img:")) return true;
  if (ref.startsWith("https://") || ref.startsWith("http://")) return true;
  if (ref.startsWith("/api/files/") || ref.startsWith("/api/media/")) return true;
  return false;
}

/**
 * Helper describing capabilities honestly for UI/AI messaging.
 */
export function describeAttachmentCapabilities(fileName?: string, mimeType?: string) {
  return getFormatCapabilities(fileName || "", mimeType || "");
}

/**
 * Computes a lowercase hex SHA-256 hash of a Blob/File for content-hash deduplication.
 */
export async function computeBlobSha256Hex(blob: Blob): Promise<string | undefined> {
  try {
    if (!blob || blob.size <= 0) return undefined;
    if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
      const buf = await blob.arrayBuffer();
      const hashBuf = await crypto.subtle.digest("SHA-256", buf);
      return Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {}
  return undefined;
}

export type AttachmentAiProvider = "gemini" | "puter" | "amai" | "title" | "generic";

const PROVIDER_INLINE_MAX_BYTES: Record<AttachmentAiProvider, number> = {
  gemini: 18 * 1024 * 1024,
  amai: 18 * 1024 * 1024,
  puter: 20 * 1024 * 1024,
  title: 10 * 1024 * 1024,
  generic: 80 * 1024 * 1024,
};

function validateProviderCompatibility(
  provider: AttachmentAiProvider,
  mimeType: string,
  approxBytes: number,
  fileName?: string
): { ok: true } | { ok: false; code: "size_limit" | "unsupported_for_provider"; reason: string } {
  const maxForProvider = PROVIDER_INLINE_MAX_BYTES[provider] ?? PROVIDER_INLINE_MAX_BYTES.generic;
  if (approxBytes > maxForProvider) {
    return {
      ok: false,
      code: "size_limit",
      reason: `Attachment "${fileName || "file"}" exceeds the ${Math.round(maxForProvider / (1024 * 1024))} MB inline limit for ${provider}.`,
    };
  }
  const norm = normalizeMimeType(mimeType);
  if ((provider === "gemini" || provider === "title") && norm === "image/svg+xml") {
    return {
      ok: false,
      code: "unsupported_for_provider",
      reason: `Raw SVG "${fileName || "image.svg"}" is not accepted inline by ${provider}; rasterize to PNG or inspect as text.`,
    };
  }
  return { ok: true };
}

export type ResolveAttachmentForAIResult =
  | {
      ok: true;
      mimeType: string;
      data: string;
      approxBytes: number;
      fileName?: string;
      attachmentId?: string;
      storagePath?: string;
      source: "blob" | "data_url" | "ephemeral" | "indexeddb" | "remote" | "vault" | "supabase";
    }
  | {
      ok: false;
      reason: string;
      code: "empty" | "blocked_signature" | "size_limit" | "unavailable" | "invalid_input" | "unsupported_for_provider";
      fileName?: string;
      attachmentId?: string;
    };

/**
 * Central validated attachment resolver for ALL AI providers (Gemini, Puter, AMAI, Title).
 * Supports File/Blob objects, data: URLs, local-att: refs, idb-media:/idb-img:,
 * Supabase storage paths, signed URLs (auto-resigning via callback), and /api/files/ IDs.
 * Never returns empty base64 payloads or silently drops attachments.
 */
export async function resolveAttachmentForAI(
  input: string | File | Blob,
  hintMeta?: {
    fileName?: string;
    mimeType?: string;
    attachmentId?: string;
    storagePath?: string;
  },
  options?: {
    maxBytes?: number;
    provider?: AttachmentAiProvider;
    enforceProviderMime?: boolean;
    fetchBase64?: (
      ref: string,
      meta?: { fileName?: string; mimeType?: string; attachmentId?: string; storagePath?: string }
    ) => Promise<{ mimeType: string; data: string } | null>;
  }
): Promise<ResolveAttachmentForAIResult> {
  const provider: AttachmentAiProvider = options?.provider ?? "generic";
  const maxBytes = options?.maxBytes ?? PROVIDER_INLINE_MAX_BYTES[provider] ?? 80 * 1024 * 1024;
  const fallbackName = hintMeta?.fileName || (input instanceof File ? input.name : undefined);
  const attachmentId = hintMeta?.attachmentId;

  const finalizeSuccess = (
    mimeType: string,
    data: string,
    approxBytes: number,
    source: Extract<ResolveAttachmentForAIResult, { ok: true }>["source"]
  ): ResolveAttachmentForAIResult => {
    const normMime = normalizeMimeType(mimeType || hintMeta?.mimeType || "application/octet-stream");
    if (options?.enforceProviderMime) {
      const compat = validateProviderCompatibility(provider, normMime, approxBytes, fallbackName);
      if (compat.ok === false) {
        return { ok: false, code: compat.code, reason: compat.reason, fileName: fallbackName, attachmentId };
      }
    } else if (approxBytes > maxBytes) {
      return {
        ok: false,
        code: "size_limit",
        reason: `Attachment exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
        fileName: fallbackName,
        attachmentId,
      };
    }
    return {
      ok: true,
      mimeType: normMime,
      data,
      approxBytes,
      fileName: fallbackName,
      attachmentId,
      storagePath: hintMeta?.storagePath,
      source,
    };
  };

  if (!input && !hintMeta?.storagePath) {
    return { ok: false, code: "invalid_input", reason: "Attachment reference is missing.", fileName: fallbackName, attachmentId };
  }

  // Direct File / Blob input
  if (typeof input !== "string") {
    if (input.size <= 0) {
      return { ok: false, code: "empty", reason: "Attachment data is empty (0 bytes).", fileName: fallbackName, attachmentId };
    }
    if (input.size > maxBytes) {
      return {
        ok: false,
        code: "size_limit",
        reason: `Attachment exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
        fileName: fallbackName,
        attachmentId,
      };
    }
    const { mimeType, dangerousSignature } = await resolveAccurateMime(input, fallbackName, hintMeta?.mimeType);
    if (dangerousSignature) {
      return {
        ok: false,
        code: "blocked_signature",
        reason: `Blocked unsafe binary (${dangerousSignature}).`,
        fileName: fallbackName,
        attachmentId,
      };
    }
    let activeBlob: Blob = input;
    let finalMime = normalizeMimeType(mimeType);
    if (finalMime.startsWith("image/") && finalMime !== "image/svg+xml") {
      try {
        const conv = await convertImageBlobForAi(activeBlob, finalMime, fallbackName);
        if (conv.converted && conv.blob.size > 0) {
          activeBlob = conv.blob;
          finalMime = normalizeMimeType(conv.mimeType);
        }
      } catch {}
    }
    const bytes = new Uint8Array(await activeBlob.arrayBuffer());
    const data = bytesToBase64(bytes);
    if (!isValidNonEmptyBase64(data)) {
      return { ok: false, code: "empty", reason: "Attachment encoding produced empty data.", fileName: fallbackName, attachmentId };
    }
    return finalizeSuccess(finalMime, data, bytes.length, "blob");
  }

  // String reference (data:, local-att:, idb-*, blob:, supabase storagePath, http(s), /api/files/*)
  const ref = String(input || "").trim() || String(hintMeta?.storagePath || "").trim();
  if (!ref) {
    return { ok: false, code: "invalid_input", reason: "Attachment reference is blank.", fileName: fallbackName, attachmentId };
  }

  if (ref.startsWith("data:")) {
    const commaIdx = ref.indexOf(",");
    if (commaIdx === -1) {
      return { ok: false, code: "invalid_input", reason: "Malformed data URL attachment.", fileName: fallbackName, attachmentId };
    }
    const header = ref.slice(0, commaIdx);
    const data = ref.slice(commaIdx + 1).trim();
    if (!isValidNonEmptyBase64(data)) {
      return { ok: false, code: "empty", reason: "Data URL attachment payload is empty.", fileName: fallbackName, attachmentId };
    }
    const rawMime = header.match(/data:([^;]+)/i)?.[1] || hintMeta?.mimeType || "application/octet-stream";
    const mimeType = normalizeMimeType(rawMime);
    const headBytes = decodeBase64ToBytes(data.slice(0, 64));
    const danger = detectDangerousBinarySignature(headBytes);
    if (danger) {
      return {
        ok: false,
        code: "blocked_signature",
        reason: `Blocked unsafe binary (${danger}).`,
        fileName: fallbackName,
        attachmentId,
      };
    }
    const approxBytes = Math.floor((data.length * 3) / 4);
    return finalizeSuccess(mimeType, data, approxBytes, "data_url");
  }

  // Ephemeral original-Blob registry check (also recovers revoked blob: URLs while session is alive)
  const eph = getOriginalBlob(ref) || (attachmentId ? getOriginalBlob(attachmentId) : null);
  if (eph?.blob && eph.blob.size > 0) {
    const resolvedBlob = await resolveAttachmentForAI(eph.blob, {
      ...hintMeta,
      fileName: hintMeta?.fileName || eph.fileName,
      mimeType: hintMeta?.mimeType || eph.mimeType,
    }, options);
    if (resolvedBlob.ok) {
      return { ...resolvedBlob, source: "ephemeral" };
    }
    return resolvedBlob;
  }

  // Explicitly refuse dangling local-only / blob: references without ephemeral bytes
  if (ref.startsWith("local-att:")) {
    return {
      ok: false,
      code: "unavailable",
      reason: `Local-only attachment "${fallbackName || ref}" is no longer available in memory. Please re-attach the file.`,
      fileName: fallbackName,
      attachmentId,
    };
  }
  if (ref.startsWith("blob:") && !options?.fetchBase64) {
    return {
      ok: false,
      code: "unavailable",
      reason: `Temporary browser blob URL for "${fallbackName || "attachment"}" cannot be sent without original bytes.`,
      fileName: fallbackName,
      attachmentId,
    };
  }

  // Delegate remote / IndexedDB / vault / Supabase storagePath lookup to injected resolver
  try {
    const fn = options?.fetchBase64;
    if (fn) {
      const res = await fn(ref, hintMeta);
      if (!res || !isValidNonEmptyBase64(res.data)) {
        return {
          ok: false,
          code: "unavailable",
          reason: `Attachment "${fallbackName || "file"}" data was empty or unavailable.`,
          fileName: fallbackName,
          attachmentId,
        };
      }
      const headBytes = decodeBase64ToBytes(res.data.slice(0, 64));
      const danger = detectDangerousBinarySignature(headBytes);
      if (danger) {
        return {
          ok: false,
          code: "blocked_signature",
          reason: `Blocked unsafe binary (${danger}).`,
          fileName: fallbackName,
          attachmentId,
        };
      }
      const approxBytes = Math.floor((res.data.length * 3) / 4);
      const isBareSupabasePath =
        !ref.startsWith("http://") &&
        !ref.startsWith("https://") &&
        !ref.startsWith("/") &&
        !ref.startsWith("idb-") &&
        !ref.startsWith("blob:") &&
        ref.includes("/");
      const source: Extract<ResolveAttachmentForAIResult, { ok: true }>["source"] = ref.startsWith("idb-")
        ? "indexeddb"
        : ref.startsWith("/api/files/") || ref.startsWith("/api/media/")
        ? "vault"
        : isBareSupabasePath
        ? "supabase"
        : "remote";
      return finalizeSuccess(res.mimeType, res.data, approxBytes, source);
    }
  } catch (err: any) {
    const msg = err?.message || "Failed to resolve attachment.";
    return {
      ok: false,
      code: /blocked unsafe binary/i.test(msg) ? "blocked_signature" : "unavailable",
      reason: msg,
      fileName: fallbackName,
      attachmentId,
    };
  }

  return {
    ok: false,
    code: "unavailable",
    reason: `Attachment "${fallbackName || "file"}" data was empty or unavailable.`,
    fileName: fallbackName,
    attachmentId,
  };
}


