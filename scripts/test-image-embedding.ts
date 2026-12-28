import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { parseDocumentAst, parseImageLine } from "../src/lib/documentEngine/astParser";
import {
  bytesToDataUrl,
  inspectPdfBytes,
  inspectZipMediaEntries,
  isAllowedRemoteImageUrl,
  isFabricatedExternalUrl,
  readImageDimensionsFromBytes,
  sanitizeRefForLog,
  selectAssetsForUserRequest,
  type DocumentImageAsset,
} from "../src/lib/documentEngine/imageAssets";
import { generateAdiPdf } from "../src/lib/documentEngine/pdfRenderer";
import { generateAdiDocx } from "../src/lib/documentEngine/docxRenderer";
import { detectImageFormatBySignature, isHeicBytes } from "../src/utils/fileValidation";

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

/** Creates a valid, distinct PNG image buffer with a unique RGB gradient. */
function makeSolidPng(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = 1 + width * 3;
  const raw = new Uint8Array(rowStride * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowStride] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const idx = y * rowStride + 1 + x * 3;
      raw[idx] = (r + x) & 0xff;
      raw[idx + 1] = (g + y) & 0xff;
      raw[idx + 2] = (b + x + y) & 0xff;
    }
  }
  const idat = new Uint8Array(zlib.deflateSync(raw));
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", idat);
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const merged = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let off = 0;
  for (const part of [sig, c1, c2, c3]) {
    merged.set(part, off);
    off += part.length;
  }
  return merged;
}

function makeFakeJpegWithSof0(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9, // EOI
  ]);
}

function makeFakeHeicHeader(): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes[3] = 0x18;
  const ftyp = "ftypheic";
  for (let i = 0; i < ftyp.length; i++) bytes[4 + i] = ftyp.charCodeAt(i);
  return bytes;
}

async function run() {
  let passed = 0;
  let failed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    try {
      await fn();
      console.log(`PASS: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`FAIL: ${name} -> ${err?.message || err}`);
      failed++;
    }
  };

  const redPng = makeSolidPng(80, 60, 220, 40, 40);
  const bluePng = makeSolidPng(90, 60, 40, 90, 220);
  const greenPng = makeSolidPng(70, 70, 30, 180, 80);
  const goldPng = makeSolidPng(85, 55, 240, 190, 40);
  const purplePng = makeSolidPng(75, 65, 160, 50, 210);

  const moonAssets: DocumentImageAsset[] = [
    { id: "att-1", fileName: "moon1.png", url: bytesToDataUrl(redPng, "image/png"), bytes: redPng, mimeType: "image/png", caption: "First Moon Shot" },
    { id: "att-2", fileName: "moon2.png", url: bytesToDataUrl(bluePng, "image/png"), bytes: bluePng, mimeType: "image/png", caption: "Second Moon Shot" },
    { id: "att-3", fileName: "moon3.png", url: bytesToDataUrl(greenPng, "image/png"), bytes: greenPng, mimeType: "image/png", caption: "Third Moon Shot" },
  ];

  await test("1. parseImageLine parses standard markdown image with caption", () => {
    const parsed = parseImageLine('![Lunar Phase](attachment:1 "Full Moon")');
    assert.ok(parsed);
    assert.equal(parsed.alt, "Lunar Phase");
    assert.equal(parsed.src, "attachment:1");
    assert.equal(parsed.caption, "Full Moon");
    assert.equal(parsed.assetIndex, 1);
  });

  await test("2. parseImageLine repairs malformed bracketless !Alt (url) line", () => {
    const parsed = parseImageLine("!Moon Image 1 (https://files.oaiusercontent.com/file-1)");
    assert.ok(parsed);
    assert.equal(parsed.alt, "Moon Image 1");
    assert.equal(parsed.src, "https://files.oaiusercontent.com/file-1");
    assert.equal(parsed.assetIndex, 1);
  });

  await test("3. parseImageLine parses HTML <img> tags and [[image:N|Caption]] tokens", () => {
    const htmlImg = parseImageLine('<img src="attachment:2" alt="Moon Surface" />');
    assert.ok(htmlImg);
    assert.equal(htmlImg.assetIndex, 2);
    assert.equal(htmlImg.alt, "Moon Surface");

    const tokenImg = parseImageLine("[[image:3|Crescent Moon]]");
    assert.ok(tokenImg);
    assert.equal(tokenImg.assetIndex, 3);
    assert.equal(tokenImg.caption, "Crescent Moon");
  });

  await test("4. parseDocumentAst converts malformed image lines to image blocks (no literal text)", () => {
    const md = [
      "# Moon Report",
      "",
      "!Moon Image 1 (https://files.oaiusercontent.com/file-1)",
      "",
      "Description paragraph.",
    ].join("\n");
    const ast = parseDocumentAst(md);
    assert.equal(ast.blocks.some((b) => b.type === "image"), true);
    assert.equal(
      ast.blocks.some((b) => b.type === "paragraph" && JSON.stringify(b).includes("oaiusercontent")),
      false
    );
  });

  await test("5. Magic-byte detection identifies PNG, JPEG, and HEIC accurately", () => {
    assert.equal(detectImageFormatBySignature(redPng), "image/png");
    assert.equal(detectImageFormatBySignature(makeFakeJpegWithSof0(100, 80)), "image/jpeg");
    const heic = makeFakeHeicHeader();
    assert.equal(detectImageFormatBySignature(heic), "image/heic");
    assert.equal(isHeicBytes(heic), true);
  });

  await test("6. Pure binary dimension reader extracts PNG and JPEG dimensions accurately", () => {
    assert.deepEqual(readImageDimensionsFromBytes(redPng), { width: 80, height: 60 });
    assert.deepEqual(readImageDimensionsFromBytes(makeFakeJpegWithSof0(640, 480)), { width: 640, height: 480 });
  });

  await test("7. Security filters block fabricated/unsafe URLs and redact tokens", () => {
    assert.equal(isFabricatedExternalUrl("https://files.oaiusercontent.com/file-1"), true);
    assert.equal(isAllowedRemoteImageUrl("https://files.oaiusercontent.com/file-1"), false);
    assert.equal(isAllowedRemoteImageUrl("http://127.0.0.1/secret.png"), false);
    assert.equal(isAllowedRemoteImageUrl("javascript:alert(1)"), false);
    assert.equal(isAllowedRemoteImageUrl("https://example.org/photo.png"), true);
    const redacted = sanitizeRefForLog("https://storage.example.org/a.png?token=supersecret&sig=123");
    assert.ok(!redacted.includes("supersecret"));
    const dataRedacted = sanitizeRefForLog(bytesToDataUrl(redPng, "image/png"));
    assert.ok(dataRedacted.includes("redacted"));
  });

  await test("8. selectAssetsForUserRequest handles ordinal requests", () => {
    const selected = selectAssetsForUserRequest("Create a PDF using only the first and third photos", moonAssets);
    assert.equal(selected.length, 2);
    assert.equal(selected[0].fileName, "moon1.png");
    assert.equal(selected[1].fileName, "moon3.png");
  });

  await test("9. PDF embeds all 3 images mapped from malformed refs with real XObjects", async () => {
    const md = [
      "# Moon Observation",
      "!Moon Image 1 (https://files.oaiusercontent.com/file-1)",
      "!Moon Image 2 (https://files.oaiusercontent.com/file-2)",
      "!Moon Image 3 (https://files.oaiusercontent.com/file-3)",
    ].join("\n\n");
    const result = await generateAdiPdf(md, { title: "Moon PDF", images: moonAssets, strictImages: true });
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const info = inspectPdfBytes(bytes);
    assert.equal(info.validPdf, true);
    assert.ok(info.imageObjectCount >= 3, `Expected >= 3 PDF image XObjects, got ${info.imageObjectCount}`);
    assert.equal(result.imageDiagnostics?.embedded, 3);
    assert.equal(result.imageDiagnostics?.failed, 0);
  });

  await test("10. PDF auto-appends unreferenced uploaded images", async () => {
    const result = await generateAdiPdf("# Auto Append Test\n\nSummary text only.", {
      images: moonAssets,
      appendUnreferencedImages: true,
      strictImages: true,
    });
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const info = inspectPdfBytes(bytes);
    assert.equal(info.validPdf, true);
    assert.ok(info.imageObjectCount >= 3);
    assert.equal(result.imageDiagnostics?.autoAppended, 3);
  });

  await test("11. PDF handles multi-page pagination with 5 distinct images", async () => {
    const fiveAssets: DocumentImageAsset[] = [
      ...moonAssets,
      { id: "att-4", fileName: "gold.png", url: bytesToDataUrl(goldPng, "image/png"), bytes: goldPng, mimeType: "image/png" },
      { id: "att-5", fileName: "purple.png", url: bytesToDataUrl(purplePng, "image/png"), bytes: purplePng, mimeType: "image/png" },
    ];
    const md = fiveAssets.map((a, i) => `## Photo ${i + 1}\n\n![Photo ${i + 1}](attachment:${i + 1})`).join("\n\n");
    const result = await generateAdiPdf(md, { title: "Five Images", images: fiveAssets, strictImages: true });
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const info = inspectPdfBytes(bytes);
    assert.equal(info.validPdf, true);
    assert.ok(info.imageObjectCount >= 5, `Expected >= 5 PDF image XObjects, got ${info.imageObjectCount}`);
    assert.equal(result.imageDiagnostics?.embedded, 5);
  });

  await test("12. PDF strictImages throws honest error when requested image cannot resolve", async () => {
    await assert.rejects(
      () =>
        generateAdiPdf("# Broken\n\n![Missing](https://files.oaiusercontent.com/file-99)", {
          images: [],
          strictImages: true,
        }),
      /Failed to embed 1 of 1 requested image/i
    );
  });

  await test("13. DOCX embeds 3 distinct images into word/media/* entries", async () => {
    const md = [
      "# Moon Word Doc",
      "![First](attachment:1)",
      "![Second](attachment:2)",
      "![Third](attachment:3)",
    ].join("\n\n");
    const result = await generateAdiDocx(md, { title: "Moon DOCX", images: moonAssets, strictImages: true });
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const zipInfo = await inspectZipMediaEntries(bytes);
    assert.equal(zipInfo.validZip, true);
    assert.equal(zipInfo.mediaEntries.length, 3, `Expected 3 word/media entries, got ${zipInfo.mediaEntries.length}`);
    assert.equal(result.imageDiagnostics?.embedded, 3);
  });

  await test("14. DOCX strictImages throws honest error on unresolvable image", async () => {
    await assert.rejects(
      () =>
        generateAdiDocx("# Broken DOCX\n\n![Missing](https://files.oaiusercontent.com/file-42)", {
          images: [],
          strictImages: true,
        }),
      /Failed to embed 1 of 1 requested image/i
    );
  });

  await test("15. FilePreview modal renders via createPortal(modalNode, document.body) at z-[200]", () => {
    const src = fs.readFileSync("src/components/FilePreview.tsx", "utf8");
    assert.ok(src.includes("createPortal(modalNode, document.body)"), "Expected FilePreview to use createPortal");
    assert.ok(src.includes("z-[200]"), "Expected FilePreview overlay z-[200]");
  });

  console.log(`Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
