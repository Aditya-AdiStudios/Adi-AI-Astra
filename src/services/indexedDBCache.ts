import { ChatSession, Message } from "../types";
import {
  computeContentHashKey,
  createThumbnailBlob,
  dataUrlToBlobFast,
  downscaleImageToBlob,
  extractMediaId,
  isIdbMediaRef,
  isInlineMediaDataUrl,
  toIdbMediaRef,
  DEFAULT_IMAGE_MAX_EDGE,
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_TARGET_MAX_BYTES,
} from "./mediaHash";
import {
  DEFAULT_MEDIA_CACHE_LIMITS,
  classifyMediaKind,
  computeBrowserStorageBreakdown,
  isCacheRecordProtected,
  isObsoleteCacheName,
  sanitizeLimitsConfig,
  selectEvictionCandidates,
  type MediaCacheLimitsConfig,
  type MediaKind,
  type MediaSyncStatus,
} from "./storageAuditCore";

export type { MediaCacheLimitsConfig, MediaKind, MediaSyncStatus };
export { DEFAULT_MEDIA_CACHE_LIMITS };

const DB_NAME = "adi_ai_chat_cache_v2";
const DB_VERSION = 3;
const SESSIONS_STORE = "sessions";
const IMAGES_STORE = "images_cache";
const MEDIA_STORE = "media_cache";

export const MAX_MEDIA_CACHE_ENTRIES = DEFAULT_MEDIA_CACHE_LIMITS.maxEntries;
export const MAX_MEDIA_CACHE_BYTES = DEFAULT_MEDIA_CACHE_LIMITS.maxBytes;
export const DEFAULT_CACHE_MAX_AGE_DAYS = DEFAULT_MEDIA_CACHE_LIMITS.tempMaxAgeDays;
export const STORAGE_MIGRATION_FLAG = "adi_storage_dedup_migrated_v2";
export const MEDIA_CACHE_LIMITS_KEY = "adi_media_cache_limits_v1";

export interface MediaCacheRecord {
  mediaId: string; // canonical `sha256:<hex>` key
  blob: Blob;
  thumbnailBlob?: Blob | null;
  mimeType: string;
  mediaKind?: MediaKind;
  size: number;
  width?: number;
  height?: number;
  downloadURL: string; // ONLY http(s):// remote URLs, never base64 data URLs
  aliases?: string[]; // legacy IDs / prompt cache keys / old UUIDs pointing to this blob
  prompt?: string;
  cachedAt: number;
  lastAccessedAt: number;
  syncStatus?: MediaSyncStatus;
  lastError?: string;
  temporary?: boolean;
  expiresAt?: number;
}

export interface StoreAuditEntry {
  dbName?: string;
  store: string;
  count: number;
  bytes: number;
  mb: number;
  blobBytes?: number;
  thumbnailBytes?: number;
  base64Bytes?: number;
  isEstimate?: boolean;
}

export interface DatabaseAuditEntry {
  name: string;
  version?: number;
  stores: StoreAuditEntry[];
  totalBytes: number;
  isEstimate: boolean;
  error?: string;
}

export interface CacheBucketAuditEntry {
  name: string;
  count: number;
  bytes: number;
  mb: number;
  opaqueCount: number;
  isEstimate: boolean;
  isObsolete: boolean;
}

export interface StorageHealthReport {
  duplicateRecords: number;
  orphanedRecords: number;
  unsyncedRecords: number;
  failedUploadRecords: number;
  localOnlyRecords: number;
  expiredTempRecords: number;
  legacyRecords: number;
  obsoleteCachesCount: number;
  migrationErrors: string[];
  quotaErrors: string[];
  overByteLimit: boolean;
  overEntryLimit: boolean;
  cacheLimits: MediaCacheLimitsConfig;
}

export interface StorageAuditReport {
  auditedAt: number;
  dbName: string;
  databases: DatabaseAuditEntry[];
  stores: StoreAuditEntry[];
  indexedDbTotalBytes: number;
  appIdbTotalBytes: number;
  otherIdbTotalBytes: number;
  sessionsStoreBytes: number;
  mediaBlobBytes: number;
  mediaThumbnailBytes: number;
  imagesStoreBytes: number;
  caches: CacheBucketAuditEntry[];
  cacheStorageTotalBytes: number;
  localStorageBytes: number;
  measuredTotalBytes: number;
  otherEstimatedBytes: number;
  effectiveBrowserTotalBytes: number;
  totalIsEstimate: boolean;
  browserEstimateUsageBytes: number;
  browserEstimateQuotaBytes: number;
  percentOfQuota: number;
  health: StorageHealthReport;
}

export interface CacheCleanupResult {
  deletedCount: number;
  freedBytes: number;
  duplicatesRemoved: number;
  unreferencedRemoved: number;
  expiredRemoved: number;
  legacyImagesRemoved: number;
  cacheStorageEntriesRemoved: number;
  cacheStorageFreedBytes: number;
  obsoleteCachesRemoved: number;
  protectedSkippedCount: number;
  migrationErrors: string[];
  beforeBytes: number;
  afterBytes: number;
  beforeBrowserBytes: number;
  afterBrowserBytes: number;
  totalBrowserFreedBytes: number;
}

let dbInstance: IDBDatabase | null = null;
let initPromise: Promise<IDBDatabase> | null = null;
let lastAuditReport: StorageAuditReport | null = null;
const MAX_TRACKED_ERRORS = 20;
const trackedMigrationErrors: string[] = [];
const trackedQuotaErrors: string[] = [];

function recordTrackedError(target: string[], message: string): void {
  const clean = String(message || "Unknown storage error").slice(0, 240);
  if (target[target.length - 1] === clean) return;
  target.push(clean);
  if (target.length > MAX_TRACKED_ERRORS) {
    target.shift();
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: number; message?: string };
  return (
    e.name === "QuotaExceededError" ||
    e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    e.code === 22 ||
    e.code === 1014 ||
    /quota\s*exceeded/i.test(String(e.message || ""))
  );
}

export function getMediaCacheLimits(): MediaCacheLimitsConfig {
  if (typeof window === "undefined") return DEFAULT_MEDIA_CACHE_LIMITS;
  try {
    const raw = localStorage.getItem(MEDIA_CACHE_LIMITS_KEY);
    if (!raw) return DEFAULT_MEDIA_CACHE_LIMITS;
    return sanitizeLimitsConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_MEDIA_CACHE_LIMITS;
  }
}

export function setMediaCacheLimits(partial: Partial<MediaCacheLimitsConfig>): MediaCacheLimitsConfig {
  const current = getMediaCacheLimits();
  const merged = sanitizeLimitsConfig({
    ...current,
    ...partial,
    perType: {
      image: { ...current.perType.image, ...(partial.perType?.image || {}) },
      video: { ...current.perType.video, ...(partial.perType?.video || {}) },
      audio: { ...current.perType.audio, ...(partial.perType?.audio || {}) },
    },
  });
  try {
    if (typeof window !== "undefined") {
      localStorage.setItem(MEDIA_CACHE_LIMITS_KEY, JSON.stringify(merged));
    }
  } catch {}
  return merged;
}

export function getLastBrowserStorageAudit(): StorageAuditReport | null {
  return lastAuditReport;
}

export function invalidateBrowserStorageAuditCache(): void {
  lastAuditReport = null;
}

// Bounded in-memory objectURL cache so repeated lookups never leak or flicker
const MAX_OBJ_URL_CACHE = 160;
const objectUrlCache = new Map<string, string>();
const thumbObjectUrlCache = new Map<string, string>();

function rememberObjectUrl(map: Map<string, string>, key: string, blob: Blob): string {
  const existing = map.get(key);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  map.set(key, url);
  if (map.size > MAX_OBJ_URL_CACHE) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) {
      const oldestUrl = map.get(oldestKey);
      map.delete(oldestKey);
      if (oldestUrl) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch {}
      }
    }
  }
  return url;
}

function revokeCachedObjectUrls(mediaId: string): void {
  const full = objectUrlCache.get(mediaId);
  if (full) {
    objectUrlCache.delete(mediaId);
    try {
      URL.revokeObjectURL(full);
    } catch {}
  }
  const thumb = thumbObjectUrlCache.get(mediaId);
  if (thumb) {
    thumbObjectUrlCache.delete(mediaId);
    try {
      URL.revokeObjectURL(thumb);
    } catch {}
  }
}

export async function getDB(): Promise<IDBDatabase> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB is not available in this environment"));
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;

      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const sessionStore = db.createObjectStore(SESSIONS_STORE, { keyPath: "id" });
        sessionStore.createIndex("userId", "userId", { unique: false });
        sessionStore.createIndex("updatedAt", "updatedAt", { unique: false });
        sessionStore.createIndex("createdAt", "createdAt", { unique: false });
      }

      if (!db.objectStoreNames.contains(IMAGES_STORE)) {
        const imageStore = db.createObjectStore(IMAGES_STORE, { keyPath: "id" });
        imageStore.createIndex("createdAt", "createdAt", { unique: false });
      }

      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        const mediaStore = db.createObjectStore(MEDIA_STORE, { keyPath: "mediaId" });
        mediaStore.createIndex("downloadURL", "downloadURL", { unique: false });
        mediaStore.createIndex("cachedAt", "cachedAt", { unique: false });
      }
    };

    request.onsuccess = (event: Event) => {
      dbInstance = (event.target as IDBOpenDBRequest).result;
      dbInstance.onversionchange = () => {
        dbInstance?.close();
        dbInstance = null;
        initPromise = null;
      };
      resolve(dbInstance);
    };

    request.onerror = (event: Event) => {
      const err = (event.target as IDBOpenDBRequest).error;
      console.warn("[IndexedDB] Failed to open database:", err);
      initPromise = null;
      reject(err);
    };
  });

  return initPromise;
}

export interface StoredSession {
  id: string;
  title: string;
  userId?: string;
  messages: any[];
  createdAt: number;
  updatedAt: number;
  isPinned?: boolean;
}

function isRemoteHttpUrl(url: unknown): boolean {
  return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"));
}

function sanitizeDownloadUrlForStore(url?: string): string {
  if (!url) return "";
  if (isRemoteHttpUrl(url)) return url;
  return "";
}

function estimateRecordBytes(value: any): number {
  if (value == null) return 0;
  let bytes = 0;
  const seen = new Set<any>();

  const walk = (v: any) => {
    if (v == null) return;
    if (typeof v === "string") {
      bytes += v.length; // UTF-8 byte estimate for typical JSON/ASCII text
      return;
    }
    if (typeof v === "number" || typeof v === "boolean") {
      bytes += 8;
      return;
    }
    if (v instanceof Blob) {
      bytes += v.size;
      return;
    }
    if (v instanceof ArrayBuffer) {
      bytes += v.byteLength;
      return;
    }
    if (ArrayBuffer.isView(v)) {
      bytes += v.byteLength;
      return;
    }
    if (typeof v === "object") {
      if (seen.has(v)) return;
      seen.add(v);
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) walk(v[i]);
      } else {
        for (const k of Object.keys(v)) {
          bytes += k.length * 2;
          walk(v[k]);
        }
      }
    }
  };

  walk(value);
  return bytes;
}

function getMediaRecordSize(rec: Partial<MediaCacheRecord> | any): number {
  let total = 0;
  if (rec?.blob instanceof Blob) total += rec.blob.size;
  if (rec?.thumbnailBlob instanceof Blob) total += rec.thumbnailBlob.size;
  if (typeof rec?.dataUrl === "string") total += rec.dataUrl.length;
  if (typeof rec?.downloadURL === "string" && rec.downloadURL.startsWith("data:")) {
    total += rec.downloadURL.length;
  }
  return total;
}

/**
 * Computes accurate UTF-8/Blob byte totals across a single object store.
 */
async function measureObjectStore(
  db: IDBDatabase,
  storeName: string,
  dbNameLabel?: string
): Promise<StoreAuditEntry> {
  if (!db.objectStoreNames.contains(storeName)) {
    return { dbName: dbNameLabel || db.name, store: storeName, count: 0, bytes: 0, mb: 0, isEstimate: false };
  }
  return new Promise((resolve) => {
    let count = 0;
    let bytes = 0;
    let blobBytes = 0;
    let thumbnailBytes = 0;
    let base64Bytes = 0;
    let isEstimate = false;
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.openCursor();
      req.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          count++;
          const val = cursor.value;
          if (storeName === MEDIA_STORE) {
            if (val?.blob instanceof Blob) {
              blobBytes += val.blob.size;
              bytes += val.blob.size;
            }
            if (val?.thumbnailBlob instanceof Blob) {
              thumbnailBytes += val.thumbnailBlob.size;
              bytes += val.thumbnailBlob.size;
            }
            if (typeof val?.dataUrl === "string") {
              base64Bytes += val.dataUrl.length;
              bytes += val.dataUrl.length;
              isEstimate = true;
            }
            if (typeof val?.downloadURL === "string" && val.downloadURL.startsWith("data:")) {
              base64Bytes += val.downloadURL.length;
              bytes += val.downloadURL.length;
              isEstimate = true;
            }
          } else if (storeName === IMAGES_STORE) {
            if (val?.blob instanceof Blob) {
              blobBytes += val.blob.size;
              bytes += val.blob.size;
            }
            if (typeof val?.dataUrl === "string") {
              base64Bytes += val.dataUrl.length;
              bytes += val.dataUrl.length;
              isEstimate = true;
            }
          } else {
            isEstimate = true;
            bytes += estimateRecordBytes(val);
          }
          cursor.continue();
        } else {
          resolve({
            dbName: dbNameLabel || db.name,
            store: storeName,
            count,
            bytes,
            mb: Number((bytes / (1024 * 1024)).toFixed(2)),
            blobBytes,
            thumbnailBytes,
            base64Bytes,
            isEstimate,
          });
        }
      };
      req.onerror = () =>
        resolve({
          dbName: dbNameLabel || db.name,
          store: storeName,
          count,
          bytes,
          mb: Number((bytes / (1024 * 1024)).toFixed(2)),
          blobBytes,
          thumbnailBytes,
          base64Bytes,
          isEstimate: true,
        });
    } catch {
      resolve({ dbName: dbNameLabel || db.name, store: storeName, count: 0, bytes: 0, mb: 0, isEstimate: true });
    }
  });
}

function measureLocalStorageBytes(): number {
  if (typeof window === "undefined") return 0;
  try {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const v = localStorage.getItem(k) || "";
      total += (k.length + v.length) * 2;
    }
    return total;
  } catch {
    return 0;
  }
}

async function openExternalDatabaseReadOnly(name: string): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !window.indexedDB) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(db);
    };
    try {
      const req = indexedDB.open(name);
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
      setTimeout(() => finish(null), 1500);
    } catch {
      finish(null);
    }
  });
}

/**
 * Returns total bytes currently stored in local IndexedDB stores
 * (`media_cache` split into blobs + thumbnails, `images_cache`, and `sessions`).
 */
export async function getIndexedDbMediaUsage(): Promise<{
  bytes: number;
  count: number;
  mediaStoreBytes: number;
  mediaBlobBytes: number;
  mediaThumbnailBytes: number;
  imagesStoreBytes: number;
  sessionsStoreBytes: number;
  totalIdbBytes: number;
}> {
  try {
    const db = await getDB();
    const [media, images, sessions] = await Promise.all([
      measureObjectStore(db, MEDIA_STORE, DB_NAME),
      measureObjectStore(db, IMAGES_STORE, DB_NAME),
      measureObjectStore(db, SESSIONS_STORE, DB_NAME),
    ]);
    return {
      bytes: media.bytes + images.bytes,
      count: media.count + images.count,
      mediaStoreBytes: media.bytes,
      mediaBlobBytes: media.blobBytes || 0,
      mediaThumbnailBytes: media.thumbnailBytes || 0,
      imagesStoreBytes: images.bytes,
      sessionsStoreBytes: sessions.bytes,
      totalIdbBytes: media.bytes + images.bytes + sessions.bytes,
    };
  } catch {
    return {
      bytes: 0,
      count: 0,
      mediaStoreBytes: 0,
      mediaBlobBytes: 0,
      mediaThumbnailBytes: 0,
      imagesStoreBytes: 0,
      sessionsStoreBytes: 0,
      totalIdbBytes: 0,
    };
  }
}

/**
 * Full browser storage audit (enabled in production on-demand, optionally throttled).
 * Measures ALL IndexedDB databases/stores, ALL Cache Storage buckets, localStorage,
 * navigator.storage.estimate(), and computes a complete Storage Health report.
 */
export async function auditBrowserStorage(
  label = "Storage Audit",
  options?: { maxAgeMs?: number; logToConsole?: boolean }
): Promise<StorageAuditReport | null> {
  if (typeof window === "undefined") {
    return null;
  }

  const maxAgeMs = options?.maxAgeMs ?? 0;
  if (maxAgeMs > 0 && lastAuditReport && Date.now() - lastAuditReport.auditedAt < maxAgeMs) {
    return lastAuditReport;
  }

  const limits = getMediaCacheLimits();
  const databases: DatabaseAuditEntry[] = [];
  const appStores: StoreAuditEntry[] = [];
  let appIdbTotalBytes = 0;
  let otherIdbTotalBytes = 0;
  let sessionsStoreBytes = 0;
  let mediaBlobBytes = 0;
  let mediaThumbnailBytes = 0;
  let imagesStoreBytes = 0;
  let legacyRecords = 0;

  let primaryDb: IDBDatabase | null = null;
  try {
    primaryDb = await getDB();
    const storeNames = Array.from(primaryDb.objectStoreNames);
    for (const name of storeNames) {
      const entry = await measureObjectStore(primaryDb, name, DB_NAME);
      appStores.push(entry);
      if (name === SESSIONS_STORE) sessionsStoreBytes = entry.bytes;
      if (name === MEDIA_STORE) {
        mediaBlobBytes = entry.blobBytes || 0;
        mediaThumbnailBytes = entry.thumbnailBytes || 0;
      }
      if (name === IMAGES_STORE) {
        imagesStoreBytes = entry.bytes;
        legacyRecords = entry.count;
      }
    }
    appIdbTotalBytes = appStores.reduce((sum, s) => sum + s.bytes, 0);
    databases.push({
      name: DB_NAME,
      version: primaryDb.version,
      stores: appStores,
      totalBytes: appIdbTotalBytes,
      isEstimate: appStores.some((s) => s.isEstimate),
    });
  } catch (err: any) {
    databases.push({
      name: DB_NAME,
      stores: [],
      totalBytes: 0,
      isEstimate: true,
      error: err?.message || "Failed to open primary IndexedDB",
    });
  }

  if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
    try {
      const dbInfos = await indexedDB.databases();
      for (const info of dbInfos) {
        const dbName = info?.name;
        if (!dbName || dbName === DB_NAME) continue;
        const extDb = await openExternalDatabaseReadOnly(dbName);
        if (!extDb) {
          databases.push({
            name: dbName,
            version: info.version,
            stores: [],
            totalBytes: 0,
            isEstimate: true,
            error: "Unable to open read-only",
          });
          continue;
        }
        try {
          const extStores: StoreAuditEntry[] = [];
          for (const sName of Array.from(extDb.objectStoreNames)) {
            extStores.push(await measureObjectStore(extDb, sName, dbName));
          }
          const extBytes = extStores.reduce((sum, s) => sum + s.bytes, 0);
          otherIdbTotalBytes += extBytes;
          databases.push({
            name: dbName,
            version: extDb.version,
            stores: extStores,
            totalBytes: extBytes,
            isEstimate: true,
          });
        } finally {
          try {
            extDb.close();
          } catch {}
        }
      }
    } catch {}
  }

  const indexedDbTotalBytes = appIdbTotalBytes + otherIdbTotalBytes;

  const cacheEntries: CacheBucketAuditEntry[] = [];
  let cacheStorageTotalBytes = 0;
  let obsoleteCachesCount = 0;

  if (typeof caches !== "undefined") {
    try {
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        let bytes = 0;
        let opaqueCount = 0;
        let isEstimate = false;
        for (const req of requests) {
          try {
            const resp = await cache.match(req);
            if (!resp) continue;
            if (resp.type === "opaque") {
              opaqueCount++;
              isEstimate = true;
              continue;
            }
            const lenHeader = resp.headers.get("content-length");
            if (lenHeader && Number(lenHeader) > 0) {
              bytes += Number(lenHeader);
            } else {
              isEstimate = true;
              const b = await resp.clone().blob();
              bytes += b.size;
            }
          } catch {
            isEstimate = true;
          }
        }
        const isObsolete = isObsoleteCacheName(name);
        if (isObsolete) obsoleteCachesCount++;
        cacheStorageTotalBytes += bytes;
        cacheEntries.push({
          name,
          count: requests.length,
          bytes,
          mb: Number((bytes / (1024 * 1024)).toFixed(2)),
          opaqueCount,
          isEstimate,
          isObsolete,
        });
      }
    } catch {}
  }

  const localStorageBytes = measureLocalStorageBytes();

  let browserEstimateUsageBytes = 0;
  let browserEstimateQuotaBytes = 0;
  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      browserEstimateUsageBytes = est.usage || 0;
      browserEstimateQuotaBytes = est.quota || 0;
    } catch {}
  }

  const breakdown = computeBrowserStorageBreakdown({
    indexedDbTotalBytes,
    cacheStorageTotalBytes,
    localStorageBytes,
    browserEstimateUsageBytes,
    browserEstimateQuotaBytes,
  });

  let duplicateRecords = 0;
  let orphanedRecords = 0;
  let unsyncedRecords = 0;
  let failedUploadRecords = 0;
  let localOnlyRecords = 0;
  let expiredTempRecords = 0;
  let mediaTotalBytes = 0;
  let mediaTotalCount = 0;

  if (primaryDb) {
    try {
      const [records, refs] = await Promise.all([
        getAllMediaRecords(primaryDb),
        collectReferencedMediaKeys(primaryDb),
      ]);
      mediaTotalCount = records.length;
      const now = Date.now();
      const maxTempAgeMs = limits.tempMaxAgeDays * 24 * 60 * 60 * 1000;
      const seenFingerprints = new Set<string>();
      for (const rec of records) {
        const size = getMediaRecordSize(rec);
        mediaTotalBytes += size;
        const fingerprint = `${rec.blob?.size || 0}:${rec.mimeType || ""}:${rec.width || 0}x${rec.height || 0}`;
        if (!rec.mediaId.startsWith("sha256:") || seenFingerprints.has(rec.mediaId)) {
          duplicateRecords++;
        } else if (rec.blob instanceof Blob && rec.blob.size > 0 && seenFingerprints.has(`fp:${fingerprint}`)) {
          duplicateRecords++;
        }
        seenFingerprints.add(rec.mediaId);
        seenFingerprints.add(`fp:${fingerprint}`);

        const referenced = isMediaRecordReferenced(rec, refs);
        if (rec.syncStatus === "unsynced") unsyncedRecords++;
        else if (rec.syncStatus === "failed") failedUploadRecords++;
        else if (rec.syncStatus === "local_only") localOnlyRecords++;

        const isExpired =
          (typeof rec.expiresAt === "number" && rec.expiresAt > 0 && rec.expiresAt <= now) ||
          (Boolean(rec.temporary) && (rec.lastAccessedAt || rec.cachedAt || 0) < now - maxTempAgeMs);
        if (isExpired && !referenced) expiredTempRecords++;

        if (!referenced && !rec.temporary && rec.syncStatus !== "unsynced" && rec.syncStatus !== "failed") {
          orphanedRecords++;
        }
      }
    } catch {}
  }

  const report: StorageAuditReport = {
    auditedAt: Date.now(),
    dbName: DB_NAME,
    databases,
    stores: appStores,
    indexedDbTotalBytes,
    appIdbTotalBytes,
    otherIdbTotalBytes,
    sessionsStoreBytes,
    mediaBlobBytes,
    mediaThumbnailBytes,
    imagesStoreBytes,
    caches: cacheEntries,
    cacheStorageTotalBytes,
    localStorageBytes,
    measuredTotalBytes: breakdown.measuredTotalBytes,
    otherEstimatedBytes: breakdown.otherEstimatedBytes,
    effectiveBrowserTotalBytes: breakdown.effectiveBrowserTotalBytes,
    totalIsEstimate: breakdown.totalIsEstimate,
    browserEstimateUsageBytes,
    browserEstimateQuotaBytes,
    percentOfQuota: breakdown.percentOfQuota,
    health: {
      duplicateRecords,
      orphanedRecords,
      unsyncedRecords,
      failedUploadRecords,
      localOnlyRecords,
      expiredTempRecords,
      legacyRecords,
      obsoleteCachesCount,
      migrationErrors: [...trackedMigrationErrors],
      quotaErrors: [...trackedQuotaErrors],
      overByteLimit: mediaTotalBytes > limits.maxBytes,
      overEntryLimit: mediaTotalCount > limits.maxEntries,
      cacheLimits: limits,
    },
  };

  lastAuditReport = report;

  if (options?.logToConsole ?? import.meta.env.DEV) {
    console.groupCollapsed(
      `[AdiStorageAudit] ${label} — IDB: ${(indexedDbTotalBytes / (1024 * 1024)).toFixed(2)} MB | CacheStorage: ${(cacheStorageTotalBytes / (1024 * 1024)).toFixed(2)} MB | Estimate: ${(browserEstimateUsageBytes / (1024 * 1024)).toFixed(2)} MB`
    );
    console.table(appStores);
    if (cacheEntries.length > 0) console.table(cacheEntries);
    console.groupEnd();
  }

  return report;
}

/**
 * Normalizes a data URL image/media into a content-hashed Blob stored ONCE in `media_cache`,
 * returning its lightweight `idb-media:sha256:<hex>` reference.
 */
export async function storeDataUrlInMediaCache(
  dataUrl: string,
  options: { alias?: string; prompt?: string; skipDownscale?: boolean } = {}
): Promise<{
  mediaId: string;
  ref: string;
  reused: boolean;
  size: number;
  mimeType: string;
  width?: number;
  height?: number;
  error?: string;
  quotaExceeded?: boolean;
}> {
  const rawBlob = dataUrlToBlobFast(dataUrl);
  const isImage = rawBlob.type.startsWith("image/") && !rawBlob.type.includes("svg");
  let activeBlob = rawBlob;
  let width: number | undefined;
  let height: number | undefined;

  if (isImage && !options.skipDownscale) {
    try {
      const opt = await downscaleImageToBlob(rawBlob, {
        maxEdge: DEFAULT_IMAGE_MAX_EDGE,
        quality: DEFAULT_IMAGE_QUALITY,
        targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      });
      activeBlob = opt.blob;
      width = opt.width || undefined;
      height = opt.height || undefined;
    } catch {}
  }

  return cacheMediaBlobDeduped(activeBlob, {
    mimeType: activeBlob.type || rawBlob.type || "application/octet-stream",
    alias: options.alias,
    prompt: options.prompt,
    width,
    height,
    skipEviction: false,
  });
}

function addAliasToRecord(existing: string[] | undefined, newAlias?: string): string[] {
  const set = new Set<string>(existing || []);
  if (newAlias && newAlias.trim() && !newAlias.startsWith("data:")) {
    set.add(newAlias.trim());
  }
  return Array.from(set);
}

/**
 * TASK 2 — Content-hash deduplicated Blob writer into `media_cache`.
 * Computes SHA-256 of the raw bytes and uses `sha256:<hex>` as the record key.
 * If the exact bytes already exist, skips writing the Blob again and only merges metadata/aliases.
 */
export async function cacheMediaBlobDeduped(
  blob: Blob,
  options: {
    mimeType?: string;
    downloadURL?: string;
    alias?: string;
    prompt?: string;
    width?: number;
    height?: number;
    thumbnailBlob?: Blob | null;
    skipEviction?: boolean;
    mediaKind?: MediaKind;
    syncStatus?: MediaSyncStatus;
    lastError?: string;
    temporary?: boolean;
    expiresAt?: number;
  } = {}
): Promise<{
  mediaId: string;
  ref: string;
  reused: boolean;
  size: number;
  mimeType: string;
  width?: number;
  height?: number;
  error?: string;
  quotaExceeded?: boolean;
}> {
  const safeMime = options.mimeType || blob.type || "application/octet-stream";
  const resolvedKind: MediaKind = options.mediaKind || classifyMediaKind(safeMime);
  const mediaId = await computeContentHashKey(blob);
  const cleanDownloadUrl = sanitizeDownloadUrlForStore(options.downloadURL);
  const now = Date.now();
  let error: string | undefined;
  let quotaExceeded = false;

  try {
    const db = await getDB();
    const existing = await new Promise<MediaCacheRecord | undefined>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const req = tx.objectStore(MEDIA_STORE).get(mediaId);
        req.onsuccess = () => resolve(req.result as MediaCacheRecord | undefined);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });

    if (existing && existing.blob instanceof Blob) {
      const mergedAliases = addAliasToRecord(existing.aliases, options.alias);
      const nextUrl = cleanDownloadUrl || sanitizeDownloadUrlForStore(existing.downloadURL);
      const nextPrompt = existing.prompt || options.prompt;
      const nextSyncStatus: MediaSyncStatus | undefined =
        options.syncStatus || (cleanDownloadUrl ? "synced" : existing.syncStatus);
      const nextError = options.syncStatus === "synced" ? undefined : options.lastError ?? existing.lastError;
      const needsMetaUpdate =
        mergedAliases.length !== (existing.aliases?.length || 0) ||
        nextUrl !== (existing.downloadURL || "") ||
        nextPrompt !== existing.prompt ||
        nextSyncStatus !== existing.syncStatus ||
        nextError !== existing.lastError ||
        (!existing.thumbnailBlob && options.thumbnailBlob instanceof Blob) ||
        now - (existing.lastAccessedAt || 0) > 60_000;

      if (needsMetaUpdate) {
        await new Promise<void>((resolve, reject) => {
          try {
            const tx = db.transaction(MEDIA_STORE, "readwrite");
            const store = tx.objectStore(MEDIA_STORE);
            const updated: MediaCacheRecord = {
              ...existing,
              aliases: mergedAliases,
              downloadURL: nextUrl,
              prompt: nextPrompt,
              mediaKind: existing.mediaKind || resolvedKind,
              syncStatus: nextSyncStatus,
              lastError: nextError,
              temporary: options.temporary ?? existing.temporary,
              expiresAt: options.expiresAt ?? existing.expiresAt,
              thumbnailBlob: existing.thumbnailBlob || options.thumbnailBlob || null,
              lastAccessedAt: now,
              size: existing.blob.size,
              width: existing.width || options.width,
              height: existing.height || options.height,
            };
            const req = store.put(updated);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
          } catch (e) {
            reject(e);
          }
        });
        invalidateBrowserStorageAuditCache();
      }

      return {
        mediaId,
        ref: toIdbMediaRef(mediaId),
        reused: true,
        size: existing.blob.size,
        mimeType: existing.mimeType || safeMime,
        width: existing.width || options.width,
        height: existing.height || options.height,
      };
    }

    let thumbBlob: Blob | null = options.thumbnailBlob ?? null;
    if (!thumbBlob && safeMime.startsWith("image/") && !safeMime.includes("svg")) {
      thumbBlob = await createThumbnailBlob(blob);
    }

    const record: MediaCacheRecord = {
      mediaId,
      blob,
      thumbnailBlob: thumbBlob,
      mimeType: safeMime,
      mediaKind: resolvedKind,
      size: blob.size,
      width: options.width,
      height: options.height,
      downloadURL: cleanDownloadUrl,
      aliases: addAliasToRecord([], options.alias),
      prompt: options.prompt,
      cachedAt: now,
      lastAccessedAt: now,
      syncStatus: options.syncStatus || (cleanDownloadUrl ? "synced" : "local_only"),
      lastError: options.lastError,
      temporary: options.temporary,
      expiresAt: options.expiresAt,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      const req = tx.objectStore(MEDIA_STORE).put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    invalidateBrowserStorageAuditCache();

    if (!options.skipEviction) {
      enforceMediaCacheLimit().catch(() => {});
    }
  } catch (err: any) {
    quotaExceeded = isQuotaExceededError(err);
    error = err?.message || String(err);
    if (quotaExceeded) {
      recordTrackedError(trackedQuotaErrors, `Browser storage quota exceeded while caching ${mediaId.slice(0, 18)}`);
    } else {
      recordTrackedError(trackedMigrationErrors, `Cache write failed (${mediaId.slice(0, 18)}): ${error}`);
    }
    console.warn("[IndexedDB] Media blob dedup cache error:", err);
  }

  return {
    mediaId,
    ref: toIdbMediaRef(mediaId),
    reused: false,
    size: blob.size,
    mimeType: safeMime,
    width: options.width,
    height: options.height,
    error,
    quotaExceeded,
  };
}

/**
 * Updates sync status metadata (and optional remote URL / error) for an existing `media_cache` record.
 */
export async function markMediaSyncStatus(
  idOrRef: string,
  syncStatus: MediaSyncStatus,
  options?: { downloadURL?: string; lastError?: string }
): Promise<boolean> {
  if (!idOrRef) return false;
  const cleanKey = extractMediaId(idOrRef);
  try {
    const db = await getDB();
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        const req = store.get(cleanKey);
        req.onsuccess = () => {
          const rec = req.result as MediaCacheRecord | undefined;
          if (!rec) {
            resolve(false);
            return;
          }
          const cleanUrl = sanitizeDownloadUrlForStore(options?.downloadURL);
          const updated: MediaCacheRecord = {
            ...rec,
            syncStatus,
            downloadURL: cleanUrl || rec.downloadURL,
            lastError: syncStatus === "synced" ? undefined : options?.lastError ?? rec.lastError,
            lastAccessedAt: Date.now(),
          };
          const putReq = store.put(updated);
          putReq.onsuccess = () => {
            invalidateBrowserStorageAuditCache();
            resolve(true);
          };
          putReq.onerror = () => resolve(false);
        };
        req.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

/**
 * Replaces any inline base64 data URLs inside a session's messages with compact
 * `idb-media:sha256:<hex>` references, storing each unique binary Blob ONCE in `media_cache`.
 * On failure, preserves the original data URL and records the migration error instead of losing data.
 */
async function externalizeSessionInlineMedia(session: ChatSession): Promise<ChatSession> {
  if (!session.messages || session.messages.length === 0) return session;
  let changed = false;

  const replaceInline = async (val: string | undefined, aliasPrefix: string): Promise<string | undefined> => {
    if (!val || !isInlineMediaDataUrl(val)) return val;
    try {
      const stored = await storeDataUrlInMediaCache(val, { alias: aliasPrefix });
      if (stored.error || !stored.ref) {
        recordTrackedError(
          trackedMigrationErrors,
          `Preserved inline media (${aliasPrefix}): ${stored.error || "cache write failed"}`
        );
        return val;
      }
      changed = true;
      return stored.ref;
    } catch (err: any) {
      recordTrackedError(
        trackedMigrationErrors,
        `Preserved inline media (${aliasPrefix}): ${err?.message || String(err)}`
      );
      return val;
    }
  };

  const nextMessages: Message[] = [];
  for (const m of session.messages) {
    let msgChanged = false;

    const nextGenImages = m.generatedImages
      ? await Promise.all(
          m.generatedImages.map(async (img, idx) => {
            const out = await replaceInline(img, `${m.id}_${idx}`);
            if (out !== img) msgChanged = true;
            return out || img;
          })
        )
      : undefined;

    const nextGenVideos = m.generatedVideos
      ? await Promise.all(
          m.generatedVideos.map(async (vid, idx) => {
            const out = await replaceInline(vid, `${m.id}_vid_${idx}`);
            if (out !== vid) msgChanged = true;
            return out || vid;
          })
        )
      : undefined;

    const nextGenAudios = m.generatedAudios
      ? await Promise.all(
          m.generatedAudios.map(async (aud, idx) => {
            const out = await replaceInline(aud, `${m.id}_aud_${idx}`);
            if (out !== aud) msgChanged = true;
            return out || aud;
          })
        )
      : undefined;

    const nextAttachments = m.attachments
      ? await Promise.all(
          m.attachments.map(async (att, idx) => {
            const out = await replaceInline(att, `${m.id}_att_${idx}`);
            if (out !== att) msgChanged = true;
            return out || att;
          })
        )
      : undefined;

    const nextOriginal = m.originalImageForEdit
      ? await replaceInline(m.originalImageForEdit, `${m.id}_orig`)
      : undefined;
    if (nextOriginal !== m.originalImageForEdit) msgChanged = true;

    const nextMediaItems = m.mediaItems
      ? await Promise.all(
          m.mediaItems.map(async (item) => {
            if (!item) return item;
            if (isInlineMediaDataUrl(item.downloadURL)) {
              const out = await replaceInline(item.downloadURL, item.mediaId);
              if (out && out !== item.downloadURL) {
                msgChanged = true;
                return {
                  ...item,
                  mediaId: extractMediaId(out),
                  downloadURL: out,
                };
              }
            }
            return item;
          })
        )
      : undefined;

    if (msgChanged) {
      nextMessages.push({
        ...m,
        generatedImages: nextGenImages,
        generatedVideos: nextGenVideos,
        generatedAudios: nextGenAudios,
        attachments: nextAttachments,
        originalImageForEdit: nextOriginal,
        mediaItems: nextMediaItems,
      });
    } else {
      nextMessages.push(m);
    }
  }

  return changed ? { ...session, messages: nextMessages } : session;
}

function serializeSession(session: ChatSession, userId?: string): StoredSession {
  const cTime =
    session.createdAt instanceof Date
      ? session.createdAt.getTime()
      : typeof session.createdAt === "number"
      ? session.createdAt
      : Date.now();
  const uTime =
    session.updatedAt instanceof Date
      ? session.updatedAt.getTime()
      : typeof session.updatedAt === "number"
      ? session.updatedAt
      : cTime;

  return {
    id: session.id,
    title: session.title || "New Conversation",
    userId: userId || "local_user",
    createdAt: cTime,
    updatedAt: uTime,
    isPinned: session.isPinned || false,
    messages: (session.messages || []).map((m) => ({
      ...m,
      timestamp:
        m.timestamp instanceof Date
          ? m.timestamp.getTime()
          : typeof m.timestamp === "number"
          ? m.timestamp
          : Date.now(),
      generatedImages: m.generatedImages ? [...m.generatedImages] : undefined,
      generatedVideos: m.generatedVideos ? [...m.generatedVideos] : undefined,
      generatedAudios: m.generatedAudios ? [...m.generatedAudios] : undefined,
      originalImageForEdit: m.originalImageForEdit,
      attachments: m.attachments ? [...m.attachments] : undefined,
      mediaItems: m.mediaItems
        ? m.mediaItems.map((mi) =>
            mi && isInlineMediaDataUrl(mi.downloadURL)
              ? { ...mi, downloadURL: mi.mediaId ? toIdbMediaRef(mi.mediaId) : mi.downloadURL }
              : mi
          )
        : undefined,
      webSources: m.webSources ? [...m.webSources] : undefined,
      pluginSources: m.pluginSources ? [...m.pluginSources] : undefined,
      artifacts: m.artifacts ? [...m.artifacts] : undefined,
    })),
  };
}

function deserializeSession(stored: StoredSession): ChatSession {
  return {
    id: stored.id,
    title: stored.title,
    isPinned: stored.isPinned,
    createdAt: new Date(stored.createdAt),
    updatedAt: stored.updatedAt ? new Date(stored.updatedAt) : new Date(stored.createdAt),
    messages: (stored.messages || []).map((m: any) => ({
      ...m,
      mediaItems: m.mediaItems ? [...m.mediaItems] : undefined,
      timestamp: new Date(m.timestamp),
    })),
  };
}

/**
 * Checks if a session has at least one real user message (is started by user)
 */
export function isSessionStarted(session: ChatSession): boolean {
  if (!session || !session.messages || session.messages.length === 0) return false;
  if (session.isTemporary) return false;
  return session.messages.some(
    (m) =>
      (m.role === "user" && m.content && m.content.trim().length > 0) ||
      (m.attachments && m.attachments.length > 0)
  );
}

function isUsableMediaRef(val: unknown): val is string {
  return typeof val === "string" && val.length > 0 && !val.startsWith("idb-");
}

function mergeOldMessageRefs(m: any, oldMsg: any) {
  if (!oldMsg) return m;
  const hasNewImgs = m.generatedImages && m.generatedImages.length > 0;
  const hasOldImgs = oldMsg.generatedImages && oldMsg.generatedImages.length > 0;
  if (!hasNewImgs && hasOldImgs) {
    m.generatedImages = oldMsg.generatedImages;
  } else if (hasNewImgs && hasOldImgs) {
    // Keep already-deduped `idb-media:` or remote URLs over redundant stale inline base64
    const firstNew = m.generatedImages[0];
    const firstOld = oldMsg.generatedImages[0];
    if (isInlineMediaDataUrl(firstNew) && (isIdbMediaRef(firstOld) || isRemoteHttpUrl(firstOld))) {
      m.generatedImages = oldMsg.generatedImages;
    } else if (!isUsableMediaRef(firstNew) && isUsableMediaRef(firstOld)) {
      // Only override if new is NOT an idb-media: ref
      if (!isIdbMediaRef(firstNew)) {
        m.generatedImages = oldMsg.generatedImages;
      }
    }
  }

  if ((!m.generatedVideos || m.generatedVideos.length === 0) && oldMsg.generatedVideos?.length > 0) {
    m.generatedVideos = oldMsg.generatedVideos;
  }
  if ((!m.generatedAudios || m.generatedAudios.length === 0) && oldMsg.generatedAudios?.length > 0) {
    m.generatedAudios = oldMsg.generatedAudios;
  }
  if ((!m.attachments || m.attachments.length === 0) && oldMsg.attachments?.length > 0) {
    m.attachments = oldMsg.attachments;
  }
  if ((!m.mediaItems || m.mediaItems.length === 0) && oldMsg.mediaItems?.length > 0) {
    m.mediaItems = oldMsg.mediaItems;
  }
  if (!m.originalImageForEdit && oldMsg.originalImageForEdit) {
    m.originalImageForEdit = oldMsg.originalImageForEdit;
  }
  return m;
}

/**
 * Persists a single chat session to IndexedDB.
 * Offloads any inline base64 media into `media_cache` (content-hashed Blob) so
 * the `sessions` store holds only lightweight references.
 */
export async function saveSessionToIndexedDB(session: ChatSession, userId?: string): Promise<void> {
  if (!isSessionStarted(session) || session.isTemporary) {
    return;
  }

  try {
    const cleanedSession = await externalizeSessionInlineMedia(session);
    const db = await getDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);
      const getReq = store.get(cleanedSession.id);

      getReq.onsuccess = () => {
        const existing = getReq.result as StoredSession | undefined;
        const serialized = serializeSession(cleanedSession, userId);

        if (existing?.messages) {
          const oldMap = new Map(existing.messages.map((m) => [m.id, m]));
          serialized.messages = serialized.messages.map((m) => mergeOldMessageRefs(m, oldMap.get(m.id)));
        }

        const putReq = store.put(serialized);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      };

      getReq.onerror = () => {
        const serialized = serializeSession(cleanedSession, userId);
        const putReq = store.put(serialized);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      };
    });
  } catch (err: any) {
    if (isQuotaExceededError(err)) {
      recordTrackedError(trackedQuotaErrors, `Quota exceeded saving session ${session.id}`);
    } else {
      recordTrackedError(trackedMigrationErrors, `Session IDB save failed (${session.id}): ${err?.message || String(err)}`);
    }
    console.warn("[IndexedDB] Falling back to localStorage for single session:", err);
    try {
      const key = `adi_session_${userId || "local"}_${session.id}`;
      const lite = serializeSession(session, userId);
      lite.messages = lite.messages.map((m) => ({
        ...m,
        attachments: m.attachments?.filter((a: string) => !isInlineMediaDataUrl(a)),
        generatedImages: m.generatedImages?.filter((a: string) => !isInlineMediaDataUrl(a)),
        generatedVideos: m.generatedVideos?.filter((a: string) => !isInlineMediaDataUrl(a)),
        generatedAudios: m.generatedAudios?.filter((a: string) => !isInlineMediaDataUrl(a)),
        originalImageForEdit: isInlineMediaDataUrl(m.originalImageForEdit) ? undefined : m.originalImageForEdit,
      }));
      localStorage.setItem(key, JSON.stringify(lite));
    } catch (lsErr: any) {
      if (isQuotaExceededError(lsErr)) {
        recordTrackedError(trackedQuotaErrors, `localStorage quota exceeded saving session ${session.id}`);
      }
    }
  }
}

/**
 * Persists an array of sessions to IndexedDB, storing only lightweight media references
 * in `sessions` and deduplicated binary Blobs in `media_cache`.
 */
export async function saveSessionsToIndexedDB(sessions: ChatSession[], userId?: string): Promise<void> {
  const startedSessions = sessions.filter((s) => isSessionStarted(s) && !s.isTemporary);

  try {
    const cleanedSessions: ChatSession[] = [];
    for (const s of startedSessions) {
      cleanedSessions.push(await externalizeSessionInlineMedia(s));
    }

    const db = await getDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);

      for (const session of cleanedSessions) {
        const getReq = store.get(session.id);
        getReq.onsuccess = () => {
          const existing = getReq.result as StoredSession | undefined;
          const serialized = serializeSession(session, userId);

          if (existing?.messages) {
            const oldMap = new Map(existing.messages.map((m) => [m.id, m]));
            serialized.messages = serialized.messages.map((m) => mergeOldMessageRefs(m, oldMap.get(m.id)));
          }

          store.put(serialized);
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("[IndexedDB] Fallback for saveSessions:", err);
  }
}

/**
 * Loads all saved sessions from IndexedDB for a given userId.
 */
export async function loadSessionsFromIndexedDB(userId?: string): Promise<ChatSession[]> {
  try {
    const db = await getDB();

    return new Promise((resolve) => {
      const tx = db.transaction(SESSIONS_STORE, "readonly");
      const store = tx.objectStore(SESSIONS_STORE);
      const req = store.getAll();

      req.onsuccess = () => {
        const rawList: StoredSession[] = req.result || [];
        const currentUid = userId || "local_user";

        const userList = rawList
          .filter((s) => !userId || !s.userId || s.userId === currentUid || s.userId === "local_user")
          .map(deserializeSession)
          .filter((s) => isSessionStarted(s) && !s.isTemporary)
          .map((s) => {
            if (s.title === "New Chat" || s.title === "New Conversation") {
              const firstUserMsg = s.messages.find((m) => m.role === "user")?.content || "";
              const derivedTitle = firstUserMsg.trim()
                ? firstUserMsg.slice(0, 30) + (firstUserMsg.length > 30 ? "..." : "")
                : "Conversation";
              return { ...s, title: derivedTitle };
            }
            return s;
          })
          .sort((a, b) => {
            const timeA = a.updatedAt ? a.updatedAt.getTime() : a.createdAt.getTime();
            const timeB = b.updatedAt ? b.updatedAt.getTime() : b.createdAt.getTime();
            return timeB - timeA;
          });

        resolve(userList);
      };

      req.onerror = () => {
        console.warn("[IndexedDB] Error loading sessions, trying localStorage fallback:", req.error);
        resolve(loadSessionsFromLocalStorageFallback(userId));
      };
    });
  } catch (err) {
    console.warn("[IndexedDB] Failed to load from IndexedDB, falling back to localStorage:", err);
    return loadSessionsFromLocalStorageFallback(userId);
  }
}

function loadSessionsFromLocalStorageFallback(userId?: string): ChatSession[] {
  try {
    const storageKey = `adi_chat_sessions_${userId || "local"}`;
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .map((s: any) => ({
            ...s,
            createdAt: new Date(s.createdAt),
            updatedAt: s.updatedAt ? new Date(s.updatedAt) : new Date(s.createdAt),
            messages: (s.messages || []).map((m: any) => ({
              ...m,
              timestamp: new Date(m.timestamp),
            })),
          }))
          .filter(isSessionStarted);
      }
    }
  } catch {}
  return [];
}

/**
 * Deletes a session from IndexedDB.
 */
export async function deleteSessionFromIndexedDB(sessionId: string, userId?: string): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);
      const req = store.delete(sessionId);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("[IndexedDB] Delete error fallback:", err);
    try {
      const existing = loadSessionsFromLocalStorageFallback(userId);
      const filtered = existing.filter((s) => s.id !== sessionId);
      localStorage.setItem(`adi_chat_sessions_${userId || "local"}`, JSON.stringify(filtered));
    } catch {}
  }
}

/**
 * Full-text search across all stored conversations in IndexedDB (offline-capable).
 */
export async function searchChatHistory(
  queryText: string,
  userId?: string
): Promise<{ session: ChatSession; matchedMessages: Message[] }[]> {
  const trimmed = queryText.trim().toLowerCase();
  if (!trimmed) return [];

  const allSessions = await loadSessionsFromIndexedDB(userId);
  const results: { session: ChatSession; matchedMessages: Message[] }[] = [];

  for (const session of allSessions) {
    const matchedMessages: Message[] = [];
    const titleMatches = session.title.toLowerCase().includes(trimmed);

    for (const msg of session.messages) {
      if (
        msg.content.toLowerCase().includes(trimmed) ||
        (msg.generatedImages && msg.generatedImages.length > 0 && "image photo picture".includes(trimmed))
      ) {
        matchedMessages.push(msg);
      }
    }

    if (titleMatches || matchedMessages.length > 0) {
      results.push({
        session,
        matchedMessages: matchedMessages.length > 0 ? matchedMessages : session.messages.slice(0, 2),
      });
    }
  }

  return results;
}

/**
 * TASK 3 — Single-copy replacement for `cacheGeneratedImage`:
 * NO LONGER writes duplicate base64 into `images_cache`.
 * Instead downscales to WebP (<=1600px, quality 0.82, <=500 KB), deduplicates by SHA-256,
 * and stores ONCE as a Blob in `media_cache` (registering `id` as an alias).
 * Returns the lightweight `idb-media:sha256:<hex>` reference.
 */
export async function cacheGeneratedImage(
  id: string,
  dataUrl: string,
  prompt?: string
): Promise<string> {
  if (!dataUrl) return "";
  try {
    if (isIdbMediaRef(dataUrl)) return dataUrl;
    if (isRemoteHttpUrl(dataUrl)) return dataUrl;
    if (dataUrl.startsWith("data:")) {
      const stored = await storeDataUrlInMediaCache(dataUrl, { alias: id, prompt });
      return stored.ref;
    }
  } catch (err) {
    console.warn("[IndexedDB] Image cache dedup error:", err);
  }
  return dataUrl;
}

/**
 * Retrieve cached image URL from `media_cache` (as objectURL) or legacy `images_cache`.
 */
export async function getCachedImage(id: string): Promise<string | null> {
  if (!id) return null;
  try {
    const cleanId = extractMediaId(id);
    const mediaHit = await getCachedMediaBlob(cleanId);
    if (mediaHit?.objectUrl) return mediaHit.objectUrl;

    // Legacy fallback in case migration hasn't run yet for this entry
    const db = await getDB();
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IMAGES_STORE, "readonly");
        const store = tx.objectStore(IMAGES_STORE);
        const req = store.get(cleanId);
        req.onsuccess = () => resolve(req.result?.dataUrl || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

/**
 * Backward-compatible wrapper around `cacheMediaBlobDeduped`.
 * Always keys by SHA-256 hash inside `media_cache` and stores any legacy `mediaId` as an alias.
 * Strips base64 `data:` strings from `downloadURL` so bytes are NEVER stored twice.
 */
export async function cacheMediaBlob(
  mediaId: string,
  blob: Blob,
  mimeType: string,
  downloadURL?: string
): Promise<void> {
  try {
    await cacheMediaBlobDeduped(blob, {
      mimeType,
      downloadURL: sanitizeDownloadUrlForStore(downloadURL),
      alias: mediaId,
    });
  } catch (err) {
    console.warn("[IndexedDB] Media blob cache error:", err);
  }
}

/**
 * Retrieve cached media blob from `media_cache` by canonical hash key, downloadURL, or legacy alias.
 * Pass `{ thumbnail: true }` to receive the ~15 KB 256px gallery thumbnail when available.
 */
export async function getCachedMediaBlob(
  idOrUrl: string,
  options?: { thumbnail?: boolean }
): Promise<{ blob: Blob; mimeType: string; objectUrl: string; mediaId: string } | null> {
  if (!idOrUrl) return null;
  const cleanKey = extractMediaId(idOrUrl);
  const wantThumb = Boolean(options?.thumbnail);

  try {
    const db = await getDB();
    const record = await new Promise<MediaCacheRecord | null>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const store = tx.objectStore(MEDIA_STORE);

        // 1. Direct key lookup (sha256:<hex> or legacy unmigrated key)
        const req = store.get(cleanKey);
        req.onsuccess = () => {
          if (req.result && req.result.blob) {
            resolve(req.result as MediaCacheRecord);
            return;
          }

          // 2. downloadURL index lookup
          try {
            const urlIndex = store.index("downloadURL");
            const urlReq = urlIndex.get(idOrUrl);
            urlReq.onsuccess = () => {
              if (urlReq.result && urlReq.result.blob) {
                resolve(urlReq.result as MediaCacheRecord);
                return;
              }

              // 3. Alias fallback scan (for legacy message IDs / UUIDs migrated to sha256 keys)
              const cursorReq = store.openCursor();
              cursorReq.onsuccess = (e) => {
                const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
                if (cursor) {
                  const val = cursor.value as MediaCacheRecord;
                  if (
                    (Array.isArray(val.aliases) && (val.aliases.includes(cleanKey) || val.aliases.includes(idOrUrl))) ||
                    (val.downloadURL && (val.downloadURL === idOrUrl || val.downloadURL === cleanKey))
                  ) {
                    resolve(val);
                    return;
                  }
                  cursor.continue();
                } else {
                  resolve(null);
                }
              };
              cursorReq.onerror = () => resolve(null);
            };
            urlReq.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    if (!record || !record.blob) return null;

    const chosenBlob = wantThumb && record.thumbnailBlob instanceof Blob ? record.thumbnailBlob : record.blob;
    const objUrl = wantThumb && record.thumbnailBlob instanceof Blob
      ? rememberObjectUrl(thumbObjectUrlCache, record.mediaId, chosenBlob)
      : rememberObjectUrl(objectUrlCache, record.mediaId, chosenBlob);

    // Touch lastAccessedAt lightly in the background for LRU eviction fairness
    const now = Date.now();
    if (now - (record.lastAccessedAt || 0) > 60_000) {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        tx.objectStore(MEDIA_STORE).put({ ...record, lastAccessedAt: now });
      } catch {}
    }

    return {
      blob: chosenBlob,
      mimeType: chosenBlob.type || record.mimeType || "application/octet-stream",
      objectUrl: objUrl,
      mediaId: record.mediaId,
    };
  } catch {
    return null;
  }
}

/**
 * Collects every media identifier/URL/alias currently referenced by any saved session.
 * Items matching any key in this set are NEVER evicted or deleted by cleanup/migration.
 */
export async function collectReferencedMediaKeys(dbOverride?: IDBDatabase): Promise<Set<string>> {
  const refs = new Set<string>();
  const addRef = (val: unknown) => {
    if (typeof val !== "string" || !val.trim()) return;
    const s = val.trim();
    if (s.startsWith("data:")) return; // inline data URLs are migrated separately before pruning
    refs.add(s);
    const extracted = extractMediaId(s);
    if (extracted) refs.add(extracted);
    // Also register final URL path segment (matches older cacheMediaBlob IDs)
    if (isRemoteHttpUrl(s)) {
      const seg = s.split("/").pop()?.split("?")[0];
      if (seg) refs.add(seg);
    }
  };

  try {
    const db = dbOverride || (await getDB());
    const sessions = await new Promise<StoredSession[]>((resolve) => {
      try {
        const tx = db.transaction(SESSIONS_STORE, "readonly");
        const req = tx.objectStore(SESSIONS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredSession[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    for (const s of sessions) {
      for (const m of s.messages || []) {
        (m.generatedImages || []).forEach(addRef);
        (m.generatedVideos || []).forEach(addRef);
        (m.generatedAudios || []).forEach(addRef);
        (m.attachments || []).forEach(addRef);
        if (m.originalImageForEdit) addRef(m.originalImageForEdit);
        // Legacy idb-img alias pattern `${m.id}_${idx}`
        if (m.id && Array.isArray(m.generatedImages)) {
          m.generatedImages.forEach((_: any, idx: number) => refs.add(`${m.id}_${idx}`));
        }
        for (const mi of m.mediaItems || []) {
          if (mi?.mediaId) addRef(mi.mediaId);
          if (mi?.downloadURL) addRef(mi.downloadURL);
          if (mi?.storagePath) {
            const seg = mi.storagePath.split("/").pop();
            if (seg) refs.add(seg);
          }
        }
      }
    }
  } catch {}

  return refs;
}

function isMediaRecordReferenced(rec: MediaCacheRecord, refs: Set<string>): boolean {
  if (refs.has(rec.mediaId)) return true;
  if (refs.has(toIdbMediaRef(rec.mediaId))) return true;
  if (rec.downloadURL && refs.has(rec.downloadURL)) return true;
  if (Array.isArray(rec.aliases)) {
    for (const a of rec.aliases) {
      if (refs.has(a) || refs.has(toIdbMediaRef(a)) || refs.has(`idb-img:${a}`)) return true;
    }
  }
  return false;
}

async function getAllMediaRecords(db: IDBDatabase): Promise<MediaCacheRecord[]> {
  if (!db.objectStoreNames.contains(MEDIA_STORE)) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, "readonly");
      const req = tx.objectStore(MEDIA_STORE).getAll();
      req.onsuccess = () => resolve((req.result as MediaCacheRecord[]) || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/**
 * TASK 5 — Caps `media_cache` at 100 entries OR 50 MB (whichever comes first),
 * evicting oldest-first and NEVER evicting an item referenced by a saved session.
 */
export async function enforceMediaCacheLimit(
  maxEntries?: number,
  maxBytes?: number
): Promise<{ deletedCount: number; freedBytes: number; protectedSkippedCount: number; expiredRemoved: number }> {
  let deletedCount = 0;
  let freedBytes = 0;
  let protectedSkippedCount = 0;
  let expiredRemoved = 0;

  try {
    const baseLimits = getMediaCacheLimits();
    const effectiveLimits: MediaCacheLimitsConfig = sanitizeLimitsConfig({
      ...baseLimits,
      maxEntries: maxEntries ?? baseLimits.maxEntries,
      maxBytes: maxBytes ?? baseLimits.maxBytes,
    });
    const db = await getDB();
    const [records, refs] = await Promise.all([
      getAllMediaRecords(db),
      collectReferencedMediaKeys(db),
    ]);

    const evictable = records.map((rec) => ({
      mediaId: rec.mediaId,
      size: getMediaRecordSize(rec),
      mediaKind: rec.mediaKind || classifyMediaKind(rec.mimeType || rec.blob?.type),
      syncStatus: rec.syncStatus,
      downloadURL: rec.downloadURL,
      temporary: rec.temporary,
      expiresAt: rec.expiresAt,
      lastAccessedAt: rec.lastAccessedAt || rec.cachedAt || 0,
      cachedAt: rec.cachedAt || 0,
      isReferenced: isMediaRecordReferenced(rec, refs),
    }));

    const selection = selectEvictionCandidates(evictable, effectiveLimits, Date.now());
    protectedSkippedCount = selection.protectedSkipped;
    expiredRemoved = selection.expiredRemoved;

    if (selection.toDelete.length > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        for (const item of selection.toDelete) {
          store.delete(item.mediaId);
          revokeCachedObjectUrls(item.mediaId);
          deletedCount++;
          freedBytes += item.size;
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      invalidateBrowserStorageAuditCache();
    }
  } catch (err) {
    console.warn("[IndexedDB] Eviction limit notice:", err);
  }

  return { deletedCount, freedBytes, protectedSkippedCount, expiredRemoved };
}

/**
 * Deduplicates `media_cache` by actual Blob SHA-256 content hash, merging aliases and
 * stripping any base64 strings from `downloadURL`. Never drops a referenced asset.
 */
async function deduplicateMediaStoreInternal(
  db: IDBDatabase
): Promise<{ duplicatesRemoved: number; freedBytes: number }> {
  const records = await getAllMediaRecords(db);
  const byHash = new Map<string, MediaCacheRecord>();
  const toDeleteKeys: string[] = [];
  const toPut: MediaCacheRecord[] = [];
  let duplicatesRemoved = 0;
  let freedBytes = 0;

  for (const rec of records) {
    if (!rec || !(rec.blob instanceof Blob)) {
      if (rec?.mediaId) {
        toDeleteKeys.push(rec.mediaId);
        duplicatesRemoved++;
        freedBytes += getMediaRecordSize(rec);
      }
      continue;
    }

    const hashKey = rec.mediaId.startsWith("sha256:")
      ? rec.mediaId
      : await computeContentHashKey(rec.blob);

    const cleanUrl = sanitizeDownloadUrlForStore(rec.downloadURL);
    const hadDataUrl = Boolean(rec.downloadURL && rec.downloadURL.startsWith("data:"));
    const selfAlias = rec.mediaId !== hashKey ? rec.mediaId : undefined;

    const existing = byHash.get(hashKey);
    if (!existing) {
      const merged: MediaCacheRecord = {
        ...rec,
        mediaId: hashKey,
        downloadURL: cleanUrl,
        size: rec.blob.size,
        aliases: addAliasToRecord(rec.aliases, selfAlias),
        lastAccessedAt: rec.lastAccessedAt || rec.cachedAt || Date.now(),
      };
      byHash.set(hashKey, merged);

      if (rec.mediaId !== hashKey) {
        toDeleteKeys.push(rec.mediaId);
        toPut.push(merged);
      } else if (hadDataUrl) {
        freedBytes += rec.downloadURL.length;
        toPut.push(merged);
      }
    } else {
      // Duplicate! Merge aliases + metadata into the single surviving canonical record
      const aliasSet = new Set<string>(existing.aliases || []);
      if (selfAlias) aliasSet.add(selfAlias);
      (rec.aliases || []).forEach((a) => aliasSet.add(a));
      existing.aliases = Array.from(aliasSet);
      if (!existing.downloadURL && cleanUrl) existing.downloadURL = cleanUrl;
      if (!existing.thumbnailBlob && rec.thumbnailBlob instanceof Blob) existing.thumbnailBlob = rec.thumbnailBlob;
      if (!existing.prompt && rec.prompt) existing.prompt = rec.prompt;
      existing.cachedAt = Math.min(existing.cachedAt || Date.now(), rec.cachedAt || Date.now());
      existing.lastAccessedAt = Math.max(existing.lastAccessedAt || 0, rec.lastAccessedAt || 0);

      toPut.push(existing);
      toDeleteKeys.push(rec.mediaId);
      duplicatesRemoved++;
      freedBytes += getMediaRecordSize(rec);
      revokeCachedObjectUrls(rec.mediaId);
    }
  }

  if (toPut.length > 0 || toDeleteKeys.length > 0) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        for (const rec of toPut) store.put(rec);
        for (const key of toDeleteKeys) store.delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return { duplicatesRemoved, freedBytes };
}

/**
 * Migrates legacy `images_cache` base64 records into `media_cache` as deduplicated WebP Blobs.
 * Deletes an `images_cache` record ONLY after its Blob copy is verified in `media_cache`
 * OR when it is provably unreferenced by every saved session.
 */
async function migrateLegacyImagesStore(
  db: IDBDatabase,
  refs: Set<string>,
  options: { dropUnreferenced?: boolean } = {}
): Promise<{ migrated: number; deleted: number; freedBytes: number }> {
  if (!db.objectStoreNames.contains(IMAGES_STORE)) {
    return { migrated: 0, deleted: 0, freedBytes: 0 };
  }

  const legacyRows = await new Promise<any[]>((resolve) => {
    try {
      const tx = db.transaction(IMAGES_STORE, "readonly");
      const req = tx.objectStore(IMAGES_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  let migrated = 0;
  let deleted = 0;
  let freedBytes = 0;
  const deleteIds: string[] = [];

  for (const row of legacyRows) {
    if (!row?.id) continue;
    const isRef = refs.has(row.id) || refs.has(`idb-img:${row.id}`) || refs.has(`idb-media:${row.id}`);
    const dataUrl = typeof row.dataUrl === "string" ? row.dataUrl : "";
    const rowBytes = dataUrl.length + (row.blob instanceof Blob ? row.blob.size : 0);

    if (!isRef && options.dropUnreferenced) {
      deleteIds.push(row.id);
      deleted++;
      freedBytes += rowBytes;
      continue;
    }

    if (dataUrl && dataUrl.startsWith("data:")) {
      try {
        const stored = await storeDataUrlInMediaCache(dataUrl, {
          alias: row.id,
          prompt: row.prompt,
        });
        if (stored.mediaId) {
          // Verify record is safely present in media_cache before deleting legacy copy
          const verified = await new Promise<boolean>((resolve) => {
            try {
              const tx = db.transaction(MEDIA_STORE, "readonly");
              const req = tx.objectStore(MEDIA_STORE).get(stored.mediaId);
              req.onsuccess = () => resolve(Boolean(req.result?.blob));
              req.onerror = () => resolve(false);
            } catch {
              resolve(false);
            }
          });
          if (verified) {
            migrated++;
            deleteIds.push(row.id);
            deleted++;
            freedBytes += Math.max(0, rowBytes - (stored.reused ? 0 : stored.size));
          } else {
            recordTrackedError(trackedMigrationErrors, `Legacy image ${row.id} kept (verification failed)`);
          }
        }
      } catch (err: any) {
        recordTrackedError(trackedMigrationErrors, `Legacy image ${row.id} migration failed: ${err?.message || String(err)}`);
      }
    } else if (row.blob instanceof Blob) {
      try {
        const stored = await cacheMediaBlobDeduped(row.blob, {
          alias: row.id,
          prompt: row.prompt,
          mimeType: row.blob.type || "image/webp",
          skipEviction: true,
        });
        if (stored.mediaId && !stored.error) {
          migrated++;
          deleteIds.push(row.id);
          deleted++;
          freedBytes += Math.max(0, rowBytes - (stored.reused ? 0 : stored.size));
        } else {
          recordTrackedError(trackedMigrationErrors, `Legacy blob ${row.id} kept: ${stored.error || "write failed"}`);
        }
      } catch (err: any) {
        recordTrackedError(trackedMigrationErrors, `Legacy blob ${row.id} migration failed: ${err?.message || String(err)}`);
      }
    } else if (options.dropUnreferenced || !dataUrl) {
      deleteIds.push(row.id);
      deleted++;
      freedBytes += rowBytes;
    }
  }

  if (deleteIds.length > 0) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IMAGES_STORE, "readwrite");
        const store = tx.objectStore(IMAGES_STORE);
        for (const id of deleteIds) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return { migrated, deleted, freedBytes };
}

/**
 * Deletes obsolete/redundant runtime Cache Storage buckets (like `adi-images-cache`,
 * `adi-media-cache`, old `adi-runtime-*`) while preserving active Workbox precache
 * and font caches so offline boot keeps working.
 */
async function clearRedundantCacheStorage(): Promise<{
  entriesRemoved: number;
  freedBytes: number;
  cachesRemoved: number;
}> {
  let entriesRemoved = 0;
  let freedBytes = 0;
  let cachesRemoved = 0;
  if (typeof caches === "undefined") return { entriesRemoved, freedBytes, cachesRemoved };

  try {
    const names = await caches.keys();
    for (const name of names) {
      if (!isObsoleteCacheName(name)) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      for (const req of keys) {
        try {
          const resp = await cache.match(req);
          if (resp && resp.type !== "opaque") {
            const len = Number(resp.headers.get("content-length") || 0);
            if (len > 0) freedBytes += len;
            else freedBytes += (await resp.clone().blob()).size;
          }
        } catch {}
        entriesRemoved++;
      }
      const deleted = await caches.delete(name);
      if (deleted) cachesRemoved++;
    }
  } catch {}

  return { entriesRemoved, freedBytes, cachesRemoved };
}

/**
 * Full "Clean Cache" implementation:
 * Removes duplicate records, unreferenced synced media, expired temporary entries,
 * verified legacy `images_cache` copies, and obsolete Cache Storage buckets while
 * NEVER deleting session-referenced, unsynced, failed-upload, or local-only media.
 */
export async function runFullCacheCleanup(
  maxAgeDays: number = DEFAULT_CACHE_MAX_AGE_DAYS
): Promise<CacheCleanupResult> {
  const beforeAudit = await auditBrowserStorage("Pre-Cleanup", { logToConsole: false });
  const before = await getIndexedDbMediaUsage();
  const db = await getDB();
  const refs = await collectReferencedMediaKeys(db);

  const legacyRes = await migrateLegacyImagesStore(db, refs, { dropUnreferenced: true });
  const dedupRes = await deduplicateMediaStoreInternal(db);
  const downscaleRes = await downscaleOversizedMediaBlobs(db);

  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const records = await getAllMediaRecords(db);
  let unreferencedRemoved = 0;
  let expiredRemoved = 0;
  let protectedSkippedCount = 0;
  let prunedBytes = 0;
  const toDelete: string[] = [];

  for (const rec of records) {
    const referenced = isMediaRecordReferenced(rec, refs);
    const protectedRec = isCacheRecordProtected({
      mediaId: rec.mediaId,
      size: getMediaRecordSize(rec),
      mediaKind: rec.mediaKind || classifyMediaKind(rec.mimeType || rec.blob?.type),
      syncStatus: rec.syncStatus,
      downloadURL: rec.downloadURL,
      temporary: rec.temporary,
      expiresAt: rec.expiresAt,
      lastAccessedAt: rec.lastAccessedAt || rec.cachedAt || 0,
      cachedAt: rec.cachedAt || 0,
      isReferenced: referenced,
    });
    if (protectedRec) {
      protectedSkippedCount++;
      continue;
    }
    const ts = rec.lastAccessedAt || rec.cachedAt || 0;
    const isExpired =
      (typeof rec.expiresAt === "number" && rec.expiresAt > 0 && rec.expiresAt <= Date.now()) ||
      ts < cutoff;
    if (isExpired) {
      expiredRemoved++;
    } else {
      unreferencedRemoved++;
    }
    prunedBytes += getMediaRecordSize(rec);
    toDelete.push(rec.mediaId);
    revokeCachedObjectUrls(rec.mediaId);
  }

  if (toDelete.length > 0) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        for (const id of toDelete) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  const evictRes = await enforceMediaCacheLimit();
  const swRes = await clearRedundantCacheStorage();

  invalidateBrowserStorageAuditCache();
  const after = await getIndexedDbMediaUsage();
  const afterAudit = await auditBrowserStorage("Post-Cleanup", { logToConsole: false });

  const idbFreed = Math.max(
    before.bytes - after.bytes,
    legacyRes.freedBytes + dedupRes.freedBytes + downscaleRes.freedBytes + prunedBytes + evictRes.freedBytes
  );
  const totalFreed = idbFreed + swRes.freedBytes;
  const beforeBrowserBytes = beforeAudit?.effectiveBrowserTotalBytes ?? before.totalIdbBytes;
  const afterBrowserBytes = afterAudit?.effectiveBrowserTotalBytes ?? after.totalIdbBytes;
  const totalBrowserFreedBytes = Math.max(totalFreed, beforeBrowserBytes - afterBrowserBytes);

  return {
    deletedCount:
      legacyRes.deleted +
      dedupRes.duplicatesRemoved +
      unreferencedRemoved +
      expiredRemoved +
      evictRes.deletedCount +
      swRes.entriesRemoved,
    freedBytes: totalFreed,
    duplicatesRemoved: dedupRes.duplicatesRemoved,
    unreferencedRemoved,
    expiredRemoved: expiredRemoved + evictRes.expiredRemoved,
    legacyImagesRemoved: legacyRes.deleted,
    cacheStorageEntriesRemoved: swRes.entriesRemoved,
    cacheStorageFreedBytes: swRes.freedBytes,
    obsoleteCachesRemoved: swRes.cachesRemoved,
    protectedSkippedCount,
    migrationErrors: [...trackedMigrationErrors],
    beforeBytes: before.bytes,
    afterBytes: after.bytes,
    beforeBrowserBytes,
    afterBrowserBytes,
    totalBrowserFreedBytes,
  };
}

/**
 * Looks up the real MIME type of a stored `media_cache` record by key, URL, or alias.
 */
export async function getMediaRecordMimeType(idOrUrl: string): Promise<string | null> {
  if (!idOrUrl) return null;
  const cleanKey = extractMediaId(idOrUrl);
  try {
    const db = await getDB();
    return await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const store = tx.objectStore(MEDIA_STORE);
        const directReq = store.get(cleanKey);
        directReq.onsuccess = () => {
          const hit = directReq.result as MediaCacheRecord | undefined;
          if (hit?.mimeType || hit?.blob?.type) {
            resolve(hit.mimeType || hit.blob.type);
            return;
          }
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = (e) => {
            const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
            if (cursor) {
              const val = cursor.value as MediaCacheRecord;
              if (
                (Array.isArray(val.aliases) && (val.aliases.includes(cleanKey) || val.aliases.includes(idOrUrl))) ||
                val.downloadURL === idOrUrl
              ) {
                resolve(val.mimeType || val.blob?.type || null);
                return;
              }
              cursor.continue();
            } else {
              resolve(null);
            }
          };
          cursorReq.onerror = () => resolve(null);
        };
        directReq.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

/**
 * Re-encodes any oversized existing image Blobs (> 500 KB) already inside `media_cache`
 * down to <= 1600px WebP quality 0.82 (<= 500 KB), regenerates their 256px thumbnail,
 * and keeps every old ID/alias intact so ZERO existing chat or gallery references break.
 */
async function downscaleOversizedMediaBlobs(
  db: IDBDatabase
): Promise<{ downscaledCount: number; freedBytes: number }> {
  let downscaledCount = 0;
  let freedBytes = 0;
  if (typeof document === "undefined") return { downscaledCount, freedBytes };

  const records = await getAllMediaRecords(db);
  for (const rec of records) {
    if (!rec?.blob || !(rec.blob instanceof Blob)) continue;
    const mime = (rec.mimeType || rec.blob.type || "").toLowerCase();
    if (!mime.startsWith("image/") || mime.includes("svg")) continue;
    if (rec.blob.size <= DEFAULT_TARGET_MAX_BYTES) continue;

    try {
      const oldSize = getMediaRecordSize(rec);
      const opt = await downscaleImageToBlob(rec.blob, {
        maxEdge: DEFAULT_IMAGE_MAX_EDGE,
        quality: DEFAULT_IMAGE_QUALITY,
        targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      });
      if (opt.blob.size >= rec.blob.size) continue;

      const newHashKey = await computeContentHashKey(opt.blob);
      const newThumb = await createThumbnailBlob(opt.blob);
      const mergedAliases = new Set<string>(rec.aliases || []);
      if (rec.mediaId !== newHashKey) mergedAliases.add(rec.mediaId);

      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(MEDIA_STORE, "readwrite");
          const store = tx.objectStore(MEDIA_STORE);
          const getExisting = store.get(newHashKey);
          getExisting.onsuccess = () => {
            const existing = getExisting.result as MediaCacheRecord | undefined;
            if (existing) {
              const allAliases = new Set<string>(existing.aliases || []);
              mergedAliases.forEach((a) => allAliases.add(a));
              store.put({
                ...existing,
                aliases: Array.from(allAliases),
                downloadURL: existing.downloadURL || sanitizeDownloadUrlForStore(rec.downloadURL),
                thumbnailBlob: existing.thumbnailBlob || newThumb || null,
                lastAccessedAt: Math.max(existing.lastAccessedAt || 0, rec.lastAccessedAt || 0),
              });
            } else {
              store.put({
                ...rec,
                mediaId: newHashKey,
                blob: opt.blob,
                thumbnailBlob: newThumb || rec.thumbnailBlob || null,
                mimeType: opt.blob.type || "image/webp",
                size: opt.blob.size,
                width: opt.width || rec.width,
                height: opt.height || rec.height,
                downloadURL: sanitizeDownloadUrlForStore(rec.downloadURL),
                aliases: Array.from(mergedAliases),
              });
            }
            if (rec.mediaId !== newHashKey) {
              store.delete(rec.mediaId);
              revokeCachedObjectUrls(rec.mediaId);
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });

      const newSize = opt.blob.size + (newThumb?.size || 0);
      freedBytes += Math.max(0, oldSize - newSize);
      downscaledCount++;
    } catch {}
  }

  return { downscaledCount, freedBytes };
}

/**
 * TASK 7 — One-time migration guarded by `localStorage` flag `adi_storage_dedup_migrated_v1`.
 * Safely moves inline base64 out of `sessions`, migrates `images_cache` into `media_cache`
 * as deduplicated WebP Blobs, merges duplicates by SHA-256 hash, removes provably
 * unreferenced base64 duplicates, clears redundant `adi-images-cache`, and logs reclaimed MB.
 */
export async function runStorageDedupMigration(): Promise<{
  ran: boolean;
  beforeBytes: number;
  afterBytes: number;
  reclaimedBytes: number;
  duplicatesRemoved: number;
  sessionsCleaned: number;
  legacyMigrated: number;
  swFreedBytes: number;
} | null> {
  if (typeof window === "undefined") return null;
  try {
    if (localStorage.getItem(STORAGE_MIGRATION_FLAG) === "1") {
      return {
        ran: false,
        beforeBytes: 0,
        afterBytes: 0,
        reclaimedBytes: 0,
        duplicatesRemoved: 0,
        sessionsCleaned: 0,
        legacyMigrated: 0,
        swFreedBytes: 0,
      };
    }
  } catch {
    return null;
  }

  try {
    const db = await getDB();
    const beforeUsage = await getIndexedDbMediaUsage();
    const beforeTotal = beforeUsage.bytes + beforeUsage.sessionsStoreBytes;

    // Step A: Offload inline base64 from `sessions` into content-hashed Blobs in `media_cache`
    const allStoredSessions = await new Promise<StoredSession[]>((resolve) => {
      try {
        const tx = db.transaction(SESSIONS_STORE, "readonly");
        const req = tx.objectStore(SESSIONS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredSession[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    let sessionsCleaned = 0;
    for (const raw of allStoredSessions) {
      const asChat = deserializeSession(raw);
      const externalized = await externalizeSessionInlineMedia(asChat);
      if (externalized !== asChat) {
        const serialized = serializeSession(externalized, raw.userId);
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(SESSIONS_STORE, "readwrite");
            const req = tx.objectStore(SESSIONS_STORE).put(serialized);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
        sessionsCleaned++;
      }
    }

    // Recompute referenced keys AFTER offloading inline data URLs
    const refs = await collectReferencedMediaKeys(db);

    // Step B: Migrate `images_cache` base64 records into `media_cache`, then drop verified/unreferenced copies
    const legacyRes = await migrateLegacyImagesStore(db, refs, { dropUnreferenced: true });

    // Step C: Deduplicate `media_cache` by SHA-256 content hash & strip base64 from `downloadURL`
    const dedupRes = await deduplicateMediaStoreInternal(db);

    // Step C2: Downscale any pre-existing oversized image Blobs (> 500 KB) inside `media_cache`
    const downscaleRes = await downscaleOversizedMediaBlobs(db);

    // Step D: Drop redundant Cache Storage entries (adi-images-cache) while preserving workbox-precache-*
    const swRes = await clearRedundantCacheStorage();

    // Step E: Apply soft eviction cap (100 entries / 50 MB), never touching referenced items
    await enforceMediaCacheLimit();

    const afterUsage = await getIndexedDbMediaUsage();
    const afterTotal = afterUsage.bytes + afterUsage.sessionsStoreBytes;
    const reclaimedBytes = Math.max(0, beforeTotal - afterTotal) + swRes.freedBytes;

    localStorage.setItem(STORAGE_MIGRATION_FLAG, "1");

    console.info(
      `[AdiStorageMigration] Complete — Before: ${(beforeTotal / (1024 * 1024)).toFixed(2)} MB | After: ${(afterTotal / (1024 * 1024)).toFixed(2)} MB | Reclaimed: ${(reclaimedBytes / (1024 * 1024)).toFixed(2)} MB (sessions externalized: ${sessionsCleaned}, legacy migrated/pruned: ${legacyRes.migrated}/${legacyRes.deleted}, duplicates merged: ${dedupRes.duplicatesRemoved}, images downscaled: ${downscaleRes.downscaledCount}, SW cache cleared: ${(swRes.freedBytes / (1024 * 1024)).toFixed(2)} MB)`
    );

    if (import.meta.env.DEV) {
      await auditBrowserStorage("Post-Migration");
    }

    return {
      ran: true,
      beforeBytes: beforeTotal,
      afterBytes: afterTotal,
      reclaimedBytes,
      duplicatesRemoved: dedupRes.duplicatesRemoved,
      sessionsCleaned,
      legacyMigrated: legacyRes.migrated,
      swFreedBytes: swRes.freedBytes,
    };
  } catch (err) {
    console.warn("[AdiStorageMigration] Migration error (will retry next load):", err);
    return null;
  }
}
