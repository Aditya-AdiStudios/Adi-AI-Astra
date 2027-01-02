import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  DEFAULT_MEDIA_CACHE_LIMITS,
  classifyMediaKind,
  computeBrowserStorageBreakdown,
  isActiveCacheStorageName,
  isCacheRecordProtected,
  isObsoleteCacheName,
  sanitizeLimitsConfig,
  selectEvictionCandidates,
  type EvictableCacheRecord,
} from "../src/services/storageAuditCore.ts";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err?.message || err}`);
    failed++;
  }
}

console.log("Running Adi AI Storage Engineering Audit Tests...");

test("SHA-256 dedup yields identical key for identical media bytes", () => {
  const bytesA = Buffer.from("adi-media-test-payload-12345");
  const bytesB = Buffer.from("adi-media-test-payload-12345");
  const bytesC = Buffer.from("adi-media-test-payload-67890");
  const hashA = `sha256:${crypto.createHash("sha256").update(bytesA).digest("hex")}`;
  const hashB = `sha256:${crypto.createHash("sha256").update(bytesB).digest("hex")}`;
  const hashC = `sha256:${crypto.createHash("sha256").update(bytesC).digest("hex")}`;
  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashC);
});

test("classifyMediaKind separates image, video, audio, and other", () => {
  assert.equal(classifyMediaKind("image/webp"), "image");
  assert.equal(classifyMediaKind("IMAGE/PNG"), "image");
  assert.equal(classifyMediaKind("video/mp4"), "video");
  assert.equal(classifyMediaKind("audio/mpeg"), "audio");
  assert.equal(classifyMediaKind("application/pdf"), "other");
  assert.equal(classifyMediaKind(""), "other");
});

test("computeBrowserStorageBreakdown separates measured vs unattributed Chrome estimate", () => {
  const mb = 1024 * 1024;
  const out = computeBrowserStorageBreakdown({
    indexedDbTotalBytes: 4.1 * mb,
    cacheStorageTotalBytes: 12 * mb,
    localStorageBytes: 0.4 * mb,
    browserEstimateUsageBytes: 166 * mb,
    browserEstimateQuotaBytes: 1024 * mb,
  });
  assert.ok(Math.abs(out.measuredTotalBytes - 16.5 * mb) < 1024);
  assert.ok(Math.abs(out.otherEstimatedBytes - 149.5 * mb) < 1024);
  assert.equal(out.effectiveBrowserTotalBytes, 166 * mb);
  assert.equal(out.totalIsEstimate, true);
  assert.equal(out.percentOfQuota, 16);
});

test("computeBrowserStorageBreakdown handles browsers with zero estimate()", () => {
  const mb = 1024 * 1024;
  const out = computeBrowserStorageBreakdown({
    indexedDbTotalBytes: 10 * mb,
    cacheStorageTotalBytes: 5 * mb,
    localStorageBytes: 1 * mb,
    browserEstimateUsageBytes: 0,
    browserEstimateQuotaBytes: 0,
  });
  assert.equal(out.measuredTotalBytes, 16 * mb);
  assert.equal(out.otherEstimatedBytes, 0);
  assert.equal(out.effectiveBrowserTotalBytes, 16 * mb);
  assert.equal(out.totalIsEstimate, false);
  assert.equal(out.percentOfQuota, 0);
});

test("isCacheRecordProtected protects session refs, unsynced, failed, and local-only media", () => {
  const base: EvictableCacheRecord = {
    mediaId: "sha256:aaa",
    size: 1000,
    mediaKind: "image",
    syncStatus: "synced",
    downloadURL: "https://example.supabase.co/storage/v1/object/sign/adi-media/x.webp",
    temporary: false,
    lastAccessedAt: 100,
    cachedAt: 100,
    isReferenced: false,
  };
  assert.equal(isCacheRecordProtected(base), false);
  assert.equal(isCacheRecordProtected({ ...base, isReferenced: true }), true);
  assert.equal(isCacheRecordProtected({ ...base, syncStatus: "unsynced" }), true);
  assert.equal(isCacheRecordProtected({ ...base, syncStatus: "failed" }), true);
  assert.equal(isCacheRecordProtected({ ...base, syncStatus: "local_only" }), true);
  assert.equal(isCacheRecordProtected({ ...base, downloadURL: "" }), true);
  assert.equal(isCacheRecordProtected({ ...base, downloadURL: "", temporary: true }), false);
});

test("selectEvictionCandidates handles 150 images + videos + audio without touching protected records", () => {
  const now = Date.now();
  const records: EvictableCacheRecord[] = [];
  for (let i = 0; i < 150; i++) {
    records.push({
      mediaId: `sha256:img_${i}`,
      size: 400 * 1024,
      mediaKind: "image",
      syncStatus: i < 5 ? "unsynced" : i === 5 ? "failed" : i === 6 ? "local_only" : "synced",
      downloadURL: i < 7 ? "" : `https://cdn.example.com/img_${i}.webp`,
      temporary: false,
      lastAccessedAt: now - (150 - i) * 1000,
      cachedAt: now - (150 - i) * 1000,
      isReferenced: i === 7,
    });
  }
  for (let i = 0; i < 12; i++) {
    records.push({
      mediaId: `sha256:vid_${i}`,
      size: 2 * 1024 * 1024,
      mediaKind: "video",
      syncStatus: i === 0 ? "unsynced" : "synced",
      downloadURL: i === 0 ? "" : `https://cdn.example.com/vid_${i}.mp4`,
      temporary: false,
      lastAccessedAt: now - (12 - i) * 2000,
      cachedAt: now - (12 - i) * 2000,
      isReferenced: false,
    });
  }
  for (let i = 0; i < 5; i++) {
    records.push({
      mediaId: `sha256:aud_${i}`,
      size: 1024 * 1024,
      mediaKind: "audio",
      syncStatus: "synced",
      downloadURL: `https://cdn.example.com/aud_${i}.mp3`,
      temporary: false,
      lastAccessedAt: now - (5 - i) * 1500,
      cachedAt: now - (5 - i) * 1500,
      isReferenced: false,
    });
  }

  const selection = selectEvictionCandidates(records, DEFAULT_MEDIA_CACHE_LIMITS, now);
  const deletedIds = new Set(selection.toDelete.map((r) => r.mediaId));

  for (let i = 0; i <= 7; i++) {
    assert.equal(deletedIds.has(`sha256:img_${i}`), false, `protected img_${i} was evicted`);
  }
  assert.equal(deletedIds.has("sha256:vid_0"), false, "unsynced vid_0 was evicted");

  assert.ok(selection.remainingCount <= DEFAULT_MEDIA_CACHE_LIMITS.maxEntries);
  assert.ok(selection.remainingBytes <= DEFAULT_MEDIA_CACHE_LIMITS.maxBytes);
  assert.ok(selection.toDelete.length > 0);
});

test("selectEvictionCandidates expires temporary entries before evicting fresh synced media", () => {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const records: EvictableCacheRecord[] = [
    {
      mediaId: "sha256:temp_expired",
      size: 100 * 1024,
      mediaKind: "image",
      syncStatus: "synced",
      downloadURL: "",
      temporary: true,
      expiresAt: now - 1000,
      lastAccessedAt: now - 20 * day,
      cachedAt: now - 20 * day,
      isReferenced: false,
    },
    {
      mediaId: "sha256:fresh_synced",
      size: 100 * 1024,
      mediaKind: "image",
      syncStatus: "synced",
      downloadURL: "https://cdn.example.com/fresh.webp",
      temporary: false,
      lastAccessedAt: now - 1000,
      cachedAt: now - 1000,
      isReferenced: false,
    },
  ];
  const sel = selectEvictionCandidates(records, DEFAULT_MEDIA_CACHE_LIMITS, now);
  assert.equal(sel.expiredRemoved, 1);
  assert.deepEqual(
    sel.toDelete.map((r) => r.mediaId),
    ["sha256:temp_expired"]
  );
});

test("Cache Storage classification preserves active Workbox caches and flags obsolete ones", () => {
  assert.equal(isActiveCacheStorageName("workbox-precache-v2-https://adi-ai-astra.vercel.app/"), true);
  assert.equal(isActiveCacheStorageName("google-fonts-webfonts"), true);
  assert.equal(isActiveCacheStorageName("adi-static-assets"), true);
  assert.equal(isObsoleteCacheName("workbox-precache-v2-https://adi-ai-astra.vercel.app/"), false);
  assert.equal(isObsoleteCacheName("adi-images-cache"), true);
  assert.equal(isObsoleteCacheName("adi-media-cache"), true);
  assert.equal(isObsoleteCacheName("adi-runtime-v1"), true);
});

test("sanitizeLimitsConfig clamps extreme or invalid user values safely", () => {
  const safe = sanitizeLimitsConfig({
    maxBytes: -50,
    maxEntries: 999999,
    tempMaxAgeDays: Number.NaN,
    perType: {
      image: { maxBytes: 999 * 1024 * 1024, maxEntries: 0 },
      video: { maxBytes: 1024, maxEntries: 10 },
      audio: { maxBytes: 5 * 1024 * 1024, maxEntries: 15 },
    },
  });
  assert.equal(safe.maxBytes, DEFAULT_MEDIA_CACHE_LIMITS.maxBytes);
  assert.equal(safe.maxEntries, 1000);
  assert.equal(safe.tempMaxAgeDays, DEFAULT_MEDIA_CACHE_LIMITS.tempMaxAgeDays);
  assert.equal(safe.perType.image.maxBytes, safe.maxBytes);
  assert.equal(safe.perType.video.maxBytes, 1024 * 1024);
});

test("auditBrowserStorage is no longer gated behind import.meta.env.DEV", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "src/services/indexedDBCache.ts"), "utf8");
  const fnIdx = src.indexOf("export async function auditBrowserStorage");
  assert.ok(fnIdx !== -1, "auditBrowserStorage not found");
  const snippet = src.slice(fnIdx, fnIdx + 600);
  assert.equal(snippet.includes("if (!import.meta.env.DEV"), false, "auditBrowserStorage is still DEV-only!");
});

test("storage-stats route never returns success:true with silent zeros on errors", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "src/server/routes/supabaseRoutes.ts"), "utf8");
  const routeIdx = src.indexOf('"/api/supabase/bridge/storage-stats"');
  assert.ok(routeIdx !== -1, "storage-stats route not found");
  const routeSlice = src.slice(routeIdx, src.indexOf('"/api/supabase/bridge/settings"', routeIdx));
  assert.ok(routeSlice.includes("res.status(503)"), "missing 503 when Supabase admin unconfigured");
  assert.ok(routeSlice.includes("res.status(401)"), "missing 401 when unauthenticated");
  assert.ok(routeSlice.includes("res.status(500)"), "missing 500 on query/runtime failure");
  assert.equal(routeSlice.includes("catch {\n      return res.json"), false);
});

test("vite.config.ts uses statuses: [200] for runtime caches to prevent opaque quota inflation", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "vite.config.ts"), "utf8");
  for (const name of ["puter-sdk-cache", "adi-static-assets", "adi-images-cache"]) {
    const idx = src.indexOf(`cacheName: '${name}'`);
    assert.ok(idx !== -1, `${name} not found in vite.config.ts`);
    const block = src.slice(idx, idx + 350);
    assert.ok(block.includes("statuses: [200]"), `${name} should use statuses: [200]`);
    assert.equal(block.includes("statuses: [0, 200]"), false, `${name} still caches opaque status 0`);
  }
});

test("storageManager.ts never conflates localStorage sessions with cloud DB counts", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "src/services/storageManager.ts"), "utf8");
  assert.equal(src.includes('localStorage.getItem("adi_chat_sessions_v1")'), false);
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
