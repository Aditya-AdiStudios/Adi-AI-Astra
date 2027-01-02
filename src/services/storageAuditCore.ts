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
