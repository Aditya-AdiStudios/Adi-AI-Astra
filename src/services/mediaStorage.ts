import { ref as storageRef, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { storage, auth, ensureFirebaseAuth } from "./firebase";
import { cacheMediaBlob, cacheMediaBlobDeduped, getCachedMediaBlob, markMediaSyncStatus } from "./indexedDBCache";
import { classifyMediaKind } from "./storageAuditCore";
import {
  dataUrlToBlobFast,
  downscaleImageToBlob,
  createThumbnailBlob,
  DEFAULT_IMAGE_MAX_EDGE,
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_TARGET_MAX_BYTES,
  isIdbMediaRef,
  toIdbMediaRef,
} from "./mediaHash";
import { MediaMetadata, Message, ChatSession } from "../types";
import {
  validateFile,
  compressAndOptimizeImage,
  convertHeicToBrowserBlob,
  isHeicFile,
  formatFileSize,
} from "../utils/fileValidation";
import { resolveApiUrl } from "../config/api";
import { normalizeMimeType } from "../shared/fileFormatRegistry";
import {
  bindUrlToOriginalBlob,
  chunkedUploadToVault,
  computeBlobSha256Hex,
  convertImageBlobForAi,
  getOriginalBlob,
  isValidNonEmptyBase64,
  logAttachmentEvent,
  registerOriginalBlob,
  resolveAccurateMime,
  resolveAttachmentForAI,
  type AttachmentAiProvider,
  type ResolveAttachmentForAIResult,
} from "./attachmentPipeline";

export interface UploadMediaOptions {
  userId?: string;
  conversationId?: string;
  attachmentId?: string;
  type?: "image" | "video" | "audio" | "file";
  category?: MediaMetadata["category"];
  fileName?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  thumbnailURL?: string;
  extractionStatus?: MediaMetadata["extractionStatus"];
  extractedPreview?: string;
  model?: string;
  signal?: AbortSignal;
  onProgress?: (progressPercent: number) => void;
}

/**
 * Returns true ONLY when a real non-anonymous user is signed in via Firebase Auth.
 * Guest / signed-out sessions must never persist images, videos, audio, or files.
 */
export function isUserSignedInForStorage(): boolean {
  const u = auth?.currentUser;
  return Boolean(u && !u.isAnonymous && u.uid);
}

/**
 * Resolves a real Firebase ID token for signed-in users, or "" if signed out.
 */
export async function getSignedInIdToken(): Promise<string> {
  if (!isUserSignedInForStorage() || !auth.currentUser) return "";
  try {
    return await auth.currentUser.getIdToken();
  } catch {
    return "";
  }
}

/**
 * Converts a data URL / base64 string to a standard binary Blob.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  return dataUrlToBlobFast(dataUrl);
}

/**
 * Converts a Blob to a data URL string if needed.
 */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Determines file extension from mime type.
 */
function getExtensionFromMime(mime: string, fallbackName?: string): string {
  if (fallbackName && fallbackName.includes(".")) {
    const ext = fallbackName.split(".").pop();
    if (ext && ext.length <= 5) return ext.toLowerCase();
  }

  const m = (mime || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("gif")) return "gif";
  if (m.includes("svg")) return "svg";
  if (m.includes("mp4")) return "mp4";
  if (m.includes("webm")) return "webm";
  if (m.includes("quicktime")) return "mov";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("wav")) return "wav";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("pdf")) return "pdf";
  return "bin";
}

/**
 * Determines media type from mime string.
 */
export function getMediaTypeFromMime(mime: string): "image" | "video" | "audio" | "file" {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "file";
}

/**
 * Fallback upload to backend server proxy route if direct client storage encounters issues.
 */
async function uploadViaBackendProxy(
  blob: Blob,
  fileName: string,
  userId: string,
  kind?: "image" | "video" | "audio" | "file",
  model?: string,
  onProgress?: (pct: number) => void
): Promise<{ downloadURL: string; storagePath: string; mediaId?: string }> {
  const token = await getSignedInIdToken();
  if (!token) {
    throw new Error("Sign in required to save uploaded media.");
  }
  const dataUrl = await blobToDataUrl(blob);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", resolveApiUrl("/api/media/save"));
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = 45000;

    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const pct = Math.round((event.loaded / event.total) * 100);
          onProgress(pct);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const res = JSON.parse(xhr.responseText);
          const mediaUrl = res?.media?.url || res?.downloadURL || res?.url || "";
          if (!mediaUrl) {
            reject(new Error("Missing media URL in backend response"));
            return;
          }
          resolve({
            downloadURL: mediaUrl,
            storagePath: `users/${userId}/media/${res?.media?.mediaId || fileName}`,
            mediaId: res?.media?.mediaId,
          });
        } catch {
          reject(new Error("Invalid backend media upload response"));
        }
      } else {
        reject(new Error(`Server media upload failed: ${xhr.status} ${xhr.statusText}`));
      }
    };

    xhr.ontimeout = () => {
      reject(new Error("Backend media upload timed out, using local cache"));
    };

    xhr.onerror = () => reject(new Error("Network error during backend media upload"));

    xhr.send(JSON.stringify({
      dataUrl,
      fileName,
      mimeType: blob.type || "application/octet-stream",
      kind,
      ...(model ? { model } : {}),
    }));
  });
}

/**
 * Uploads a native File or binary Blob directly with progress tracking and persistent caching.
 */
export async function uploadMediaFile(
  fileOrBlob: File | Blob,
  options: UploadMediaOptions = {}
): Promise<MediaMetadata> {
  // Validate file integrity, mime type, and security constraints
  const validation = validateFile(fileOrBlob, {
    maxSizeMB: 80
  });
  if (!validation.valid) {
    throw new Error(validation.error || "File validation failed");
  }

  const isSignedIn = isUserSignedInForStorage();
  const uid = isSignedIn ? (auth.currentUser?.uid || "") : "";
  const rawMimeType = normalizeMimeType(fileOrBlob.type || validation.normalizedMime || "application/octet-stream");
  const type = options.type || getMediaTypeFromMime(rawMimeType);
  const resolvedCategory = options.category || validation.category;

  if (options.signal?.aborted) {
    throw new DOMException("Upload cancelled", "AbortError");
  }

  // Downscale images in browser: longest edge 1600px, WebP quality 0.82 (fallback JPEG), target <= 500 KB
  let activeBlob: Blob = fileOrBlob;
  let finalWidth = options.width;
  let finalHeight = options.height;

  if (type === "image" && !rawMimeType.includes("svg")) {
    try {
      if (await isHeicFile(activeBlob)) {
        const conv = await convertHeicToBrowserBlob(activeBlob, { toType: "image/jpeg", quality: 0.92 });
        activeBlob = conv.blob;
      } else if (/^image\/(bmp|tiff|x-icon|avif)$/i.test(rawMimeType)) {
        const conv = await convertImageBlobForAi(activeBlob, rawMimeType, options.fileName);
        if (conv.converted) activeBlob = conv.blob;
      }
      const opt = await downscaleImageToBlob(activeBlob, {
        maxEdge: DEFAULT_IMAGE_MAX_EDGE,
        quality: DEFAULT_IMAGE_QUALITY,
        targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      });
      activeBlob = opt.blob;
      finalWidth = opt.width || finalWidth;
      finalHeight = opt.height || finalHeight;
    } catch (optErr) {
      logAttachmentEvent(
        {
          attachmentId: options.attachmentId || "upload",
          fileName: options.fileName,
          mimeType: rawMimeType,
          originalSize: fileOrBlob.size,
          uploadStage: "image_optimize",
          failureReason: (optErr as any)?.message || String(optErr),
        },
        "warn"
      );
    }
  }

  const mimeType = normalizeMimeType(activeBlob.type || rawMimeType);
  const ext = getExtensionFromMime(mimeType, options.fileName);

  // STRICT PRIVACY RULE: Never store user media/files on disk, IndexedDB, Supabase, or server when signed out.
  if (!isSignedIn || !uid) {
    const localId = options.attachmentId || `mem_${crypto.randomUUID()}`;
    const localRef = `local-att:${localId}`;
    registerOriginalBlob(localId, activeBlob, { fileName: options.fileName || `ephemeral.${ext}`, mimeType });
    bindUrlToOriginalBlob(localId, localRef);
    if (options.onProgress) options.onProgress(100);
    return {
      mediaId: localId,
      type,
      category: resolvedCategory,
      mimeType,
      storagePath: "memory-only",
      downloadURL: localRef,
      thumbnailURL: options.thumbnailURL,
      fileName: options.fileName || `ephemeral.${ext}`,
      size: activeBlob.size,
      width: finalWidth,
      height: finalHeight,
      durationSeconds: options.durationSeconds,
      uploadStatus: "local_only",
      processingStatus: "local_only",
      extractionStatus: options.extractionStatus,
      extractedPreview: options.extractedPreview,
      storageProvider: "memory",
      createdAt: Date.now(),
    };
  }

  if (options.onProgress) options.onProgress(20);

  // 1. Compute SHA-256 content hash & store ONCE as a Blob (+ 256px thumbnail) in IndexedDB `media_cache`
  let mediaId: string = crypto.randomUUID();
  let localRef = "";
  let thumbBlob: Blob | null = null;
  if (type === "image" && !mimeType.includes("svg")) {
    thumbBlob = await createThumbnailBlob(activeBlob);
  }

  let storageProvider: MediaMetadata["storageProvider"] = "memory";
  try {
    const stored = await cacheMediaBlobDeduped(activeBlob, {
      mimeType,
      mediaKind: classifyMediaKind(mimeType),
      syncStatus: "unsynced",
      width: finalWidth,
      height: finalHeight,
      thumbnailBlob: thumbBlob,
    });
    mediaId = stored.mediaId; // canonical `sha256:<hex>`
    localRef = stored.ref; // lightweight `idb-media:sha256:<hex>`
    if (stored.error) {
      logAttachmentEvent(
        {
          attachmentId: options.attachmentId || mediaId,
          fileName: options.fileName,
          mimeType,
          originalSize: activeBlob.size,
          uploadStage: "indexeddb_cache",
          failureReason: stored.error,
        },
        "warn"
      );
    }
    storageProvider = "indexeddb";
    if (options.onProgress) options.onProgress(40);
  } catch (cacheErr) {
    logAttachmentEvent(
      {
        attachmentId: options.attachmentId || mediaId,
        fileName: options.fileName,
        mimeType,
        originalSize: activeBlob.size,
        uploadStage: "indexeddb_cache",
        failureReason: (cacheErr as any)?.message || String(cacheErr),
      },
      "warn"
    );
    localRef = URL.createObjectURL(activeBlob);
    if (options.onProgress) options.onProgress(40);
  }

  if (options.signal?.aborted) {
    throw new DOMException("Upload cancelled", "AbortError");
  }

  const shortHash = mediaId.replace("sha256:", "").slice(0, 16);
  const fileName = options.fileName || `${shortHash}.${ext}`;
  const conversationPrefix = options.conversationId ? `${options.conversationId}/` : "";
  let storagePath = `users/${uid}/media/${conversationPrefix}${shortHash}.${ext}`;
  let downloadURL = localRef;
  let uploadedFileId: string | undefined;

  // 2. Upload to remote durable storage:
  //    - Private Supabase Storage direct presigned binary upload (works beyond 4.5 MB on Vercel!)
  //    - Chunked binary upload (/api/files/upload-stream) fallback
  let remoteUploaded = false;
  const contentHash = await computeBlobSha256Hex(activeBlob);
  try {
    const { isSupabaseConfigured, uploadMediaToSupabaseStorage } = await import("./supabase");
    if (isSupabaseConfigured() && activeBlob.size <= 80 * 1024 * 1024) {
      const supaResult = await uploadMediaToSupabaseStorage(
        activeBlob,
        fileName,
        mimeType,
        uid,
        {
          mediaId,
          contentHash,
          type,
          conversationId: options.conversationId,
          width: finalWidth,
          height: finalHeight,
        }
      );
      if (supaResult?.publicUrl) {
        downloadURL = supaResult.publicUrl;
        storagePath = supaResult.storagePath || storagePath;
        storageProvider = "supabase";
        remoteUploaded = true;
        markMediaSyncStatus(mediaId, "synced", { downloadURL: supaResult.publicUrl }).catch(() => {});
      }
    }

    if (!remoteUploaded && activeBlob.size <= 80 * 1024 * 1024) {
      const token = await getSignedInIdToken();
      if (token) {
        // Use chunked binary stream for all files > 2 MB and all documents/videos/audio/archives
        const preferChunkedVault = activeBlob.size > 2 * 1024 * 1024 || type !== "image";
        if (preferChunkedVault) {
          try {
            const chunkedRes = await chunkedUploadToVault(activeBlob, {
              fileName,
              mimeType,
              idToken: token,
              attachmentId: options.attachmentId || mediaId,
              signal: options.signal,
              onProgress: (pct) => {
                if (options.onProgress) options.onProgress(40 + Math.round(pct * 0.58));
              },
            });
            downloadURL = chunkedRes.downloadURL;
            storagePath = chunkedRes.storagePath;
            uploadedFileId = chunkedRes.fileId || undefined;
            storageProvider = "server_vault";
            // Only mark as durably cloud-ready when backend confirms durable storage (not os.tmpdir())
            remoteUploaded = chunkedRes.durable !== false;
            if (remoteUploaded) {
              markMediaSyncStatus(mediaId, "synced", { downloadURL: chunkedRes.downloadURL }).catch(() => {});
            } else {
              markMediaSyncStatus(mediaId, "local_only").catch(() => {});
            }
          } catch (chunkErr: any) {
            if (chunkErr?.name === "AbortError") throw chunkErr;
            markMediaSyncStatus(mediaId, "failed", { lastError: chunkErr?.message || String(chunkErr) }).catch(() => {});
            logAttachmentEvent(
              {
                attachmentId: options.attachmentId || mediaId,
                fileName,
                mimeType,
                originalSize: activeBlob.size,
                uploadStage: "chunked_vault_upload",
                storageProvider: "server_vault",
                failureReason: chunkErr?.message || String(chunkErr),
              },
              "warn"
            );
          }
        }

        if (!remoteUploaded && activeBlob.size <= 2.5 * 1024 * 1024) {
          try {
            const serverRes = await uploadViaBackendProxy(activeBlob, fileName, uid, type, options.model, (pct) => {
              if (options.onProgress) options.onProgress(40 + Math.round(pct * 0.55));
            });
            if (serverRes?.downloadURL) {
              downloadURL = serverRes.downloadURL;
              storagePath = serverRes.storagePath || storagePath;
              storageProvider = "server_vault";
              remoteUploaded = true;
              markMediaSyncStatus(mediaId, "synced", { downloadURL: serverRes.downloadURL }).catch(() => {});
            }
          } catch (proxyErr: any) {
            markMediaSyncStatus(mediaId, "failed", { lastError: proxyErr?.message || String(proxyErr) }).catch(() => {});
            logAttachmentEvent(
              {
                attachmentId: options.attachmentId || mediaId,
                fileName,
                mimeType,
                originalSize: activeBlob.size,
                uploadStage: "media_proxy_fallback",
                storageProvider: "server_vault",
                failureReason: proxyErr?.message || String(proxyErr),
              },
              "warn"
            );
          }
        }
      }
    }
  } catch (supaErr: any) {
    if (supaErr?.name === "AbortError" || supaErr?.__uploadRejected) throw supaErr;
    markMediaSyncStatus(mediaId, "failed", { lastError: supaErr?.message || String(supaErr) }).catch(() => {});
    logAttachmentEvent(
      {
        attachmentId: options.attachmentId || mediaId,
        fileName,
        mimeType,
        originalSize: activeBlob.size,
        uploadStage: "remote_storage",
        failureReason: supaErr?.message || String(supaErr),
      },
      "warn"
    );
  }

  if (options.onProgress) options.onProgress(100);

  if (!remoteUploaded && storageProvider === "indexeddb") {
    markMediaSyncStatus(mediaId, "local_only").catch(() => {});
  }

  const finalUploadStatus: MediaMetadata["uploadStatus"] = remoteUploaded ? "ready" : "local_only";

  logAttachmentEvent({
    attachmentId: options.attachmentId || mediaId,
    fileName,
    mimeType,
    originalSize: activeBlob.size,
    uploadStage: remoteUploaded ? "complete" : "local_only",
    storageProvider,
  });

  const mediaMetadata: MediaMetadata = {
    mediaId,
    fileId: uploadedFileId,
    type,
    category: resolvedCategory,
    mimeType,
    storagePath,
    downloadURL,
    thumbnailURL: options.thumbnailURL,
    fileName,
    size: activeBlob.size,
    width: finalWidth,
    height: finalHeight,
    durationSeconds: options.durationSeconds,
    uploadStatus: finalUploadStatus,
    processingStatus: remoteUploaded ? "ready" : "local_only",
    extractionStatus: options.extractionStatus,
    extractedPreview: options.extractedPreview,
    storageProvider,
    contentHash,
    createdAt: Date.now(),
  };

  return mediaMetadata;
}

/**
 * Uploads a base64 data URL to Firebase Storage and returns its persistent MediaMetadata.
 */
export async function uploadBase64Media(
  base64Data: string,
  options: UploadMediaOptions = {}
): Promise<MediaMetadata> {
  let blob: Blob;
  if (base64Data && base64Data.startsWith("blob:")) {
    const res = await fetch(base64Data);
    blob = await res.blob();
  } else {
    blob = dataUrlToBlob(base64Data);
  }
  return uploadMediaFile(blob, {
    ...options,
    type: options.type || getMediaTypeFromMime(blob.type)
  });
}

/**
 * Resolves a media URL or ID:
 * Checks IndexedDB blob cache first for instant offline/zero-latency display.
 * If not in local cache, returns the persistent downloadURL and caches the blob in the background.
 */
export async function resolveMediaUrl(
  urlOrMediaId: string,
  options?: { thumbnail?: boolean }
): Promise<string> {
  if (!urlOrMediaId) return "";

  // If already an in-memory blob or base64 URL, return directly
  if (urlOrMediaId.startsWith("blob:") || urlOrMediaId.startsWith("data:")) {
    return urlOrMediaId;
  }

  // Local image or media reference from IndexedDB (`idb-media:sha256:<hex>` or legacy `idb-img:`)
  if (isIdbMediaRef(urlOrMediaId)) {
    try {
      const cached = await getCachedMediaBlob(urlOrMediaId, options);
      if (cached && cached.objectUrl) return cached.objectUrl;
    } catch {}
    if (urlOrMediaId.startsWith("idb-img:")) {
      const rawId = urlOrMediaId.replace("idb-img:", "");
      try {
        const { getCachedImage } = await import("./indexedDBCache");
        const found = await getCachedImage(rawId);
        if (found) return found;
      } catch {}
    }
    return "";
  }

  try {
    // 1. Check local IndexedDB media cache first (zero egress, works offline)
    const cached = await getCachedMediaBlob(urlOrMediaId, options);
    if (cached && cached.objectUrl) {
      return cached.objectUrl;
    }
  } catch (e) {
    console.warn("[MediaStorage] Cache lookup error:", e);
  }

  // 2. If it's a remote HTTP/Supabase URL, return it and cache a single deduped Blob in background
  if (urlOrMediaId.startsWith("http://") || urlOrMediaId.startsWith("https://")) {
    fetch(urlOrMediaId)
      .then((res) => (res.ok ? res.blob() : null))
      .then(async (blob) => {
        if (!blob) return;
        let toStore = blob;
        if (blob.type.startsWith("image/") && !blob.type.includes("svg")) {
          try {
            const opt = await downscaleImageToBlob(blob, {
              maxEdge: DEFAULT_IMAGE_MAX_EDGE,
              quality: DEFAULT_IMAGE_QUALITY,
              targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
            });
            toStore = opt.blob;
          } catch {}
        }
        const alias = urlOrMediaId.split("/").pop()?.split("?")[0];
        await cacheMediaBlobDeduped(toStore, {
          mimeType: toStore.type || blob.type,
          downloadURL: urlOrMediaId,
          alias,
        });
      })
      .catch(() => {});

    return urlOrMediaId;
  }

  // Relative server vault URLs (`/api/media/...` or `/api/files/...`)
  if (urlOrMediaId.startsWith("/api/media/") || urlOrMediaId.startsWith("/api/files/")) {
    return resolveApiUrl(urlOrMediaId);
  }

  return urlOrMediaId;
}

/**
 * Retrieves base64 and mimeType for Gemini prompt from URL or mediaId.
 * Checks IndexedDB media cache first; fetches remote URL if not cached.
 */
export async function getMediaBase64ForGemini(
  urlOrMediaId: string,
  hintMeta?: { fileName?: string; mimeType?: string; attachmentId?: string; storagePath?: string }
): Promise<{ mimeType: string; data: string } | null> {
  if (!urlOrMediaId) return null;

  const encodeValidatedBlob = async (
    rawBlob: Blob,
    hintMime?: string,
    hintName?: string
  ): Promise<{ mimeType: string; data: string } | null> => {
    if (!rawBlob || rawBlob.size <= 0) return null;
    const { mimeType: accurateMime, dangerousSignature } = await resolveAccurateMime(rawBlob, hintName, hintMime);
    if (dangerousSignature) {
      throw new Error(`Blocked unsafe binary (${dangerousSignature}) in attachment "${hintName || "file"}".`);
    }
    let blob = rawBlob;
    let mimeType = normalizeMimeType(accurateMime);

    // Convert non-native image formats (HEIC/HEIF/BMP/TIFF/ICO/AVIF) for AI vision models
    if (mimeType.startsWith("image/") && !mimeType.includes("svg")) {
      try {
        const conv = await convertImageBlobForAi(blob, mimeType, hintName);
        if (conv.converted && conv.blob.size > 0) {
          blob = conv.blob;
          mimeType = normalizeMimeType(conv.mimeType);
        }
      } catch {}
    }

    // Auto-optimize oversized raster images before encoding for AI vision
    if (mimeType.startsWith("image/") && !mimeType.includes("svg") && blob.size > 1500000) {
      try {
        const opt = await compressAndOptimizeImage(blob, { maxWidth: 1600, maxHeight: 1600, quality: 0.85 });
        if (opt.blob && opt.blob.size > 0) {
          blob = opt.blob;
          mimeType = normalizeMimeType(opt.blob.type || mimeType);
        }
      } catch {}
    }

    const dataUrl = await blobToDataUrl(blob);
    const commaIdx = dataUrl.indexOf(",");
    const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1).trim() : "";
    if (!isValidNonEmptyBase64(base64)) {
      return null;
    }
    return { mimeType, data: base64 };
  };

  // 0. Data URL direct branch (strictly validated non-empty)
  if (urlOrMediaId.startsWith("data:")) {
    const commaIdx = urlOrMediaId.indexOf(",");
    if (commaIdx === -1) return null;
    const header = urlOrMediaId.slice(0, commaIdx);
    const rawData = urlOrMediaId.slice(commaIdx + 1).trim();
    if (!isValidNonEmptyBase64(rawData)) return null;
    const mimeMatch = header.match(/data:([^;]+)/i);
    const mimeType = normalizeMimeType(mimeMatch ? mimeMatch[1] : hintMeta?.mimeType || "application/octet-stream");
    if (/^image\/(heic|heif|bmp|tiff|x-icon|avif)$/i.test(mimeType)) {
      try {
        const converted = await encodeValidatedBlob(dataUrlToBlob(urlOrMediaId), mimeType, hintMeta?.fileName);
        if (converted) return converted;
      } catch {}
    }
    return { mimeType, data: rawData };
  }

  // 1. Ephemeral original File/Blob registry (survives blob: revocations & signed-out/local sends)
  const ephemeral = getOriginalBlob(urlOrMediaId) || (hintMeta?.attachmentId ? getOriginalBlob(hintMeta.attachmentId) : null);
  if (ephemeral?.blob && ephemeral.blob.size > 0) {
    try {
      const encoded = await encodeValidatedBlob(ephemeral.blob, hintMeta?.mimeType || ephemeral.mimeType, hintMeta?.fileName || ephemeral.fileName);
      if (encoded) return encoded;
    } catch (e: any) {
      logAttachmentEvent(
        {
          attachmentId: hintMeta?.attachmentId || "ephemeral",
          fileName: hintMeta?.fileName || ephemeral.fileName,
          mimeType: ephemeral.mimeType,
          originalSize: ephemeral.size,
          extractionStage: "ephemeral_blob_decode",
          failureReason: e?.message || String(e),
        },
        "warn"
      );
      if (String(e?.message || "").includes("Blocked unsafe binary")) throw e;
    }
  }

  const lookupId = urlOrMediaId.startsWith("idb-media:")
    ? urlOrMediaId.replace("idb-media:", "")
    : urlOrMediaId.startsWith("idb-img:")
    ? urlOrMediaId.replace("idb-img:", "")
    : urlOrMediaId;

  if (urlOrMediaId.startsWith("idb-img:")) {
    try {
      const { getCachedImage } = await import("./indexedDBCache");
      const found = await getCachedImage(lookupId);
      if (found && found.startsWith("data:")) {
        const resolved = await getMediaBase64ForGemini(found, hintMeta);
        if (resolved) return resolved;
      }
    } catch {}
  }

  // 2. IndexedDB deduplicated blob cache
  try {
    const cached = await getCachedMediaBlob(lookupId);
    if (cached?.blob && cached.blob.size > 0) {
      const encoded = await encodeValidatedBlob(cached.blob, hintMeta?.mimeType || cached.mimeType || cached.blob.type, hintMeta?.fileName);
      if (encoded) return encoded;
    }
  } catch (e: any) {
    logAttachmentEvent(
      {
        attachmentId: hintMeta?.attachmentId || lookupId,
        fileName: hintMeta?.fileName,
        extractionStage: "indexeddb_lookup",
        failureReason: e?.message || String(e),
      },
      "warn"
    );
    if (String(e?.message || "").includes("Blocked unsafe binary")) throw e;
  }

  // 3. Direct fetch (blob:, Supabase/HTTP URLs, internal vault endpoints, or bare Supabase storagePath)
  const isRemoteHttp = urlOrMediaId.startsWith("http://") || urlOrMediaId.startsWith("https://");
  const isBareSupabasePath =
    !isRemoteHttp &&
    !urlOrMediaId.startsWith("/") &&
    !urlOrMediaId.startsWith("blob:") &&
    !urlOrMediaId.startsWith("idb-") &&
    !urlOrMediaId.startsWith("local-att:") &&
    !urlOrMediaId.startsWith("data:") &&
    !urlOrMediaId.startsWith("users/") &&
    urlOrMediaId.includes("/");
  const candidateStoragePath =
    hintMeta?.storagePath &&
    !hintMeta.storagePath.startsWith("users/") &&
    !hintMeta.storagePath.startsWith("memory-only") &&
    !hintMeta.storagePath.startsWith("inline-data")
      ? hintMeta.storagePath
      : isBareSupabasePath
      ? urlOrMediaId
      : "";

  const tryFetch = async (targetUrl: string) => {
    const fetchUrl = targetUrl.startsWith("/") ? resolveApiUrl(targetUrl) : targetUrl;
    const isInternalApi =
      targetUrl.startsWith("/api/media/") ||
      targetUrl.startsWith("/api/files/") ||
      fetchUrl.includes("/api/media/") ||
      fetchUrl.includes("/api/files/");

    const headers: Record<string, string> = {};
    if (isInternalApi) {
      try {
        const token = await getSignedInIdToken();
        if (token) headers["Authorization"] = `Bearer ${token}`;
      } catch {}
    }

    const res = await fetch(fetchUrl, Object.keys(headers).length > 0 ? { headers } : undefined);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size <= 0) return null;

    const headerMime = res.headers.get("content-type")?.split(";")[0]?.trim() || "";
    const encoded = await encodeValidatedBlob(blob, hintMeta?.mimeType || blob.type || headerMime, hintMeta?.fileName);
    if (!encoded) return null;

    // Cache in IndexedDB (deduped by SHA-256) for subsequent visits if not already blob
    if (!targetUrl.startsWith("blob:")) {
      const alias = targetUrl.split("/").pop()?.split("?")[0];
      cacheMediaBlobDeduped(blob, { mimeType: encoded.mimeType, downloadURL: urlOrMediaId, alias }).catch(() => {});
    }
    return encoded;
  };

  if (urlOrMediaId.startsWith("blob:") || isRemoteHttp || urlOrMediaId.startsWith("/")) {
    try {
      const direct = await tryFetch(urlOrMediaId);
      if (direct && direct.data) return direct;
    } catch (fetchErr: any) {
      logAttachmentEvent(
        {
          attachmentId: hintMeta?.attachmentId || "fetch",
          fileName: hintMeta?.fileName,
          extractionStage: "direct_fetch",
          failureReason: fetchErr?.message || String(fetchErr),
        },
        "warn"
      );
      if (String(fetchErr?.message || "").includes("Blocked unsafe binary")) throw fetchErr;
    }
  }

  // Auto-resign expired Supabase signed URLs or resolve bare Supabase storagePath
  if (candidateStoragePath && isUserSignedInForStorage()) {
    try {
      const token = await getSignedInIdToken();
      if (token) {
        const signRes = await fetch(resolveApiUrl("/api/supabase/bridge/media/sign"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ storagePath: candidateStoragePath, expiresInSeconds: 3600 }),
        });
        if (signRes.ok) {
          const signJson = await signRes.json();
          if (signJson?.signedUrl) {
            const resigned = await tryFetch(signJson.signedUrl);
            if (resigned && resigned.data) return resigned;
          }
        }
      }
    } catch (signErr: any) {
      logAttachmentEvent(
        {
          attachmentId: hintMeta?.attachmentId || "resign",
          fileName: hintMeta?.fileName,
          extractionStage: "supabase_resign",
          failureReason: signErr?.message || String(signErr),
        },
        "warn"
      );
    }
  }

  if (isRemoteHttp && typeof window !== "undefined") {
    try {
      const proxied = await tryFetch(resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(urlOrMediaId)}`));
      if (proxied && proxied.data) return proxied;
    } catch (proxyErr: any) {
      logAttachmentEvent(
        {
          attachmentId: hintMeta?.attachmentId || "proxy_fetch",
          fileName: hintMeta?.fileName,
          extractionStage: "proxy_fetch",
          failureReason: proxyErr?.message || String(proxyErr),
        },
        "warn"
      );
    }
  }

  return null;
}

/**
 * Authoritative central attachment resolver wired to Adi AI storage backends
 * (ephemeral registry, IndexedDB cache, Supabase signed URL auto-resign, and backend vault).
 * Every AI provider path (Gemini, Puter, AMAI normal & resume, Title generation) routes here.
 */
export async function resolveVerifiedAttachment(
  input: string | File | Blob,
  hintMeta?: { fileName?: string; mimeType?: string; attachmentId?: string; storagePath?: string },
  options?: { provider?: AttachmentAiProvider; maxBytes?: number; enforceProviderMime?: boolean }
): Promise<ResolveAttachmentForAIResult> {
  return resolveAttachmentForAI(input, hintMeta, {
    provider: options?.provider ?? "generic",
    maxBytes: options?.maxBytes,
    enforceProviderMime: options?.enforceProviderMime,
    fetchBase64: (ref, meta) => getMediaBase64ForGemini(ref, meta),
  });
}

/**
 * Backward compatibility migration:
 * Scans an existing session for legacy inline base64 images, videos, audios, and attachments.
 * Uploads any inline data URLs to Firebase Storage, replaces them with permanent download URLs,
 * and attaches structured mediaItems metadata.
 */
export async function migrateSessionMedia(
  session: ChatSession,
  userId?: string
): Promise<{ updated: boolean; session: ChatSession }> {
  if (!isUserSignedInForStorage() || !auth.currentUser?.uid) {
    return { updated: false, session };
  }
  let wasUpdated = false;
  const uid = auth.currentUser.uid;
  if (userId && userId !== uid) {
    return { updated: false, session };
  }

  const updatedMessages: Message[] = [];

  for (const msg of session.messages) {
    let msgUpdated = false;
    let newGenImages = msg.generatedImages ? [...msg.generatedImages] : undefined;
    let newGenVideos = msg.generatedVideos ? [...msg.generatedVideos] : undefined;
    let newGenAudios = msg.generatedAudios ? [...msg.generatedAudios] : undefined;
    let newAttachments = msg.attachments ? [...msg.attachments] : undefined;
    let newOriginal = msg.originalImageForEdit;
    const mediaItems: MediaMetadata[] = msg.mediaItems ? [...msg.mediaItems] : [];
    const seenMediaHashes = new Set<string>(
      mediaItems
        .map((m) => (m.mediaId ? m.mediaId : ""))
        .filter(Boolean)
    );
    const { resolveMediaIdentity } = await import("./mediaIdentity");
    for (const m of mediaItems) {
      if (m.downloadURL) {
        const id = await resolveMediaIdentity(m.downloadURL).catch(() => "");
        if (id) seenMediaHashes.add(id);
      }
    }
    const pushUniqueMediaItem = async (uploaded: MediaMetadata) => {
      const idKey = uploaded.mediaId || (uploaded.downloadURL ? await resolveMediaIdentity(uploaded.downloadURL).catch(() => "") : "");
      if (idKey && seenMediaHashes.has(idKey)) return;
      if (idKey) seenMediaHashes.add(idKey);
      mediaItems.push(uploaded);
    };

    // Migrate generatedImages
    if (newGenImages && newGenImages.length > 0) {
      for (let i = 0; i < newGenImages.length; i++) {
        const item = newGenImages[i];
        if (item && item.startsWith("data:")) {
          try {
            const uploaded = await uploadBase64Media(item, {
              userId: uid,
              conversationId: session.id,
              type: "image",
              model: msg.actualModelUsed || "astra-image",
            });
            newGenImages[i] = uploaded.downloadURL;
            await pushUniqueMediaItem(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy image migration error:", e);
          }
        }
      }
    }

    // Migrate originalImageForEdit
    if (newOriginal && newOriginal.startsWith("data:")) {
      try {
        const uploaded = await uploadBase64Media(newOriginal, {
          userId: uid,
          conversationId: session.id,
          type: "image",
        });
        newOriginal = uploaded.downloadURL;
        await pushUniqueMediaItem(uploaded);
        msgUpdated = true;
        wasUpdated = true;
      } catch (e) {
        console.warn("[MediaStorage] Legacy original image migration error:", e);
      }
    }

    // Migrate generatedVideos
    if (newGenVideos && newGenVideos.length > 0) {
      for (let i = 0; i < newGenVideos.length; i++) {
        const item = newGenVideos[i];
        if (item && item.startsWith("data:")) {
          try {
            const uploaded = await uploadBase64Media(item, {
              userId: uid,
              conversationId: session.id,
              type: "video",
              model: msg.actualModelUsed || "astra-video",
            });
            newGenVideos[i] = uploaded.downloadURL;
            await pushUniqueMediaItem(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy video migration error:", e);
          }
        }
      }
    }

    // Migrate generatedAudios
    if (newGenAudios && newGenAudios.length > 0) {
      for (let i = 0; i < newGenAudios.length; i++) {
        const item = newGenAudios[i];
        if (item && item.startsWith("data:")) {
          try {
            const uploaded = await uploadBase64Media(item, {
              userId: uid,
              conversationId: session.id,
              type: "audio",
              model: msg.actualModelUsed || "astra-audio",
            });
            newGenAudios[i] = uploaded.downloadURL;
            await pushUniqueMediaItem(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy audio migration error:", e);
          }
        }
      }
    }

    // Migrate attachments
    if (newAttachments && newAttachments.length > 0) {
      for (let i = 0; i < newAttachments.length; i++) {
        const att = newAttachments[i];
        if (att && att.startsWith("data:") && (att.startsWith("data:image/") || att.startsWith("data:video/") || att.startsWith("data:audio/"))) {
          try {
            const uploaded = await uploadBase64Media(att, {
              userId: uid,
              conversationId: session.id,
              type: getMediaTypeFromMime(att.slice(5, 25))
            });
            newAttachments[i] = uploaded.downloadURL;
            await pushUniqueMediaItem(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy attachment migration error:", e);
          }
        }
      }
    }

    if (msgUpdated) {
      updatedMessages.push({
        ...msg,
        generatedImages: newGenImages,
        originalImageForEdit: newOriginal,
        generatedVideos: newGenVideos,
        generatedAudios: newGenAudios,
        attachments: newAttachments,
        mediaItems: mediaItems.length > 0 ? mediaItems : undefined,
      });
    } else {
      updatedMessages.push(msg);
    }
  }

  return {
    updated: wasUpdated,
    session: wasUpdated ? { ...session, messages: updatedMessages } : session
  };
}
