/**
 * Pure DOM/IndexedDB-free storage audit types, cache limits, and eviction policies.
 * Shared across browser runtime (`indexedDBCache.ts`, `storageManager.ts`, `GalleryModal.tsx`)
 * and Node/tsx unit tests (`scripts/test-storage-audit.ts`).
 */

export type MediaKind = "image" | "video" | "audio" | "other";
export type MediaSyncStatus = "synced" | "unsynced" | "failed" | "local_only";

export interface MediaCacheTypeLimits {
  maxBytes: number;
  maxEntries: number;
}

export interface MediaCacheLimitsConfig {
  maxBytes: number;
  maxEntries: number;
  tempMaxAgeDays: number;
  perType: Record<"image" | "video" | "audio", MediaCacheTypeLimits>;
}

export const DEFAULT_MEDIA_CACHE_LIMITS: MediaCacheLimitsConfig = {
  maxBytes: 50 * 1024 * 1024, // 50 MB total local media cache
  maxEntries: 100, // 100 entries total
  tempMaxAgeDays: 14,
  perType: {
    image: { maxBytes: 25 * 1024 * 1024, maxEntries: 70 },
    video: { maxBytes: 15 * 1024 * 1024, maxEntries: 10 },
    audio: { maxBytes: 10 * 1024 * 1024, maxEntries: 20 },
  },
};

export const ACTIVE_RUNTIME_CACHE_NAMES = [
  "google-fonts-stylesheets",
  "google-fonts-webfonts",
  "puter-sdk-cache",
  "adi-static-assets",
] as const;

export function isActiveCacheStorageName(name: string): boolean {
  if (!name) return false;
  if (name.startsWith("workbox-precache")) return true;
  return (ACTIVE_RUNTIME_CACHE_NAMES as readonly string[]).includes(name);
}

export function isObsoleteCacheName(name: string): boolean {
  if (!name) return false;
  if (isActiveCacheStorageName(name)) return false;
  if (name === "adi-images-cache" || name === "adi-media-cache") return true;
  if (name.startsWith("adi-runtime-") || name.startsWith("workbox-runtime-")) return true;
  if (name.startsWith("adi-") && !name.startsWith("adi-static-assets")) return true;
  return false;
}

export function classifyMediaKind(mimeType?: string): MediaKind {
  const m = (mimeType || "").trim().toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "other";
}

export interface EvictableCacheRecord {
  mediaId: string;
  size: number;
  mediaKind: MediaKind;
  syncStatus?: MediaSyncStatus;
  downloadURL?: string;
  temporary?: boolean;
  expiresAt?: number;
  lastAccessedAt: number;
  cachedAt: number;
  isReferenced: boolean;
}

export interface EvictionSelection {
  toDelete: EvictableCacheRecord[];
  protectedSkipped: number;
  expiredRemoved: number;
  remainingBytes: number;
  remainingCount: number;
}

export function isRemoteHttpUrl(url: unknown): boolean {
  return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"));
}

/**
 * Determines whether a local cache record MUST NEVER be evicted automatically.
 * Protects:
 *  - Any record referenced by a saved session
 *  - Any unsynced, failed-upload, or local-only record
 *  - Any non-temporary record lacking a verified remote http(s):// backup URL
 */
export function isCacheRecordProtected(rec: EvictableCacheRecord): boolean {
  if (rec.isReferenced) return true;
  if (
    rec.syncStatus === "unsynced" ||
    rec.syncStatus === "failed" ||
    rec.syncStatus === "local_only"
  ) {
    return true;
  }
  if (!rec.temporary && !isRemoteHttpUrl(rec.downloadURL)) {
    return true;
  }
  return false;
}

/**
 * Three-pass LRU eviction selector:
 *  Pass 1: Expired temporary entries (never protected)
 *  Pass 2: Per-type caps (image / video / audio)
 *  Pass 3: Global total byte & entry cap
 * Never evicts protected entries (referenced, unsynced, failed, local_only, or unbacked permanent records).
 */
export function selectEvictionCandidates(
  records: EvictableCacheRecord[],
  limits: MediaCacheLimitsConfig = DEFAULT_MEDIA_CACHE_LIMITS,
  now: number = Date.now()
): EvictionSelection {
  const safeLimits = sanitizeLimitsConfig(limits);
  const toDeleteMap = new Map<string, EvictableCacheRecord>();
  const kept: EvictableCacheRecord[] = [];
  let protectedSkipped = 0;
  let expiredRemoved = 0;

  const sortOldestFirst = (list: EvictableCacheRecord[]) =>
    [...list].sort((a, b) => (a.lastAccessedAt || a.cachedAt || 0) - (b.lastAccessedAt || b.cachedAt || 0));

  // Pass 1: Expired temporary records
  for (const rec of records) {
    if (isCacheRecordProtected(rec)) {
      protectedSkipped++;
      kept.push(rec);
      continue;
    }
    const maxTempAgeMs = safeLimits.tempMaxAgeDays * 24 * 60 * 60 * 1000;
    const isExpiredByField = typeof rec.expiresAt === "number" && rec.expiresAt > 0 && rec.expiresAt <= now;
    const isExpiredByAge =
      Boolean(rec.temporary) && (rec.lastAccessedAt || rec.cachedAt || 0) < now - maxTempAgeMs;
    if (isExpiredByField || isExpiredByAge) {
      toDeleteMap.set(rec.mediaId, rec);
      expiredRemoved++;
    } else {
      kept.push(rec);
    }
  }

  // Pass 2: Per-type caps (image, video, audio)
  const stillKept: EvictableCacheRecord[] = [];
  const byType: Record<"image" | "video" | "audio", EvictableCacheRecord[]> = {
    image: [],
    video: [],
    audio: [],
  };
  for (const rec of kept) {
    if (rec.mediaKind === "image" || rec.mediaKind === "video" || rec.mediaKind === "audio") {
      byType[rec.mediaKind].push(rec);
    } else {
      stillKept.push(rec);
    }
  }

  for (const kind of ["image", "video", "audio"] as const) {
    const cap = safeLimits.perType[kind];
    const group = byType[kind];
    let groupBytes = group.reduce((s, r) => s + Math.max(0, r.size), 0);
    let groupCount = group.length;
    if (groupCount <= cap.maxEntries && groupBytes <= cap.maxBytes) {
      stillKept.push(...group);
      continue;
    }
    const evictable = sortOldestFirst(group.filter((r) => !isCacheRecordProtected(r)));
    const deletedInGroup = new Set<string>();
    for (const rec of evictable) {
      if (groupCount <= cap.maxEntries && groupBytes <= cap.maxBytes) break;
      deletedInGroup.add(rec.mediaId);
      toDeleteMap.set(rec.mediaId, rec);
      groupCount--;
      groupBytes -= Math.max(0, rec.size);
    }
    for (const rec of group) {
      if (!deletedInGroup.has(rec.mediaId)) stillKept.push(rec);
    }
  }

  // Pass 3: Global cap
  let totalBytes = stillKept.reduce((s, r) => s + Math.max(0, r.size), 0);
  let totalCount = stillKept.length;
  if (totalCount > safeLimits.maxEntries || totalBytes > safeLimits.maxBytes) {
    const evictable = sortOldestFirst(stillKept.filter((r) => !isCacheRecordProtected(r)));
    for (const rec of evictable) {
      if (totalCount <= safeLimits.maxEntries && totalBytes <= safeLimits.maxBytes) break;
      toDeleteMap.set(rec.mediaId, rec);
      totalCount--;
      totalBytes -= Math.max(0, rec.size);
    }
  }

  return {
    toDelete: Array.from(toDeleteMap.values()),
    protectedSkipped,
    expiredRemoved,
    remainingBytes: Math.max(0, totalBytes),
    remainingCount: Math.max(0, totalCount),
  };
}

export interface BrowserStorageBreakdownInput {
  indexedDbTotalBytes: number;
  cacheStorageTotalBytes: number;
  localStorageBytes?: number;
  browserEstimateUsageBytes: number;
  browserEstimateQuotaBytes: number;
}

export interface BrowserStorageBreakdown {
  measuredTotalBytes: number;
  otherEstimatedBytes: number;
  effectiveBrowserTotalBytes: number;
  totalIsEstimate: boolean;
  percentOfQuota: number;
}

/**
 * Reconciles directly measured IndexedDB + Cache Storage + localStorage bytes against
 * Chrome/browser `navigator.storage.estimate()`, surfacing unattributed browser overhead
 * (opaque responses, HTTP cache, IDB internals) instead of silently omitting it.
 */
export function computeBrowserStorageBreakdown(
  input: BrowserStorageBreakdownInput
): BrowserStorageBreakdown {
  const idb = Math.max(0, Number(input.indexedDbTotalBytes) || 0);
  const sw = Math.max(0, Number(input.cacheStorageTotalBytes) || 0);
  const ls = Math.max(0, Number(input.localStorageBytes) || 0);
  const est = Math.max(0, Number(input.browserEstimateUsageBytes) || 0);
  const quota = Math.max(0, Number(input.browserEstimateQuotaBytes) || 0);

  const measuredTotalBytes = idb + sw + ls;
  const hasEstimate = est > 0;
  const otherEstimatedBytes = hasEstimate ? Math.max(0, est - measuredTotalBytes) : 0;
  const effectiveBrowserTotalBytes = hasEstimate ? Math.max(est, measuredTotalBytes) : measuredTotalBytes;
  const rawPct = quota > 0 ? (effectiveBrowserTotalBytes / quota) * 100 : 0;
  const percentOfQuota =
    rawPct > 0 && rawPct < 1 ? Number(rawPct.toFixed(1)) : Math.min(100, Math.round(rawPct));

  return {
    measuredTotalBytes,
    otherEstimatedBytes,
    effectiveBrowserTotalBytes,
    totalIsEstimate: hasEstimate,
    percentOfQuota,
  };
}

export function sanitizeLimitsConfig(
  raw?: Partial<MediaCacheLimitsConfig> | null
): MediaCacheLimitsConfig {
  const clamp = (val: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  const d = DEFAULT_MEDIA_CACHE_LIMITS;
  const maxBytes = clamp(raw?.maxBytes, d.maxBytes, 5 * 1024 * 1024, 500 * 1024 * 1024);
  const maxEntries = clamp(raw?.maxEntries, d.maxEntries, 10, 1000);
  const tempMaxAgeDays = clamp(raw?.tempMaxAgeDays, d.tempMaxAgeDays, 1, 90);

  const sanitizeType = (
    key: "image" | "video" | "audio"
  ): MediaCacheTypeLimits => ({
    maxBytes: clamp(raw?.perType?.[key]?.maxBytes, d.perType[key].maxBytes, 1 * 1024 * 1024, maxBytes),
    maxEntries: clamp(raw?.perType?.[key]?.maxEntries, d.perType[key].maxEntries, 2, maxEntries),
  });

  return {
    maxBytes,
    maxEntries,
    tempMaxAgeDays,
    perType: {
      image: sanitizeType("image"),
      video: sanitizeType("video"),
      audio: sanitizeType("audio"),
    },
  };
}

// ============================================================================
// CLOUD BUCKET RECONCILIATION (Pure helpers shared by server & unit tests)
// ============================================================================

export interface BucketObjectEntry {
  path: string;
  size: number;
  updatedAt?: string | null;
}

export interface MediaAssetMetadataEntry {
  storage_path?: string | null;
  file_size?: number | null;
  media_type?: string | null;
  metadata?: Record<string, any> | null;
}

export interface BucketReconciliationResult {
  actualBucketBytes: number;
  actualBucketObjectCount: number;
  metadataBytes: number;
  metadataCount: number;
  duplicateRowsSkipped: number;
  missingMetadataCount: number;
  missingMetadataPaths: string[];
  orphanedObjectCount: number;
  orphanedObjectPaths: string[];
  deletedObjectCount: number;
  deletedObjectPaths: string[];
  sizeMismatchCount: number;
  sizeDeltaBytes: number;
}

const MAX_REPORTED_RECON_PATHS = 25;

/**
 * Reconciles physical Supabase Storage objects against `media_assets` metadata rows.
 * Detects:
 *  - `missingMetadata`: physical object exists in bucket but has no `media_assets` row (also reported as orphaned objects)
 *  - `deletedObjects`: `media_assets` row exists but physical object is absent from bucket
 *  - `sizeMismatch`: both exist but recorded size differs from physical size
 */
export function reconcileBucketWithMetadata(
  bucketObjects: BucketObjectEntry[],
  metadataRows: MediaAssetMetadataEntry[]
): BucketReconciliationResult {
  const bucketMap = new Map<string, number>();
  let actualBucketBytes = 0;
  for (const obj of bucketObjects) {
    const p = typeof obj?.path === "string" ? obj.path.trim() : "";
    if (!p || bucketMap.has(p)) continue;
    const size = Math.max(0, Number(obj.size) || 0);
    bucketMap.set(p, size);
    actualBucketBytes += size;
  }

  const metaMap = new Map<string, number>();
  let metadataBytes = 0;
  let duplicateRowsSkipped = 0;
  let metadataCount = 0;
  for (const row of metadataRows) {
    const p = typeof row?.storage_path === "string" ? row.storage_path.trim() : "";
    const size = Math.max(0, Number(row?.file_size) || 0);
    if (p) {
      if (metaMap.has(p)) {
        duplicateRowsSkipped++;
        continue;
      }
      metaMap.set(p, size);
    }
    metadataCount++;
    metadataBytes += size;
  }

  const missingMetadataPaths: string[] = [];
  let missingMetadataCount = 0;
  let sizeMismatchCount = 0;

  for (const [p, actualSize] of bucketMap.entries()) {
    if (!metaMap.has(p)) {
      missingMetadataCount++;
      if (missingMetadataPaths.length < MAX_REPORTED_RECON_PATHS) {
        missingMetadataPaths.push(p);
      }
    } else {
      const metaSize = metaMap.get(p) || 0;
      if (actualSize !== metaSize) {
        sizeMismatchCount++;
      }
    }
  }

  const deletedObjectPaths: string[] = [];
  let deletedObjectCount = 0;
  for (const p of metaMap.keys()) {
    if (!bucketMap.has(p)) {
      deletedObjectCount++;
      if (deletedObjectPaths.length < MAX_REPORTED_RECON_PATHS) {
        deletedObjectPaths.push(p);
      }
    }
  }

  return {
    actualBucketBytes,
    actualBucketObjectCount: bucketMap.size,
    metadataBytes,
    metadataCount,
    duplicateRowsSkipped,
    missingMetadataCount,
    missingMetadataPaths,
    orphanedObjectCount: missingMetadataCount,
    orphanedObjectPaths: missingMetadataPaths,
    deletedObjectCount,
    deletedObjectPaths,
    sizeMismatchCount,
    sizeDeltaBytes: actualBucketBytes - metadataBytes,
  };
}

// ============================================================================
// SESSION SYNC STATE & DEDUPLICATION HELPERS
// ============================================================================

export type SessionSyncStatus = "pending" | "synced" | "failed";
export type SessionSyncBackend = "supabase" | "firestore" | "local";

export interface SessionSyncRecord {
  status: SessionSyncStatus;
  backend: SessionSyncBackend;
  updatedAt: number;
  lastSyncedAt?: number;
  lastError?: string;
  attempts: number;
}

export interface LightweightSessionIndexEntry {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  isPinned?: boolean;
  isArchived?: boolean;
  syncStatus?: SessionSyncStatus;
}

export interface MergeableMessage {
  id: string;
  timestamp?: Date | string | number;
  [key: string]: any;
}

export interface MergeableSession {
  id: string;
  title: string;
  messages: MergeableMessage[];
  createdAt?: Date | string | number;
  updatedAt?: Date | string | number;
  isPinned?: boolean;
  isArchived?: boolean;
  [key: string]: any;
}

function toEpochMs(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const parsed = Date.parse(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/**
 * Merges two versions of the same chat session using stable message IDs.
 * Never duplicates messages, keeps the newest updated timestamp, and preserves unsynced local messages.
 */
export function mergeSessionPair<T extends MergeableSession>(primary: T, secondary: T): T {
  const primaryUpdated = toEpochMs(primary.updatedAt || primary.createdAt);
  const secondaryUpdated = toEpochMs(secondary.updatedAt || secondary.createdAt);
  const newer = secondaryUpdated > primaryUpdated ? secondary : primary;
  const older = newer === primary ? secondary : primary;

  const msgMap = new Map<string, MergeableMessage>();
  const order: string[] = [];

  for (const m of older.messages || []) {
    if (!m?.id) continue;
    if (!msgMap.has(m.id)) order.push(m.id);
    msgMap.set(m.id, m);
  }
  for (const m of newer.messages || []) {
    if (!m?.id) continue;
    const prev = msgMap.get(m.id);
    if (!prev) {
      order.push(m.id);
      msgMap.set(m.id, m);
    } else {
      // Preserve non-empty media arrays from either copy so refs aren't wiped by a thinner snapshot
      const pickArr = (key: string) => {
        const a = Array.isArray(m[key]) ? m[key] : [];
        const b = Array.isArray(prev[key]) ? prev[key] : [];
        return a.length >= b.length ? (a.length > 0 ? a : undefined) : b;
      };
      msgMap.set(m.id, {
        ...prev,
        ...m,
        generatedImages: pickArr("generatedImages"),
        generatedVideos: pickArr("generatedVideos"),
        generatedAudios: pickArr("generatedAudios"),
        attachments: pickArr("attachments"),
        mediaItems: pickArr("mediaItems"),
        originalImageForEdit: m.originalImageForEdit || prev.originalImageForEdit,
      });
    }
  }

  const mergedMessages = order
    .map((id) => msgMap.get(id)!)
    .sort((a, b) => toEpochMs(a.timestamp) - toEpochMs(b.timestamp));

  const maxUpdated = Math.max(primaryUpdated, secondaryUpdated);
  return {
    ...older,
    ...newer,
    id: primary.id,
    messages: mergedMessages,
    updatedAt: maxUpdated > 0 ? new Date(maxUpdated) : newer.updatedAt,
  };
}

