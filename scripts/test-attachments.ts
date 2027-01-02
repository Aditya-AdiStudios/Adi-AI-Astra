import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";

import {
  normalizeMimeType,
  resolveFormatFromFilename,
  isBlockedExecutableExtension,
  isBlockedUploadExtension,
  detectDangerousBinarySignature,
  detectMimeBySignature,
  getFormatCapabilities,
} from "../src/shared/fileFormatRegistry";
import {
  sanitizeAttachmentFileName,
  validateFile,
  validateFileSignature,
} from "../src/utils/fileValidation";
import {
  matchMediaMetadata,
  isValidNonEmptyBase64,
  isPermanentAttachmentRef,
  registerOriginalBlob,
  bindUrlToOriginalBlob,
  getOriginalBlob,
  releaseOriginalBlob,
  computeBlobSha256Hex,
  resolveAttachmentForAI,
} from "../src/services/attachmentPipeline";
import {
  validateUploadedFile,
  inspectZipSafety,
  sanitizeSvgContent,
  sanitizeSvgContentStrict,
  checkUploadRateLimit,
  checkDistributedUploadRateLimit,
  recordUploadFailure,
  isUploadAbuseBlocked,
  acquireUploadSlot,
  releaseUploadSlot,
} from "../src/server/files/fileSecurityService";
import {
  appendUploadChunk,
  appendUploadChunkSafe,
  cancelUploadChunk,
  cleanupStaleUploadChunks,
  isDurableVaultStorage,
} from "../src/server/files/fileIntelligenceEngine";
import type { MediaMetadata } from "../src/types";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err?.message || err}`);
    failed++;
  }
}

async function main() {
  console.log("Running Adi AI attachment pipeline tests...\n");

  await test("Registry covers core images, video, audio, docs, archives, and code", () => {
    const sampleFiles = [
      "photo.jpg", "photo.jpeg", "art.png", "pic.webp", "anim.gif", "ios.heic", "ios2.heif",
      "scan.tiff", "bitmap.bmp", "fav.ico", "modern.avif",
      "clip.mp4", "clip.webm", "clip.mov", "clip.mkv", "clip.avi", "clip.m4v",
      "song.mp3", "voice.wav", "memo.m4a", "track.aac", "note.ogg", "hifi.flac", "opus.opus", "old.wma",
      "doc.pdf", "old.doc", "new.docx", "old.xls", "new.xlsx", "old.ppt", "new.pptx",
      "plain.txt", "data.csv", "readme.md", "cfg.json", "feed.xml", "page.html", "style.rtf",
      "writer.odt", "calc.ods", "impress.odp", "book.epub",
      "proj.zip", "arch.7z", "ball.tar", "comp.gz", "comp.tgz",
      "main.py", "app.js", "mod.ts", "view.tsx", "setup.sh", "db.sql", "conf.yaml", "meta.toml", "out.log",
    ];
    for (const f of sampleFiles) {
      const spec = resolveFormatFromFilename(f);
      assert.ok(spec.mimeType && spec.mimeType !== "", `Missing MIME for ${f}`);
      const caps = getFormatCapabilities(f, spec.mimeType);
      assert.equal(caps.supportsUpload, true, `Expected upload support for ${f}`);
    }
  });

  await test("MIME aliases normalize accurately", () => {
    assert.equal(normalizeMimeType("image/jpg"), "image/jpeg");
    assert.equal(normalizeMimeType("audio/mp3"), "audio/mpeg");
    assert.equal(normalizeMimeType("IMAGE/JPEG; charset=utf-8"), "image/jpeg");
    assert.equal(normalizeMimeType(""), "application/octet-stream");
  });

  await test("Executable blocking blocks dangerous extensions and preserves read-only .sh", () => {
    for (const bad of ["evil.exe", "lib.dll", "run.bat", "script.cmd", "hack.ps1", "app.jar"]) {
      assert.equal(isBlockedUploadExtension(bad), true, `${bad} must be blocked`);
    }
    assert.equal(isBlockedExecutableExtension("malware.exe"), true);
    assert.equal(isBlockedExecutableExtension("setup.sh"), false);
    assert.equal(isBlockedUploadExtension("setup.sh"), false);
  });

  await test("Magic-byte detection identifies images/PDF/ZIP and catches disguised executables", () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(detectMimeBySignature(pngBytes), "image/png");
    assert.equal(detectDangerousBinarySignature(pngBytes), null);

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    assert.equal(detectMimeBySignature(pdfBytes), "application/pdf");

    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    assert.equal(detectMimeBySignature(zipBytes), "application/zip");

    const peBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    assert.ok(detectDangerousBinarySignature(peBytes));

    const elfBytes = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
    assert.ok(detectDangerousBinarySignature(elfBytes));

    const machoBytes = new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01]);
    assert.ok(detectDangerousBinarySignature(machoBytes));
  });

  await test("validateFileSignature blocks disguised PE executable renamed to photo.png", async () => {
    const disguised = new Blob([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00])], {
      type: "image/png",
    });
    const res = await validateFileSignature(disguised, "photo.png");
    assert.equal(res.valid, false);

    const realPng = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {
      type: "image/png",
    });
    const okRes = await validateFileSignature(realPng, "photo.png");
    assert.equal(okRes.valid, true);
    assert.equal(okRes.detectedMime, "image/png");
  });

  await test("Filename sanitization removes traversal and control chars", () => {
    const cleaned = sanitizeAttachmentFileName("../../etc/passwd\0.txt");
    assert.ok(!cleaned.includes(".."));
    assert.ok(!cleaned.includes("/"));
    assert.ok(!cleaned.includes("\0"));
    assert.ok(cleaned.length > 0);
  });

  await test("validateFile enforces context limits and empty-file rejection", () => {
    const empty = new File([], "empty.txt", { type: "text/plain" });
    assert.equal(validateFile(empty, { context: "chat" }).valid, false);

    const good = new File(["hello"], "notes.txt", { type: "text/plain" });
    const res = validateFile(good, { context: "chat" });
    assert.equal(res.valid, true);
    assert.equal(res.normalizedMime, "text/plain");
  });

  await test("Server validateUploadedFile blocks spoofed binary and refines MIME", () => {
    const peBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    assert.throws(() => validateUploadedFile("chapter.pdf", peBuf.length, { buffer: peBuf }));

    const pdfBuf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
    const ok = validateUploadedFile("chapter.pdf", pdfBuf.length, { buffer: pdfBuf });
    assert.equal(ok.mimeType, "application/pdf");
  });

  await test("inspectZipSafety accepts valid ZIP and rejects traversal and deep nesting", async () => {
    const goodZip = new JSZip();
    goodZip.file("readme.txt", "hello world");
    goodZip.file("docs/notes.md", "# Title");
    const goodBuf = await goodZip.generateAsync({ type: "nodebuffer" });
    const loadedGood = await JSZip.loadAsync(goodBuf);
    const inspected = inspectZipSafety(loadedGood, goodBuf.length);
    assert.equal(inspected.entries.filter((e) => !e.dir).length, 2);

    const badZip = new JSZip();
    badZip.file("../escape.txt", "nope");
    const badBuf = await badZip.generateAsync({ type: "nodebuffer" });
    const loadedBad = await JSZip.loadAsync(badBuf);
    assert.throws(() => inspectZipSafety(loadedBad, badBuf.length));

    const deepZip = new JSZip();
    deepZip.file("a/b/c/d/e/f/g/h/i/j/k/l/m/n/o.txt", "too deep");
    const deepBuf = await deepZip.generateAsync({ type: "nodebuffer" });
    const loadedDeep = await JSZip.loadAsync(deepBuf);
    assert.throws(() => inspectZipSafety(loadedDeep, deepBuf.length, { maxDepth: 3 }));
  });

  await test("Chunked server upload handles multi-chunk finalize, size mismatch, cancel, and stale cleanup", () => {
    const testUser = `test_att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const prevRoot = process.env.ADI_FILES_DIR;
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "adi-att-test-"));
    process.env.ADI_FILES_DIR = tmpRoot;
    try {
      const part1 = Buffer.from("hello ");
      const part2 = Buffer.from("world!");
      const uploadId = "up_ok_1";
      const r1 = appendUploadChunk(testUser, uploadId, "sample.txt", part1, false, "text/plain");
      assert.equal(r1.bytesWritten, 6);
      assert.equal(r1.record, undefined);
      const r2 = appendUploadChunk(testUser, uploadId, "sample.txt", part2, true, "text/plain", { expectedSize: 12 });
      assert.equal(r2.bytesWritten, 12);
      assert.ok(r2.record?.id);

      // Disguised PE rejected on first chunk
      assert.throws(() =>
        appendUploadChunk(testUser, "up_pe_1", "fake.png", Buffer.from([0x4d, 0x5a, 0x90, 0x00]), false, "image/png")
      );

      // Integrity mismatch deletes partial file and throws
      assert.throws(() =>
        appendUploadChunk(testUser, "up_bad_size", "bad.txt", Buffer.from("abc"), true, "text/plain", { expectedSize: 999 })
      );

      // Cancel deletes partial file
      appendUploadChunk(testUser, "up_cancel", "cancel.txt", Buffer.from("partial"), false, "text/plain");
      assert.equal(cancelUploadChunk(testUser, "up_cancel", "cancel.txt"), true);
      assert.equal(cancelUploadChunk(testUser, "up_cancel", "cancel.txt"), false);

      // Stale cleanup removes expired .part files
      appendUploadChunk(testUser, "up_stale", "stale.txt", Buffer.from("old"), false, "text/plain");
      const cleaned = cleanupStaleUploadChunks(testUser, -1);
      assert.ok(cleaned >= 1);
    } finally {
      if (prevRoot === undefined) delete process.env.ADI_FILES_DIR;
      else process.env.ADI_FILES_DIR = prevRoot;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  await test("matchMediaMetadata matches accurately by URL/ID and ignores array order", () => {
    const items: MediaMetadata[] = [
      {
        mediaId: "m1",
        fileId: "file_alpha",
        type: "file",
        mimeType: "application/pdf",
        storagePath: "p1",
        downloadURL: "/api/files/file_alpha/download",
        fileName: "Chapter.pdf",
        size: 100,
        createdAt: 1,
      },
      {
        mediaId: "m2",
        fileId: "file_beta",
        type: "image",
        mimeType: "image/png",
        storagePath: "p2",
        downloadURL: "/api/files/file_beta/download",
        fileName: "photo.png",
        size: 200,
        createdAt: 2,
      },
    ];
    assert.equal(matchMediaMetadata("/api/files/file_beta/download", items)?.fileName, "photo.png");
    assert.equal(matchMediaMetadata("idb-media:m1", items)?.fileName, "Chapter.pdf");
    assert.equal(matchMediaMetadata("unmatched-url", items), undefined);
  });

  await test("Base64 & permanent ref validators reject empty payloads and blob:/local-att: URLs", () => {
    assert.equal(isValidNonEmptyBase64(""), false);
    assert.equal(isValidNonEmptyBase64("   "), false);
    assert.equal(isValidNonEmptyBase64("a"), false);
    assert.equal(isValidNonEmptyBase64(Buffer.from("hello").toString("base64")), true);

    assert.equal(isPermanentAttachmentRef("blob:https://example.com/123"), false);
    assert.equal(isPermanentAttachmentRef("local-att:abc-123"), false);
    assert.equal(isPermanentAttachmentRef("https://storage.example.com/file.pdf"), true);
    assert.equal(isPermanentAttachmentRef("/api/files/file_123/download"), true);
  });

  await test("Ephemeral blob registry keeps and binds local-att: references until released", () => {
    const id = "eph_test_1";
    const blob = new Blob(["test-bytes"], { type: "text/plain" });
    registerOriginalBlob(id, blob, { fileName: "note.txt", mimeType: "text/plain" });
    bindUrlToOriginalBlob(id, `local-att:${id}`);
    assert.equal(getOriginalBlob(`local-att:${id}`)?.fileName, "note.txt");
    releaseOriginalBlob(id);
    assert.equal(getOriginalBlob(`local-att:${id}`), null);
  });

  await test("Pure-Node XLSX and PDF creation/readback smoke test", async () => {
    // XLSX
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sales");
    ws.addRow(["Item", "Qty"]);
    ws.addRow(["Widget", 42]);
    const xlsxBuf = await wb.xlsx.writeBuffer();
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(xlsxBuf);
    assert.equal(wb2.getWorksheet("Sales")?.getRow(2).getCell(2).value, 42);

    // PDF
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([200, 200]);
    const pdfBytes = await pdfDoc.save();
    assert.equal(detectMimeBySignature(pdfBytes), "application/pdf");
    assert.ok(pdfBytes.length > 100);
  });

  await test("sanitizeSvgContent strips active scripts/handlers/foreignObject and keeps safe shapes", () => {
    const dirty = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject><div>hi</div></foreignObject><circle cx="10" cy="10" r="5" onerror="evil()" onclick='bad()' /><a href="javascript:alert(2)">link</a></svg>`;
    const clean = sanitizeSvgContent(dirty);
    assert.ok(!/<script/i.test(clean), "script tag must be removed");
    assert.ok(!/<foreignObject/i.test(clean), "foreignObject must be removed");
    assert.ok(!/onerror\s*=/i.test(clean), "onerror handler must be removed");
    assert.ok(!/onclick\s*=/i.test(clean), "onclick handler must be removed");
    assert.ok(!/javascript:/i.test(clean), "javascript: URI must be neutralized");
    assert.ok(clean.includes("<circle"), "safe SVG geometry must be preserved");
  });

  await test("checkUploadRateLimit allows requests within limit and blocks overflow", () => {
    const uid = `rate_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    assert.equal(checkUploadRateLimit(uid, 3).allowed, true);
    assert.equal(checkUploadRateLimit(uid, 3).allowed, true);
    assert.equal(checkUploadRateLimit(uid, 3).allowed, true);
    const blocked = checkUploadRateLimit(uid, 3);
    assert.equal(blocked.allowed, false);
    assert.ok((blocked.retryAfterSec ?? 0) > 0);
  });

  await test("computeBlobSha256Hex returns stable digest for identical bytes and differs on change", async () => {
    const a1 = await computeBlobSha256Hex(new Blob(["adi-attachment-bytes"], { type: "text/plain" }));
    const a2 = await computeBlobSha256Hex(new Blob(["adi-attachment-bytes"], { type: "text/plain" }));
    const b1 = await computeBlobSha256Hex(new Blob(["different-bytes"], { type: "text/plain" }));
    assert.ok(a1 && a1.length === 64);
    assert.equal(a1, a2);
    assert.notEqual(a1, b1);
  });

  await test("resolveAttachmentForAI handles Blob, data URL, local-att, empty, disguised PE, and remote callback", async () => {
    // 1. Valid Blob
    const validPngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const blobRes = await resolveAttachmentForAI(new Blob([validPngBytes], { type: "image/png" }), { fileName: "pic.png" });
    assert.equal(blobRes.ok, true);
    if (blobRes.ok) {
      assert.equal(blobRes.source, "blob");
      assert.equal(blobRes.mimeType, "image/png");
      assert.equal(isValidNonEmptyBase64(blobRes.data), true);
    }

    // 2. Empty Blob rejected
    const emptyBlobRes = await resolveAttachmentForAI(new Blob([], { type: "text/plain" }), { fileName: "empty.txt" });
    assert.equal(emptyBlobRes.ok, false);
    if (!emptyBlobRes.ok) assert.equal(emptyBlobRes.code, "empty");

    // 3. Valid data URL
    const textB64 = Buffer.from("hello from data url").toString("base64");
    const dataRes = await resolveAttachmentForAI(`data:text/plain;base64,${textB64}`, { fileName: "hi.txt" });
    assert.equal(dataRes.ok, true);
    if (dataRes.ok) assert.equal(dataRes.source, "data_url");

    // 4. Empty data URL rejected
    const emptyDataRes = await resolveAttachmentForAI("data:text/plain;base64,", { fileName: "empty.txt" });
    assert.equal(emptyDataRes.ok, false);
    if (!emptyDataRes.ok) assert.equal(emptyDataRes.code, "empty");

    // 5. Disguised PE in data URL blocked
    const peB64 = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]).toString("base64");
    const peRes = await resolveAttachmentForAI(`data:image/png;base64,${peB64}`, { fileName: "fake.png" });
    assert.equal(peRes.ok, false);
    if (!peRes.ok) assert.equal(peRes.code, "blocked_signature");

    // 6. Ephemeral local-att: reference resolved
    const ephId = `res_eph_${Date.now()}`;
    registerOriginalBlob(ephId, new Blob(["local-only-payload"], { type: "text/plain" }), { fileName: "local.txt", mimeType: "text/plain" });
    bindUrlToOriginalBlob(ephId, `local-att:${ephId}`);
    try {
      const ephRes = await resolveAttachmentForAI(`local-att:${ephId}`, { fileName: "local.txt" });
      assert.equal(ephRes.ok, true);
      if (ephRes.ok) assert.equal(ephRes.source, "ephemeral");
    } finally {
      releaseOriginalBlob(ephId);
    }

    // 7. Remote callback success & empty failure
    const remoteOk = await resolveAttachmentForAI("https://storage.example.com/signed.pdf", { fileName: "doc.pdf" }, {
      fetchBase64: async () => ({ mimeType: "application/pdf", data: Buffer.from("%PDF-1.7 test").toString("base64") }),
    });
    assert.equal(remoteOk.ok, true);
    if (remoteOk.ok) assert.equal(remoteOk.source, "remote");

    const remoteEmpty = await resolveAttachmentForAI("https://storage.example.com/missing.pdf", { fileName: "doc.pdf" }, {
      fetchBase64: async () => null,
    });
    assert.equal(remoteEmpty.ok, false);
    if (!remoteEmpty.ok) assert.equal(remoteEmpty.code, "unavailable");
  });

  await test("Strict SVG allowlist sanitizer rejects DOCTYPE/ENTITY/CDATA and strips active elements, external refs, and unsafe styles", () => {
    assert.throws(() => sanitizeSvgContentStrict(`<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>`));
    assert.throws(() => sanitizeSvgContentStrict(`<svg><![CDATA[<script>alert(1)</script>]]></svg>`));
    assert.throws(() => sanitizeSvgContentStrict(`<div>not an svg</div>`));

    const complex = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <script>evil()</script>
      <foreignObject><iframe src="https://evil.example"></iframe></foreignObject>
      <animate attributeName="x" from="0" to="10" dur="1s" />
      <rect x="0" y="0" width="50" height="50" fill="url(https://evil.example/x.svg#a)" style="fill: #00ff00; background-image: url(https://evil.example/bg.png); stroke: red" onclick="bad()" />
      <a href="https://phish.example"><text x="5" y="15">Hi</text></a>
      <use href="#local-shape" />
      <circle id="local-shape" cx="25" cy="25" r="10" fill="#123456" />
    </svg>`;
    const { safeSvg, removedElements, removedAttributes } = sanitizeSvgContentStrict(complex);
    assert.ok(!/<script/i.test(safeSvg));
    assert.ok(!/<foreignObject/i.test(safeSvg));
    assert.ok(!/<animate/i.test(safeSvg));
    assert.ok(!/onclick/i.test(safeSvg));
    assert.ok(!/evil\.example/i.test(safeSvg));
    assert.ok(!/phish\.example/i.test(safeSvg));
    assert.ok(safeSvg.includes('href="#local-shape"'), "internal fragment href must be preserved");
    assert.ok(safeSvg.includes("fill: #00ff00") || safeSvg.includes("fill:#00ff00"), "safe style fill preserved");
    assert.ok(safeSvg.includes("<circle"), "safe circle preserved");
    assert.ok(removedElements >= 3, `expected >= 3 removed elements, got ${removedElements}`);
    assert.ok(removedAttributes > 0, `expected > 0 removed attributes, got ${removedAttributes}`);
  });

  await test("Chunked upload enforces sequential ordering, missing-chunk check, ownership, SHA-256, SVG sanitization, and concurrency", async () => {
    const prevRoot = process.env.ADI_FILES_DIR;
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "adi-chunk-hard-"));
    process.env.ADI_FILES_DIR = tmpRoot;
    const userA = `chunk_a_${Date.now()}`;
    const userB = `chunk_b_${Date.now()}`;
    try {
      // Sequential index happy path + SHA-256 match
      const p0 = Buffer.from("Hello, ");
      const p1 = Buffer.from("Adi AI!");
      const fullSha = crypto.createHash("sha256").update(Buffer.concat([p0, p1])).digest("hex");
      const s0 = appendUploadChunk(userA, "seq_ok", "msg.txt", p0, false, "text/plain", { chunkIndex: 0, totalChunks: 2 });
      assert.equal(s0.nextChunkIndex, 1);

      // Duplicate chunk index rejected
      assert.throws(() =>
        appendUploadChunk(userA, "seq_ok", "msg.txt", p0, false, "text/plain", { chunkIndex: 0, totalChunks: 2 })
      );
      // Out-of-order chunk index rejected
      assert.throws(() =>
        appendUploadChunk(userA, "seq_ok", "msg.txt", p1, true, "text/plain", { chunkIndex: 5, totalChunks: 2 })
      );
      // Wrong-user ownership rejected
      assert.throws(() =>
        appendUploadChunk(userB, "seq_ok", "msg.txt", p1, true, "text/plain", { chunkIndex: 1, totalChunks: 2 })
      );

      // Finalize valid sequential upload
      const s1 = appendUploadChunk(userA, "seq_ok", "msg.txt", p1, true, "text/plain", {
        chunkIndex: 1,
        totalChunks: 2,
        expectedSize: 14,
        expectedSha256: fullSha,
      });
      assert.equal(s1.sha256, fullSha);
      assert.ok(s1.record?.id);

      // Missing chunk on early finalize rejected
      appendUploadChunk(userA, "seq_miss", "miss.txt", p0, false, "text/plain", { chunkIndex: 0, totalChunks: 3 });
      assert.throws(() =>
        appendUploadChunk(userA, "seq_miss", "miss.txt", p1, true, "text/plain", { chunkIndex: 1, totalChunks: 3 })
      );

      // SHA-256 mismatch rejected and cleaned up
      assert.throws(() =>
        appendUploadChunk(userA, "seq_sha", "sha.txt", Buffer.from("tampered"), true, "text/plain", {
          chunkIndex: 0,
          totalChunks: 1,
          expectedSha256: "0".repeat(64),
        })
      );

      // Chunked SVG finalize runs strict sanitizer
      const dirtySvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>`);
      const svgRes = appendUploadChunk(userA, "seq_svg", "icon.svg", dirtySvg, true, "image/svg+xml", {
        chunkIndex: 0,
        totalChunks: 1,
      });
      assert.ok(svgRes.record?.id);
      const savedSvgBytes = fs.readFileSync(path.join(tmpRoot, userA, svgRes.storagePath), "utf8");
      assert.ok(!/<script/i.test(savedSvgBytes), "chunked SVG must be sanitized on finalize");
      assert.ok(savedSvgBytes.includes("<circle"));

      // Concurrent safe wrapper executes sequentially without corrupting state
      const [c0, c1] = await Promise.all([
        appendUploadChunkSafe(userA, "seq_conc", "conc.txt", Buffer.from("AAA"), false, "text/plain", { chunkIndex: 0, totalChunks: 2 }),
        appendUploadChunkSafe(userA, "seq_conc", "conc.txt", Buffer.from("BBB"), true, "text/plain", { chunkIndex: 1, totalChunks: 2, expectedSize: 6 }),
      ]);
      assert.equal(c0.nextChunkIndex, 1);
      assert.equal(c1.bytesWritten, 6);
      assert.ok(c1.record?.id);
    } finally {
      if (prevRoot === undefined) delete process.env.ADI_FILES_DIR;
      else process.env.ADI_FILES_DIR = prevRoot;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  await test("isDurableVaultStorage honestly distinguishes explicit persistent dir from ephemeral tmpdir", () => {
    const prevFiles = process.env.ADI_FILES_DIR;
    const prevPersist = process.env.ADI_PERSISTENT_DATA_DIR;
    try {
      delete process.env.ADI_FILES_DIR;
      delete process.env.ADI_PERSISTENT_DATA_DIR;
      assert.equal(isDurableVaultStorage(), false);

      process.env.ADI_FILES_DIR = os.tmpdir();
      assert.equal(isDurableVaultStorage(), true);
    } finally {
      if (prevFiles === undefined) delete process.env.ADI_FILES_DIR;
      else process.env.ADI_FILES_DIR = prevFiles;
      if (prevPersist === undefined) delete process.env.ADI_PERSISTENT_DATA_DIR;
      else process.env.ADI_PERSISTENT_DATA_DIR = prevPersist;
    }
  });

  await test("Distributed rate limiter reports backend honestly, abuse throttling blocks repeated failures, and concurrency slots release", async () => {
    const uid = `dist_rl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const r1 = await checkDistributedUploadRateLimit(uid, "upload", 2);
    assert.equal(r1.allowed, true);
    assert.ok(r1.backend === "local_fallback" || r1.backend === "supabase");
    if (r1.backend === "local_fallback") assert.equal(r1.distributed, false);
    const r2 = await checkDistributedUploadRateLimit(uid, "upload", 2);
    assert.equal(r2.allowed, true);
    const r3 = await checkDistributedUploadRateLimit(uid, "upload", 2);
    assert.equal(r3.allowed, false);

    // Abuse throttling
    const badUid = `abuse_${Date.now()}`;
    assert.equal(isUploadAbuseBlocked(badUid, 3).blocked, false);
    recordUploadFailure(badUid);
    recordUploadFailure(badUid);
    recordUploadFailure(badUid);
    assert.equal(isUploadAbuseBlocked(badUid, 3).blocked, true);

    // Concurrency slot limit
    const slotUid = `slot_${Date.now()}`;
    assert.equal(acquireUploadSlot(slotUid, 2), true);
    assert.equal(acquireUploadSlot(slotUid, 2), true);
    assert.equal(acquireUploadSlot(slotUid, 2), false);
    releaseUploadSlot(slotUid);
    assert.equal(acquireUploadSlot(slotUid, 2), true);
    releaseUploadSlot(slotUid);
    releaseUploadSlot(slotUid);
  });

  await test("resolveAttachmentForAI enforces provider compatibility, blocks dangling refs, detects Supabase storagePath, and screens fetchBase64 bytes", async () => {
    // Gemini rejects raw image/svg+xml when enforceProviderMime is enabled
    const svgB64 = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64");
    const svgGemini = await resolveAttachmentForAI(
      `data:image/svg+xml;base64,${svgB64}`,
      { fileName: "logo.svg", mimeType: "image/svg+xml" },
      { provider: "gemini", enforceProviderMime: true }
    );
    assert.equal(svgGemini.ok, false);
    if (!svgGemini.ok) assert.equal(svgGemini.code, "unsupported_for_provider");

    // Dangling local-att: refused honestly
    const danglingLocal = await resolveAttachmentForAI("local-att:nonexistent_123", { fileName: "lost.pdf" });
    assert.equal(danglingLocal.ok, false);
    if (!danglingLocal.ok) assert.equal(danglingLocal.code, "unavailable");

    // Unresolved blob: without fetchBase64 refused honestly
    const danglingBlob = await resolveAttachmentForAI("blob:https://example.com/lost", { fileName: "lost.png" });
    assert.equal(danglingBlob.ok, false);
    if (!danglingBlob.ok) assert.equal(danglingBlob.code, "unavailable");

    // Bare Supabase storagePath reports source: "supabase"
    const supaRes = await resolveAttachmentForAI(
      "uid123/sha256_abc_photo.png",
      { fileName: "photo.png", mimeType: "image/png", storagePath: "uid123/sha256_abc_photo.png" },
      {
        provider: "gemini",
        enforceProviderMime: true,
        fetchBase64: async () => ({
          mimeType: "image/png",
          data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64"),
        }),
      }
    );
    assert.equal(supaRes.ok, true);
    if (supaRes.ok) {
      assert.equal(supaRes.source, "supabase");
      assert.equal(supaRes.storagePath, "uid123/sha256_abc_photo.png");
    }

    // Disguised PE returned by fetchBase64 is blocked
    const peRemote = await resolveAttachmentForAI(
      "https://storage.example.com/spoofed.png",
      { fileName: "spoofed.png" },
      {
        fetchBase64: async () => ({
          mimeType: "image/png",
          data: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]).toString("base64"),
        }),
      }
    );
    assert.equal(peRemote.ok, false);
    if (!peRemote.ok) assert.equal(peRemote.code, "blocked_signature");
  });

  await test("matchMediaMetadata prioritizes stable fileId/storagePath/contentHash over downloadURL", () => {
    const items: MediaMetadata[] = [
      {
        mediaId: "m_url",
        fileId: "file_url",
        type: "file",
        mimeType: "application/pdf",
        storagePath: "uid/other_path.pdf",
        downloadURL: "uid/target_path.pdf",
        fileName: "WrongByUrl.pdf",
        size: 100,
        createdAt: 1,
      },
      {
        mediaId: "m_path",
        fileId: "file_path",
        type: "file",
        mimeType: "application/pdf",
        storagePath: "uid/target_path.pdf",
        downloadURL: "https://example.com/signed-v2.pdf",
        fileName: "RightByStoragePath.pdf",
        size: 100,
        createdAt: 2,
      },
    ];
    assert.equal(matchMediaMetadata("uid/target_path.pdf", items)?.fileName, "RightByStoragePath.pdf");
    assert.equal(matchMediaMetadata("file_url", items)?.fileName, "WrongByUrl.pdf");
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
