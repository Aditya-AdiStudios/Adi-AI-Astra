import {
  computeContentHashKey,
  dataUrlToBlobFast,
  extractMediaId,
  isIdbMediaRef,
  SHA256_PREFIX,
} from "./mediaHash";
import { getCachedImage, getCachedMediaBlob } from "./indexedDBCache";
import { resolveApiUrl } from "../config/api";

const identityCache = new Map<string, Promise<string>>();

function normalizeUrlWithoutSignature(rawUrl: string): string {
  try {
    const noHash = rawUrl.split("#")[0];
    if (noHash.includes("sig=")) {
      const [base, query] = noHash.split("?");
      if (!query) return base;
      const params = new URLSearchParams(query);
      params.delete("sig");
      params.delete("token");
      const rest = params.toString();
      return rest ? `${base}?${rest}` : base;
    }
    return noHash;
  } catch {
    return rawUrl.split("?sig=")[0];
  }
}

async function computeIdentityForString(ref: string): Promise<string> {
  const trimmed = (ref || "").trim();
  if (!trimmed) return "empty";

  // 1. Already a canonical SHA-256 key
  if (trimmed.startsWith(SHA256_PREFIX)) {
    return trimmed;
  }

  // 2. idb-media:sha256:<hex> (fast zero-I/O path)
  if (trimmed.startsWith("idb-media:")) {
    const extracted = extractMediaId(trimmed);
    if (extracted.startsWith(SHA256_PREFIX)) {
      return extracted;
    }
    try {
      const cached = await getCachedMediaBlob(trimmed);
      if (cached?.blob) {
        return await computeContentHashKey(cached.blob);
      }
    } catch {}
    return `legacy:${extracted}`;
  }

  // 3. Legacy idb-img:<id>
  if (trimmed.startsWith("idb-img:")) {
    const rawId = extractMediaId(trimmed);
    try {
      const cached = await getCachedMediaBlob(trimmed);
      if (cached?.blob) {
        return await computeContentHashKey(cached.blob);
      }
    } catch {}
    try {
      const legacyDataUrl = await getCachedImage(rawId);
      if (legacyDataUrl && legacyDataUrl.startsWith("data:")) {
        return await computeContentHashKey(dataUrlToBlobFast(legacyDataUrl));
      }
    } catch {}
    return `legacy:${rawId}`;
  }

  // 4. Inline data URL
  if (trimmed.startsWith("data:")) {
    try {
      const blob = dataUrlToBlobFast(trimmed);
      if (blob.size > 0) {
        return await computeContentHashKey(blob);
      }
    } catch {}
    return `data-fallback:${trimmed.slice(0, 64)}:${trimmed.length}`;
  }

  // 5. In-memory blob: URL
  if (trimmed.startsWith("blob:")) {
    try {
      const res = await fetch(trimmed);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0) {
          return await computeContentHashKey(blob);
        }
      }
    } catch {}
    return `blob:${trimmed}`;
  }

  // 6. Relative /api/media/... URLs — check IndexedDB cache first, then fetch bytes
  if (trimmed.startsWith("/api/media/") || trimmed.startsWith("/api/files/")) {
    const normalized = normalizeUrlWithoutSignature(trimmed);
    try {
      const cached = await getCachedMediaBlob(trimmed);
      if (cached?.mediaId?.startsWith(SHA256_PREFIX)) return cached.mediaId;
      if (cached?.blob) return await computeContentHashKey(cached.blob);
    } catch {}
    try {
      const target = resolveApiUrl(trimmed);
      const res = await fetch(target);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0) {
          return await computeContentHashKey(blob);
        }
      }
    } catch {}
    return `url:${normalized}`;
  }

  // 7. Remote HTTP(S) URLs — check IndexedDB cache first, then fetch bytes
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    const normalized = normalizeUrlWithoutSignature(trimmed);
    try {
      const cached = await getCachedMediaBlob(trimmed);
      if (cached?.mediaId?.startsWith(SHA256_PREFIX)) return cached.mediaId;
      if (cached?.blob) return await computeContentHashKey(cached.blob);
    } catch {}
    try {
      const res = await fetch(trimmed);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0) {
          return await computeContentHashKey(blob);
        }
      }
    } catch {}
    return `url:${normalized}`;
  }

  // 8. Local static asset path (e.g. /Adi Studios logo.png)
  if (isIdbMediaRef(trimmed)) {
    return `legacy:${extractMediaId(trimmed)}`;
  }
  return `url:${normalizeUrlWithoutSignature(trimmed)}`;
}

/**
 * Resolves a stable canonical content-hash identity (`sha256:<hex>`) for any
 * media reference (data URL, idb-media:, idb-img:, /api/media/, https://, or Blob).
 * Results are cached in memory so each reference is computed only once.
 */
export async function resolveMediaIdentity(ref: string | Blob): Promise<string> {
  if (ref instanceof Blob) {
    return computeContentHashKey(ref);
  }
  const key = (ref || "").trim();
  if (!key) return "empty";

  // Normalize cache key for signed server URLs so rotating signatures still hit cache
  const cacheKey = key.startsWith("data:")
    ? `data:${key.length}:${key.slice(0, 64)}:${key.slice(-32)}`
    : normalizeUrlWithoutSignature(key);

  const existing = identityCache.get(cacheKey);
  if (existing) return existing;

  const promise = computeIdentityForString(key).catch(() => `url:${cacheKey}`);
  identityCache.set(cacheKey, promise);
  return promise;
}

/**
 * Clears the in-memory identity cache (mainly for testing).
 */
export function clearMediaIdentityCache(): void {
  identityCache.clear();
}

/**
 * Deduplicates an array of media reference strings by canonical content hash,
 * preserving first-seen order.
 */
export async function dedupeRefsByIdentity(
  refs: string[]
): Promise<{ kept: string[]; removedCount: number; identities: string[] }> {
  const seen = new Set<string>();
  const kept: string[] = [];
  const identities: string[] = [];
  let removedCount = 0;

  for (const ref of refs) {
    if (!ref) {
      removedCount += 1;
      continue;
    }
    const id = await resolveMediaIdentity(ref);
    if (seen.has(id)) {
      removedCount += 1;
      continue;
    }
    seen.add(id);
    kept.push(ref);
    identities.push(id);
  }

  return { kept, removedCount, identities };
}
