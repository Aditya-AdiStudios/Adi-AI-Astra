import { ref as storageRef, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { storage, auth, ensureFirebaseAuth } from "./firebase";
import { cacheMediaBlob, cacheMediaBlobDeduped, getCachedMediaBlob } from "./indexedDBCache";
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

export interface UploadMediaOptions {
  userId?: string;
  conversationId?: string;
  type?: "image" | "video" | "audio" | "file";
  fileName?: string;
  width?: number;
  height?: number;
  model?: string;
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
  const rawMimeType = fileOrBlob.type || validation.normalizedMime || "application/octet-stream";
  const type = options.type || getMediaTypeFromMime(rawMimeType);

  // Downscale images in browser: longest edge 1600px, WebP quality 0.82 (fallback JPEG), target <= 500 KB
  let activeBlob: Blob = fileOrBlob;
  let finalWidth = options.width;
  let finalHeight = options.height;

  if (type === "image" && !rawMimeType.includes("svg")) {
    try {
      if (await isHeicFile(activeBlob)) {
        const conv = await convertHeicToBrowserBlob(activeBlob, { toType: "image/jpeg", quality: 0.92 });
        activeBlob = conv.blob;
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
      console.warn("[MediaStorage] Image auto-optimization notice, using original blob:", optErr);
    }
  }

  const mimeType = activeBlob.type || rawMimeType;
  const ext = getExtensionFromMime(mimeType, options.fileName);

  // STRICT PRIVACY RULE: Never store user media/files on disk, IndexedDB, Supabase, or server when signed out.
  if (!isSignedIn || !uid) {
    const ephemeralUrl = URL.createObjectURL(activeBlob);
    if (options.onProgress) options.onProgress(100);
    return {
      mediaId: `mem_${crypto.randomUUID()}`,
      type,
      mimeType,
      storagePath: "memory-only",
      downloadURL: ephemeralUrl,
      fileName: options.fileName || `ephemeral.${ext}`,
      size: activeBlob.size,
      width: finalWidth,
      height: finalHeight,
      createdAt: Date.now(),
    };
  }

  // Report upload initiation
  if (options.onProgress) options.onProgress(25);

  // 1. Compute SHA-256 content hash & store ONCE as a Blob (+ 256px thumbnail) in IndexedDB `media_cache`
  let mediaId: string = crypto.randomUUID();
  let localRef = "";
  let thumbBlob: Blob | null = null;
  if (type === "image" && !mimeType.includes("svg")) {
    thumbBlob = await createThumbnailBlob(activeBlob);
  }

  try {
    const stored = await cacheMediaBlobDeduped(activeBlob, {
      mimeType,
      width: finalWidth,
      height: finalHeight,
      thumbnailBlob: thumbBlob,
    });
    mediaId = stored.mediaId; // canonical `sha256:<hex>`
    localRef = stored.ref; // lightweight `idb-media:sha256:<hex>`
    if (options.onProgress) options.onProgress(55);
  } catch (cacheErr) {
    console.warn("[MediaStorage] Local IndexedDB blob cache warning:", cacheErr);
    localRef = URL.createObjectURL(activeBlob);
    if (options.onProgress) options.onProgress(55);
  }

  const shortHash = mediaId.replace("sha256:", "").slice(0, 16);
  const fileName = options.fileName || `${shortHash}.${ext}`;
  const conversationPrefix = options.conversationId ? `${options.conversationId}/` : "";
  let storagePath = `users/${uid}/media/${conversationPrefix}${shortHash}.${ext}`;
  let downloadURL = localRef;

  // 2. Upload to remote durable storage (Supabase if configured, AND/OR persistent server media vault)
  try {
    let remoteUploaded = false;
    const { isSupabaseConfigured, uploadMediaToSupabaseStorage } = await import("./supabase");
    if (isSupabaseConfigured()) {
      const supaResult = await uploadMediaToSupabaseStorage(
        activeBlob,
        fileName,
        mimeType,
        uid,
        {
          mediaId,
          type,
          conversationId: options.conversationId,
          width: finalWidth,
          height: finalHeight,
        }
      );
      if (supaResult?.publicUrl) {
        downloadURL = supaResult.publicUrl;
        storagePath = supaResult.storagePath || storagePath;
        remoteUploaded = true;
        cacheMediaBlobDeduped(activeBlob, {
          mimeType,
          downloadURL: supaResult.publicUrl,
          skipEviction: true,
        }).catch(() => {});
      }
    }

    // Persist images, videos, audio, and files (up to 55 MB) to the server media vault so Gallery survives reloads even without Supabase
    if (!remoteUploaded && activeBlob.size <= 55 * 1024 * 1024) {
      try {
        const serverRes = await uploadViaBackendProxy(activeBlob, fileName, uid, type, options.model);
        if (serverRes?.downloadURL) {
          downloadURL = serverRes.downloadURL;
          storagePath = serverRes.storagePath || storagePath;
          cacheMediaBlobDeduped(activeBlob, {
            mimeType,
            downloadURL: serverRes.downloadURL,
            skipEviction: true,
          }).catch(() => {});
        }
      } catch (proxyErr) {
        console.warn("[MediaStorage] Persistent vault upload fallback to local cache:", proxyErr);
      }
    }
  } catch (supaErr) {
    console.warn("[MediaStorage] Storage upload notice:", supaErr);
  }

  if (options.onProgress) options.onProgress(100);

  const mediaMetadata: MediaMetadata = {
    mediaId,
    type,
    mimeType,
    storagePath,
    downloadURL,
    fileName,
    size: activeBlob.size,
    width: finalWidth,
    height: finalHeight,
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
  urlOrMediaId: string
): Promise<{ mimeType: string; data: string } | null> {
  if (!urlOrMediaId) return null;
  if (urlOrMediaId.startsWith("data:")) {
    const commaIdx = urlOrMediaId.indexOf(",");
    if (commaIdx === -1) return null;
    const header = urlOrMediaId.slice(0, commaIdx);
    const data = urlOrMediaId.slice(commaIdx + 1);
    const mimeMatch = header.match(/data:([^;]+)/i);
    let mimeType = (mimeMatch ? mimeMatch[1] : "application/octet-stream").trim();
    if (mimeType === "image/jpg") mimeType = "image/jpeg";
    return { mimeType, data };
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
        return getMediaBase64ForGemini(found);
      }
    } catch {}
  }

  try {
    const cached = await getCachedMediaBlob(lookupId);
    if (cached?.blob) {
      const dataUrl = await blobToDataUrl(cached.blob);
      const commaIdx = dataUrl.indexOf(",");
      let mimeType = cached.mimeType || cached.blob.type || "application/octet-stream";
      if (mimeType === "image/jpg") mimeType = "image/jpeg";
      return { mimeType, data: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : "" };
    }
  } catch (e) {
    console.warn("[MediaStorage] Cache lookup for Gemini base64 failed:", e);
  }

  const isRemoteHttp = urlOrMediaId.startsWith("http://") || urlOrMediaId.startsWith("https://");
  if (
    urlOrMediaId.startsWith("blob:") ||
    isRemoteHttp ||
    urlOrMediaId.startsWith("/")
  ) {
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
      let blob = await res.blob();
      let mimeType = blob.type || res.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream";
      if (mimeType === "image/jpg") mimeType = "image/jpeg";

      // Convert HEIC/HEIF blobs before sending to vision models
      if (mimeType.includes("heic") || mimeType.includes("heif")) {
        try {
          const { convertHeicToBrowserBlob } = await import("../utils/fileValidation");
          const conv = await convertHeicToBrowserBlob(blob, { toType: "image/jpeg", quality: 0.9 });
          if (conv.converted) {
            blob = conv.blob;
            mimeType = conv.mimeType || "image/jpeg";
          }
        } catch {}
      }

      // Auto-optimize oversized images before encoding for AI vision
      if (mimeType.startsWith("image/") && !mimeType.includes("svg") && blob.size > 1500000) {
        try {
          const opt = await compressAndOptimizeImage(blob, { maxWidth: 1600, maxHeight: 1600, quality: 0.85 });
          blob = opt.blob;
          mimeType = opt.blob.type || mimeType;
        } catch {}
      }

      const dataUrl = await blobToDataUrl(blob);
      const commaIdx = dataUrl.indexOf(",");

      // Cache in IndexedDB (deduped by SHA-256) for subsequent visits if not already blob
      if (!urlOrMediaId.startsWith("blob:")) {
        const alias = urlOrMediaId.split("/").pop()?.split("?")[0];
        cacheMediaBlobDeduped(blob, { mimeType, downloadURL: urlOrMediaId, alias }).catch(() => {});
      }
      return { mimeType, data: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : "" };
    };

    try {
      const direct = await tryFetch(urlOrMediaId);
      if (direct && direct.data) return direct;
    } catch (fetchErr) {
      console.warn("[MediaStorage] Direct fetch failed for media base64:", fetchErr);
    }

    if (isRemoteHttp && typeof window !== "undefined") {
      try {
        const proxied = await tryFetch(resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(urlOrMediaId)}`));
        if (proxied && proxied.data) return proxied;
      } catch (proxyErr) {
        console.warn("[MediaStorage] Proxy fetch failed for media base64:", proxyErr);
      }
    }
  }

  return null;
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
