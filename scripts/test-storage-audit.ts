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
  mergeSessionPair,
  reconcileBucketWithMetadata,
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

test("storage-stats route enforces verifyFirebaseUser and never trusts req.query.userId", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "src/server/routes/supabaseRoutes.ts"), "utf8");
  const routeIdx = src.indexOf('router.get("/api/supabase/bridge/storage-stats"');
  assert.ok(routeIdx !== -1, "storage-stats route definition not found");
  const routeHeader = src.slice(routeIdx, routeIdx + 120);
  assert.ok(routeHeader.includes("verifyFirebaseUser"), "storage-stats must use verifyFirebaseUser middleware");
  const routeSlice = src.slice(routeIdx, src.indexOf('"/api/supabase/bridge/settings"', routeIdx));
  assert.equal(routeSlice.includes("req.query.userId"), false, "storage-stats must never trust req.query.userId");
  assert.ok(routeSlice.includes("req.verifiedUserId"), "storage-stats must derive userId from req.verifiedUserId");
  assert.ok(routeSlice.includes("listAllUserBucketObjects"), "storage-stats must list actual bucket objects");
  assert.ok(routeSlice.includes("reconcileBucketWithMetadata"), "storage-stats must reconcile bucket with metadata");
  assert.ok(routeSlice.includes(".range(from, from + PAGE_SIZE - 1)"), "storage-stats must paginate media_assets");
});

test("reconcileBucketWithMetadata detects missing metadata, orphaned objects, deleted objects, duplicates, and size mismatches", () => {
  const recon = reconcileBucketWithMetadata(
    [
      { path: "u1/a.webp", size: 1000 },
      { path: "u1/b.mp4", size: 5000 }, // size mismatch vs metadata (4000)
      { path: "u1/orphan.png", size: 2000 }, // missing metadata / orphan
      { path: "u1/a.webp", size: 1000 }, // duplicate listing entry ignored
    ],
    [
      { storage_path: "u1/a.webp", file_size: 1000 },
      { storage_path: "u1/a.webp", file_size: 1000 }, // duplicate row skipped
      { storage_path: "u1/b.mp4", file_size: 4000 },
      { storage_path: "u1/deleted.webp", file_size: 3000 }, // deleted from physical bucket
    ]
  );
  assert.equal(recon.actualBucketObjectCount, 3);
  assert.equal(recon.actualBucketBytes, 8000);
  assert.equal(recon.metadataCount, 3);
  assert.equal(recon.metadataBytes, 8000);
  assert.equal(recon.duplicateRowsSkipped, 1);
  assert.equal(recon.missingMetadataCount, 1);
  assert.deepEqual(recon.missingMetadataPaths, ["u1/orphan.png"]);
  assert.equal(recon.orphanedObjectCount, 1);
  assert.equal(recon.deletedObjectCount, 1);
  assert.deepEqual(recon.deletedObjectPaths, ["u1/deleted.webp"]);
  assert.equal(recon.sizeMismatchCount, 1);
  assert.equal(recon.sizeDeltaBytes, 0);
});

test("mergeSessionPair deduplicates stable message IDs and preserves unsynced local messages and media", () => {
  const t1 = Date.parse("2027-01-01T10:00:00Z");
  const t2 = Date.parse("2027-01-01T10:01:00Z");
  const t3 = Date.parse("2027-01-01T10:02:00Z");
  const local = {
    id: "sess_1",
    title: "Local Title",
    createdAt: new Date(t1),
    updatedAt: new Date(t3),
    messages: [
      { id: "m1", role: "user", content: "Hi", timestamp: new Date(t1), attachments: ["idb-media:sha256:abc"] },
      { id: "m2", role: "model", content: "Hello", timestamp: new Date(t2) },
      { id: "m3", role: "user", content: "Offline follow-up", timestamp: new Date(t3) },
    ],
  };
  const remote = {
    id: "sess_1",
    title: "Old Title",
    createdAt: new Date(t1),
    updatedAt: new Date(t2),
    messages: [
      { id: "m1", role: "user", content: "Hi", timestamp: new Date(t1), attachments: [] },
      { id: "m2", role: "model", content: "Hello", timestamp: new Date(t2), generatedImages: ["https://cdn/img.webp"] },
    ],
  };
  const merged = mergeSessionPair<any>(local, remote);
  assert.equal(merged.messages.length, 3);
  assert.equal(merged.title, "Local Title");
  assert.deepEqual(merged.messages[0].attachments, ["idb-media:sha256:abc"]);
  assert.deepEqual(merged.messages[1].generatedImages, ["https://cdn/img.webp"]);
  assert.equal(merged.messages[2].id, "m3");
});

test("storageManager and firebase eliminate stale localStorage Firebase token fallbacks", () => {
  const sm = fs.readFileSync(path.resolve(process.cwd(), "src/services/storageManager.ts"), "utf8");
  assert.equal(sm.includes("adi_firebase_token"), false, "storageManager still reads adi_firebase_token");
  assert.equal(sm.includes("?userId="), false, "storageManager still sends userId query param to storage-stats");
  assert.ok(sm.includes("getIdToken(forceRefresh)"), "storageManager must refresh expired tokens");
  const fb = fs.readFileSync(path.resolve(process.cwd(), "src/services/firebase.ts"), "utf8");
  assert.equal(fb.includes('"local-token"'), false, "firebase getLocalUser must not return fake local-token");
  assert.ok(fb.includes("adi_session_index_"), "firebase must store lightweight session index");
  assert.equal(fb.includes('localStorage.setItem("adi_latest_sessions"'), false, "duplicate adi_latest_sessions snapshot must be removed");
  const sec = fs.readFileSync(path.resolve(process.cwd(), "src/components/SecurityPrivacyView.tsx"), "utf8");
  assert.equal(sec.includes('localStorage.setItem("adi_firebase_token"'), false);
});

test("chatSync.ts makes Supabase primary and only falls back to Firestore when Supabase fails", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "src/services/chatSync.ts"), "utf8");
  assert.ok(src.includes("saveSessionToSupabase"), "chatSync must call Supabase first");
  assert.ok(src.includes("if (ok) {") && src.includes('"supabase"'), "chatSync must return after Supabase succeeds");
  assert.ok(src.includes("saveSessionToFirebase"), "chatSync must keep Firestore fallback");
  assert.ok(src.includes("flushPendingSessionSyncs"), "chatSync must support safe retry");
});

test("vercel.json is valid JSON with git.deploymentEnabled set to false", () => {
  const raw = fs.readFileSync(path.resolve(process.cwd(), "vercel.json"), "utf8");
  const parsed = JSON.parse(raw);
  assert.equal(parsed?.git?.deploymentEnabled, false);
  assert.ok(Array.isArray(parsed?.rewrites));
});

test("callSounds.ts uses pre-rendered AudioBuffers without per-play ConvolverNode overhead", () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), "src/utils/callSounds.ts"), "utf8");
  assert.ok(src.includes("buildChimeBuffer"), "callSounds must pre-render AudioBuffers");
  assert.ok(src.includes("createBufferSource"), "callSounds must play cached buffers immediately");
  assert.equal(src.includes("createConvolver"), false, "callSounds must not allocate ConvolverNode per play");
  assert.ok(src.includes("targetPeak: 0.88"), "callSounds start/end volume should be clearly boosted");
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
