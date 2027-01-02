import { compressAndOptimizeImage, formatFileSize } from "../utils/fileValidation";
import {
  auditBrowserStorage,
  cacheMediaBlobDeduped,
  getIndexedDbMediaUsage,
  getLastBrowserStorageAudit,
  markMediaSyncStatus,
  runFullCacheCleanup,
  CacheCleanupResult,
  StorageAuditReport,
} from "./indexedDBCache";
import { uploadMediaToSupabaseStorage, isSupabaseConfigured } from "./supabase";
import { dataUrlToBlobFast, downscaleImageToBlob, DEFAULT_IMAGE_MAX_EDGE, DEFAULT_IMAGE_QUALITY, DEFAULT_TARGET_MAX_BYTES } from "./mediaHash";
import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../config/api";

export interface CloudMediaByType {
  image: { count: number; bytes: number };
  video: { count: number; bytes: number };
  audio: { count: number; bytes: number };
  threeD: { count: number; bytes: number };
  other: { count: number; bytes: number };
}

export interface CloudBucketReconciliation {
  missingMetadataCount: number | null;
  missingMetadataPaths: string[];
  orphanedObjectCount: number | null;
  orphanedObjectPaths: string[];
  deletedObjectCount: number | null;
  deletedObjectPaths: string[];
  sizeMismatchCount: number | null;
  sizeDeltaBytes: number | null;
}

export interface StorageStats {
  cloudApiOk: boolean;
  cloudError: string | null;
  cloudAccountingSource: string;
  bucketVerified: boolean;
  bucketListingComplete: boolean;
  bucketListingError: string | null;
  mediaRowsTruncated: boolean;
  cloudVerifiedAt: number | null;
  cloudMediaBytes: number;
  actualBucketBytes: number | null;
  actualBucketObjectCount: number | null;
  metadataBytes: number;
  metadataCount: number;
  displayedUsedBytes: number;
  cloudMediaQuotaBytes: number;
  cloudMediaPercent: number;
  rawPercent: number;
  isOverQuota: boolean;
  usingLocalFallback: boolean;
  cloudMediaCount: number;
  chatMediaBytes: number;
  chatMediaCount: number;
  threeDMediaBytes: number;
  threeDMediaCount: number;
  uploadedMediaBytes: number;
  uploadedMediaCount: number;
  generatedMediaBytes: number;
  generatedMediaCount: number;
  cloudByType: CloudMediaByType;
  duplicateRowsSkipped: number;
  reconciliation: CloudBucketReconciliation;
  databaseMessageCount: number;
  databaseSessionCount: number;
  estimatedDbBytes: number;
  estimatedDbBytesIsEstimate: boolean;
  localCacheBytes: number;
  localCacheCount: number;
  mediaStoreBytes: number;
  mediaBlobBytes: number;
  mediaThumbnailBytes: number;
  imagesStoreBytes: number;
  sessionsStoreBytes: number;
  totalIdbBytes: number;
  cacheStorageTotalBytes: number;
  localStorageBytes: number;
  browserEstimateUsageBytes: number;
  browserEstimateQuotaBytes: number;
  otherEstimatedBytes: number;
  effectiveBrowserTotalBytes: number;
  browserTotalIsEstimate: boolean;
  browserAudit: StorageAuditReport | null;
  savedBytesViaCompression: number;
  status: "healthy" | "warning" | "critical";
  isSupabaseConnected: boolean;
}

const EMPTY_RECONCILIATION: CloudBucketReconciliation = {
  missingMetadataCount: null,
  missingMetadataPaths: [],
  orphanedObjectCount: null,
  orphanedObjectPaths: [],
  deletedObjectCount: null,
  deletedObjectPaths: [],
  sizeMismatchCount: null,
  sizeDeltaBytes: null,
};

const EMPTY_BY_TYPE: CloudMediaByType = {
  image: { count: 0, bytes: 0 },
  video: { count: 0, bytes: 0 },
  audio: { count: 0, bytes: 0 },
  threeD: { count: 0, bytes: 0 },
  other: { count: 0, bytes: 0 },
};

const AUDIT_CACHE_TTL_MS = 30_000;

export async function runBrowserStorageAudit(force = false): Promise<StorageAuditReport | null> {
  return auditBrowserStorage(force ? "On-Demand Refresh" : "Gallery Open", {
    maxAgeMs: force ? 0 : AUDIT_CACHE_TTL_MS,
    logToConsole: false,
  });
}

// Real Supabase free-tier storage bucket limit (1 GB = 1,000 MB).
// Server's /api/supabase/bridge/storage-stats `globalBucketQuotaBytes` overrides this when returned.
export const GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES = 1000 * 1024 * 1024; // 1 GB
export const DEFAULT_USER_QUOTA_BYTES = GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES;

// Track session-level saved bytes from client-side WebP compression
let sessionSavedBytes = 0;

/**
 * 1. CLIENT-SIDE IMAGE COMPRESSION
 * Converts user uploads or generated base64 PNGs into high-efficiency WebP/JPEG images
 * (longest edge <= 1600px, quality 0.82, target <= 500 KB).
 */
export async function optimizeImageForStorage(
  input: File | Blob | string,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    preferredFormat?: "image/webp" | "image/jpeg" | "image/png";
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
  savingsBytes: number;
  savingsPercent: number;
}> {
  let blobInput: Blob;
  let originalSize = 0;

  if (typeof input === "string") {
    if (input.startsWith("data:")) {
      blobInput = dataUrlToBlobFast(input);
      originalSize = blobInput.size;
    } else {
      blobInput = new Blob([input], { type: "image/png" });
      originalSize = blobInput.size;
    }
  } else {
    blobInput = input;
    originalSize = input.size;
  }

  const maxEdge = Math.max(options.maxWidth || DEFAULT_IMAGE_MAX_EDGE, options.maxHeight || DEFAULT_IMAGE_MAX_EDGE);

  if (options.includeDataUrl === false) {
    const opt = await downscaleImageToBlob(blobInput, {
      maxEdge,
      quality: options.quality ?? DEFAULT_IMAGE_QUALITY,
      targetMaxBytes: options.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES,
      preferredFormat: options.preferredFormat === "image/jpeg" ? "image/jpeg" : "image/webp",
    });
    const savingsBytes = Math.max(0, originalSize - opt.compressedSize);
    const savingsPercent = originalSize > 0 ? Math.round((savingsBytes / originalSize) * 100) : 0;
    sessionSavedBytes += savingsBytes;
    return {
      blob: opt.blob,
      dataUrl: "",
      width: opt.width,
      height: opt.height,
      originalSize,
      compressedSize: opt.compressedSize,
      savingsBytes,
      savingsPercent,
    };
  }

  const opt = await compressAndOptimizeImage(blobInput, {
    maxWidth: options.maxWidth || DEFAULT_IMAGE_MAX_EDGE,
    maxHeight: options.maxHeight || DEFAULT_IMAGE_MAX_EDGE,
    quality: options.quality ?? DEFAULT_IMAGE_QUALITY,
    preferredFormat: options.preferredFormat || "image/webp",
    targetMaxBytes: options.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES,
    includeDataUrl: options.includeDataUrl ?? true,
  });

  const savingsBytes = Math.max(0, originalSize - opt.compressedSize);
  const savingsPercent = originalSize > 0 ? Math.round((savingsBytes / originalSize) * 100) : 0;
  sessionSavedBytes += savingsBytes;

  return {
    blob: opt.blob,
    dataUrl: opt.dataUrl,
    width: opt.width,
    height: opt.height,
    originalSize,
    compressedSize: opt.compressedSize,
    savingsBytes,
    savingsPercent,
  };
}

/**
 * 2. DATABASE VS STORAGE BUCKET ROUTING
 */
export function isDatabaseEligible(fileName: string, mimeType?: string): boolean {
  const ext = fileName && fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() || "" : "";
  const codeAndDocExts = [
    "ts", "tsx", "js", "jsx", "py", "html", "css", "scss", "json", "csv", "sql",
    "md", "txt", "xml", "yaml", "yml", "sh", "java", "c", "cpp", "rs", "go", "php", "env"
  ];
  if (codeAndDocExts.includes(ext)) return true;
  if (mimeType && (mimeType.startsWith("text/") || mimeType.includes("json") || mimeType.includes("javascript"))) {
    return true;
  }
  return false;
}

/**
 * 3. LOCAL CACHE ESTIMATION & FULL CLEANUP
 * Measures IndexedDB media bytes directly when available, falling back to navigator.storage.estimate().
 */
export async function getLocalCacheSize(): Promise<number> {
  try {
    const usage = await getIndexedDbMediaUsage();
    return usage.bytes;
  } catch {}
  return 0;
}

/**
 * Full "Clean Cache": removes duplicates, unreferenced media, expired entries,
 * legacy `images_cache` base64 copies, and redundant Cache Storage entries.
 * Never deletes any item referenced by a saved session.
 */
export async function cleanTemporaryMediaCache(maxAgeDays: number = 14): Promise<CacheCleanupResult> {
  try {
    return await runFullCacheCleanup(maxAgeDays);
  } catch (err) {
    console.warn("[StorageManager] Cache cleanup error:", err);
    return {
      deletedCount: 0,
      freedBytes: 0,
      duplicatesRemoved: 0,
      unreferencedRemoved: 0,
      expiredRemoved: 0,
      legacyImagesRemoved: 0,
      cacheStorageEntriesRemoved: 0,
      cacheStorageFreedBytes: 0,
      obsoleteCachesRemoved: 0,
      protectedSkippedCount: 0,
      migrationErrors: [err instanceof Error ? err.message : String(err)],
      beforeBytes: 0,
      afterBytes: 0,
      beforeBrowserBytes: 0,
      afterBrowserBytes: 0,
      totalBrowserFreedBytes: 0,
    };
  }
}

/**
 * 4. SINGLE-COPY GENERATED IMAGE PERSISTENCE
 * Downscales to WebP (<=1600px, quality 0.82, <=500 KB), stores ONCE as a content-hashed Blob
 * in IndexedDB `media_cache` (no duplicate `images_cache` base64 write!), and uploads to
 * Supabase Storage when configured. Returns either the remote http(s) URL or `idb-media:sha256:<hex>`.
 */
export async function persistGeneratedImageToSupabase(
  dataUrlOrBlob: string | Blob,
  messageId: string,
  imageIndex: number,
  userId: string,
  prompt?: string
): Promise<{
  downloadURL: string;
  storagePath?: string;
  savedBytes: number;
  mediaId?: string;
  syncStatus?: "synced" | "unsynced" | "failed" | "local_only";
  error?: string;
}> {
  let downloadURL = "";
  let storagePath = "";
  let savedBytes = 0;
  let mediaId = "";
  let syncStatus: "synced" | "unsynced" | "failed" | "local_only" = "local_only";
  let error: string | undefined;

  const { auth } = await import("./firebase");
  const realUser = auth?.currentUser;
  if (!realUser || realUser.isAnonymous || !userId || userId === "guest" || userId === "guest_user" || realUser.uid !== userId) {
    return { downloadURL, storagePath, savedBytes, mediaId, syncStatus };
  }

  try {
    const opt = await optimizeImageForStorage(dataUrlOrBlob, {
      preferredFormat: "image/webp",
      quality: DEFAULT_IMAGE_QUALITY,
      maxWidth: DEFAULT_IMAGE_MAX_EDGE,
      maxHeight: DEFAULT_IMAGE_MAX_EDGE,
      targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      includeDataUrl: false,
    });
    savedBytes = opt.savingsBytes;

    const alias = `${messageId}_${imageIndex}`;
    const stored = await cacheMediaBlobDeduped(opt.blob, {
      mimeType: opt.blob.type || "image/webp",
      mediaKind: "image",
      syncStatus: "unsynced",
      alias,
      prompt,
      width: opt.width,
      height: opt.height,
    });
    mediaId = stored.mediaId;
    downloadURL = stored.ref;
    syncStatus = "unsynced";
    if (stored.error) error = stored.error;

    if (isSupabaseConfigured() && userId) {
      const ext = opt.blob.type === "image/jpeg" ? "jpg" : "webp";
      const fileName = `generated_${stored.mediaId.replace("sha256:", "").slice(0, 16)}.${ext}`;
      try {
        const supaResult = await uploadMediaToSupabaseStorage(
          opt.blob,
          fileName,
          opt.blob.type || "image/webp",
          userId,
          {
            mediaId: stored.mediaId,
            messageId,
            imageIndex,
            prompt,
            source: "ai_generated",
            optimized: true,
            originalSize: opt.originalSize,
            compressedSize: opt.compressedSize,
          }
        );

        if (supaResult?.publicUrl) {
          downloadURL = supaResult.publicUrl;
          storagePath = supaResult.storagePath;
          syncStatus = "synced";
          markMediaSyncStatus(stored.mediaId, "synced", { downloadURL: supaResult.publicUrl }).catch(() => {});
        } else {
          syncStatus = "local_only";
          markMediaSyncStatus(stored.mediaId, "local_only").catch(() => {});
        }
      } catch (upErr: any) {
        syncStatus = "failed";
        error = upErr?.message || String(upErr);
        markMediaSyncStatus(stored.mediaId, "failed", { lastError: error }).catch(() => {});
      }
    } else {
      syncStatus = "local_only";
      markMediaSyncStatus(stored.mediaId, "local_only").catch(() => {});
    }
  } catch (err: any) {
    syncStatus = "failed";
    error = err?.message || String(err);
    console.warn("[StorageManager] Generated image persistence notice:", err);
  }

  return { downloadURL, storagePath, savedBytes, mediaId, syncStatus, error };
}

/**
 * Unified storage statistics aggregator for UI meters.
 * Always computes percentage from the exact same `displayedUsedBytes` and `quotaBytes`
 * values shown to the user (fixes the "151 MB / 15 MB · 0% used" mismatch bug).
 */
export async function fetchStorageStats(
  userId?: string,
  options?: { forceAudit?: boolean }
): Promise<StorageStats> {
  let cloudApiOk = false;
  let cloudError: string | null = null;
  let cloudAccountingSource = "unavailable";
  let bucketVerified = false;
  let bucketListingComplete = false;
  let bucketListingError: string | null = null;
  let mediaRowsTruncated = false;
  let cloudVerifiedAt: number | null = null;
  let cloudMediaBytes = 0;
  let actualBucketBytes: number | null = null;
  let actualBucketObjectCount: number | null = null;
  let metadataBytes = 0;
  let metadataCount = 0;
  let cloudMediaCount = 0;
  let chatMediaBytes = 0;
  let chatMediaCount = 0;
  let threeDMediaBytes = 0;
  let threeDMediaCount = 0;
  let uploadedMediaBytes = 0;
  let uploadedMediaCount = 0;
  let generatedMediaBytes = 0;
  let generatedMediaCount = 0;
  let cloudByType: CloudMediaByType = {
    image: { count: 0, bytes: 0 },
    video: { count: 0, bytes: 0 },
    audio: { count: 0, bytes: 0 },
    threeD: { count: 0, bytes: 0 },
    other: { count: 0, bytes: 0 },
  };
  let duplicateRowsSkipped = 0;
  let reconciliation: CloudBucketReconciliation = { ...EMPTY_RECONCILIATION };
  let databaseMessageCount = 0;
  let databaseSessionCount = 0;
  let estimatedDbBytes = 0;
  let quotaBytes = GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES;
  const isSupabase = isSupabaseConfigured();

  if (userId) {
    try {
      const { auth, ensureFirebaseAuth } = await import("./firebase");
      let currentUser = auth?.currentUser;
      if (!currentUser || currentUser.isAnonymous) {
        currentUser = await ensureFirebaseAuth().catch(() => null);
      }

      if (!currentUser || currentUser.isAnonymous || typeof currentUser.getIdToken !== "function") {
        cloudApiOk = false;
        cloudError = "Active Firebase Auth session required to view Supabase Cloud storage usage.";
      } else {
        const requestWithToken = async (forceRefresh: boolean) => {
          const token = await currentUser!.getIdToken(forceRefresh);
          if (!token) throw new Error("Unable to acquire Firebase ID token.");
          return apiFetch("/api/supabase/bridge/storage-stats", {
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
          });
        };

        let res = await requestWithToken(false);
        if (res.status === 401) {
          // Handle expired token cleanly by retrying once with forced refresh
          res = await requestWithToken(true);
        }

        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          cloudApiOk = true;
          cloudAccountingSource = String(data.cloudAccountingSource || "media_assets_metadata_only");
          bucketVerified = Boolean(data.bucketVerified);
          bucketListingComplete = Boolean(data.bucketListingComplete);
          bucketListingError = data.bucketListingError ? String(data.bucketListingError) : null;
          mediaRowsTruncated = Boolean(data.mediaRowsTruncated);
          cloudVerifiedAt = Number(data.verifiedAt) || Date.now();
          cloudMediaBytes = Math.max(0, Number(data.cloudMediaBytes) || 0);
          actualBucketBytes = typeof data.actualBucketBytes === "number" ? Math.max(0, data.actualBucketBytes) : null;
          actualBucketObjectCount = typeof data.actualBucketObjectCount === "number" ? Math.max(0, data.actualBucketObjectCount) : null;
          metadataBytes = Math.max(0, Number(data.metadataBytes ?? cloudMediaBytes) || 0);
          metadataCount = Math.max(0, Number(data.metadataCount ?? cloudMediaCount) || 0);
          cloudMediaCount = Math.max(0, Number(data.cloudMediaCount) || 0);
          chatMediaBytes = Math.max(0, Number(data.chatMediaBytes ?? cloudMediaBytes) || 0);
          chatMediaCount = Math.max(0, Number(data.chatMediaCount ?? cloudMediaCount) || 0);
          threeDMediaBytes = Math.max(0, Number(data.threeDMediaBytes) || 0);
          threeDMediaCount = Math.max(0, Number(data.threeDMediaCount) || 0);
          uploadedMediaBytes = Math.max(0, Number(data.uploadedMediaBytes) || 0);
          uploadedMediaCount = Math.max(0, Number(data.uploadedMediaCount) || 0);
          generatedMediaBytes = Math.max(0, Number(data.generatedMediaBytes) || 0);
          generatedMediaCount = Math.max(0, Number(data.generatedMediaCount) || 0);
          if (data.byType && typeof data.byType === "object") {
            cloudByType = {
              image: { count: Number(data.byType.image?.count) || 0, bytes: Number(data.byType.image?.bytes) || 0 },
              video: { count: Number(data.byType.video?.count) || 0, bytes: Number(data.byType.video?.bytes) || 0 },
              audio: { count: Number(data.byType.audio?.count) || 0, bytes: Number(data.byType.audio?.bytes) || 0 },
              threeD: { count: Number(data.byType.threeD?.count) || 0, bytes: Number(data.byType.threeD?.bytes) || 0 },
              other: { count: Number(data.byType.other?.count) || 0, bytes: Number(data.byType.other?.bytes) || 0 },
            };
          }
          duplicateRowsSkipped = Math.max(0, Number(data.duplicateRowsSkipped) || 0);
          if (data.reconciliation && typeof data.reconciliation === "object") {
            reconciliation = {
              missingMetadataCount: typeof data.reconciliation.missingMetadataCount === "number" ? data.reconciliation.missingMetadataCount : null,
              missingMetadataPaths: Array.isArray(data.reconciliation.missingMetadataPaths) ? data.reconciliation.missingMetadataPaths : [],
              orphanedObjectCount: typeof data.reconciliation.orphanedObjectCount === "number" ? data.reconciliation.orphanedObjectCount : null,
              orphanedObjectPaths: Array.isArray(data.reconciliation.orphanedObjectPaths) ? data.reconciliation.orphanedObjectPaths : [],
              deletedObjectCount: typeof data.reconciliation.deletedObjectCount === "number" ? data.reconciliation.deletedObjectCount : null,
              deletedObjectPaths: Array.isArray(data.reconciliation.deletedObjectPaths) ? data.reconciliation.deletedObjectPaths : [],
              sizeMismatchCount: typeof data.reconciliation.sizeMismatchCount === "number" ? data.reconciliation.sizeMismatchCount : null,
              sizeDeltaBytes: typeof data.reconciliation.sizeDeltaBytes === "number" ? data.reconciliation.sizeDeltaBytes : null,
            };
          }
          databaseMessageCount = Math.max(0, Number(data.databaseMessageCount) || 0);
          databaseSessionCount = Math.max(0, Number(data.databaseSessionCount) || 0);
          estimatedDbBytes = Math.max(0, Number(data.estimatedDbBytes) || 0);
          const serverQuota = Number(data.globalBucketQuotaBytes);
          if (Number.isFinite(serverQuota) && serverQuota > 0) {
            quotaBytes = serverQuota;
          }
        } else {
          cloudApiOk = false;
          cloudError = String(data?.error || `Cloud storage API returned HTTP ${res.status}`);
        }
      }
    } catch (err: any) {
      cloudApiOk = false;
      cloudError = err?.message || "Failed to reach cloud storage stats endpoint.";
    }
  } else {
    cloudError = "Sign in to view Supabase Cloud storage usage.";
  }

  let localCacheBytes = 0;
  let localCacheCount = 0;
  let mediaStoreBytes = 0;
  let mediaBlobBytes = 0;
  let mediaThumbnailBytes = 0;
  let imagesStoreBytes = 0;
  let sessionsStoreBytes = 0;
  let totalIdbBytes = 0;
  let cacheStorageTotalBytes = 0;
  let localStorageBytes = 0;
  let browserEstimateUsageBytes = 0;
  let browserEstimateQuotaBytes = 0;
  let otherEstimatedBytes = 0;
  let effectiveBrowserTotalBytes = 0;
  let browserTotalIsEstimate = false;
  let browserAudit: StorageAuditReport | null = getLastBrowserStorageAudit();

  try {
    const [usage, audit] = await Promise.all([
      getIndexedDbMediaUsage(),
      runBrowserStorageAudit(Boolean(options?.forceAudit)),
    ]);
    localCacheBytes = usage.bytes;
    localCacheCount = usage.count;
    mediaStoreBytes = usage.mediaStoreBytes;
    mediaBlobBytes = usage.mediaBlobBytes;
    mediaThumbnailBytes = usage.mediaThumbnailBytes;
    imagesStoreBytes = usage.imagesStoreBytes;
    sessionsStoreBytes = usage.sessionsStoreBytes;
    totalIdbBytes = usage.totalIdbBytes;
    if (audit) {
      browserAudit = audit;
      cacheStorageTotalBytes = audit.cacheStorageTotalBytes;
      localStorageBytes = audit.localStorageBytes;
      browserEstimateUsageBytes = audit.browserEstimateUsageBytes;
      browserEstimateQuotaBytes = audit.browserEstimateQuotaBytes;
      otherEstimatedBytes = audit.otherEstimatedBytes;
      effectiveBrowserTotalBytes = audit.effectiveBrowserTotalBytes;
      browserTotalIsEstimate = audit.totalIsEstimate;
    } else {
      effectiveBrowserTotalBytes = totalIdbBytes;
    }
  } catch {}

  const displayedUsedBytes = cloudApiOk ? cloudMediaBytes : 0;
  const usingLocalFallback = false;
  const rawPercent = quotaBytes > 0 ? (displayedUsedBytes / quotaBytes) * 100 : 0;
  const clampedPercent = Math.min(100, Math.max(0, rawPercent));
  const roundedPercent = clampedPercent > 0 && clampedPercent < 1 ? Number(clampedPercent.toFixed(1)) : Math.round(clampedPercent);
  const roundedRawPercent = rawPercent > 0 && rawPercent < 1 ? Number(rawPercent.toFixed(1)) : Math.round(rawPercent);
  const isOverQuota = rawPercent > 100;
  const status: "healthy" | "warning" | "critical" =
    isOverQuota || rawPercent >= 90 ? "critical" : rawPercent >= 70 ? "warning" : "healthy";

  return {
    cloudApiOk,
    cloudError,
    cloudAccountingSource,
    bucketVerified,
    bucketListingComplete,
    bucketListingError,
    mediaRowsTruncated,
    cloudVerifiedAt,
    cloudMediaBytes,
    actualBucketBytes,
    actualBucketObjectCount,
    metadataBytes,
    metadataCount,
    displayedUsedBytes,
    cloudMediaQuotaBytes: quotaBytes,
    cloudMediaPercent: roundedPercent,
    rawPercent: roundedRawPercent,
    isOverQuota,
    usingLocalFallback,
    cloudMediaCount,
    chatMediaBytes,
    chatMediaCount,
    threeDMediaBytes,
    threeDMediaCount,
    uploadedMediaBytes,
    uploadedMediaCount,
    generatedMediaBytes,
    generatedMediaCount,
    cloudByType,
    duplicateRowsSkipped,
    reconciliation,
    databaseMessageCount,
    databaseSessionCount,
    estimatedDbBytes,
    estimatedDbBytesIsEstimate: true,
    localCacheBytes,
    localCacheCount,
    mediaStoreBytes,
    mediaBlobBytes,
    mediaThumbnailBytes,
    imagesStoreBytes,
    sessionsStoreBytes,
    totalIdbBytes,
    cacheStorageTotalBytes,
    localStorageBytes,
    browserEstimateUsageBytes,
    browserEstimateQuotaBytes,
    otherEstimatedBytes,
    effectiveBrowserTotalBytes,
    browserTotalIsEstimate,
    browserAudit,
    savedBytesViaCompression: sessionSavedBytes,
    status,
    isSupabaseConnected: isSupabase,
  };
}

export function useStorageStats(userId?: string, enabled: boolean = true) {
  const [stats, setStats] = useState<StorageStats>({
    cloudApiOk: false,
    cloudError: null,
    cloudAccountingSource: "unavailable",
    bucketVerified: false,
    bucketListingComplete: false,
    bucketListingError: null,
    mediaRowsTruncated: false,
    cloudVerifiedAt: null,
    cloudMediaBytes: 0,
    actualBucketBytes: null,
    actualBucketObjectCount: null,
    metadataBytes: 0,
    metadataCount: 0,
    displayedUsedBytes: 0,
    cloudMediaQuotaBytes: GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES,
    cloudMediaPercent: 0,
    rawPercent: 0,
    isOverQuota: false,
    usingLocalFallback: false,
    cloudMediaCount: 0,
    chatMediaBytes: 0,
    chatMediaCount: 0,
    threeDMediaBytes: 0,
    threeDMediaCount: 0,
    uploadedMediaBytes: 0,
    uploadedMediaCount: 0,
    generatedMediaBytes: 0,
    generatedMediaCount: 0,
    cloudByType: EMPTY_BY_TYPE,
    duplicateRowsSkipped: 0,
    reconciliation: EMPTY_RECONCILIATION,
    databaseMessageCount: 0,
    databaseSessionCount: 0,
    estimatedDbBytes: 0,
    estimatedDbBytesIsEstimate: true,
    localCacheBytes: 0,
    localCacheCount: 0,
    mediaStoreBytes: 0,
    mediaBlobBytes: 0,
    mediaThumbnailBytes: 0,
    imagesStoreBytes: 0,
    sessionsStoreBytes: 0,
    totalIdbBytes: 0,
    cacheStorageTotalBytes: 0,
    localStorageBytes: 0,
    browserEstimateUsageBytes: 0,
    browserEstimateQuotaBytes: 0,
    otherEstimatedBytes: 0,
    effectiveBrowserTotalBytes: 0,
    browserTotalIsEstimate: false,
    browserAudit: null,
    savedBytesViaCompression: sessionSavedBytes,
    status: "healthy",
    isSupabaseConnected: false,
  });
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async (forceAudit = false) => {
    if (!enabled) return;
    setLoading(true);
    try {
      const s = await fetchStorageStats(userId, { forceAudit });
      setStats(s);
    } finally {
      setLoading(false);
    }
  }, [userId, enabled]);

  useEffect(() => {
    if (enabled) {
      void refresh(false);
    }
  }, [refresh, enabled]);

  return { stats, loading, refresh };
}
