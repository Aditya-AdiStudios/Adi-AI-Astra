import assert from 'node:assert/strict';
import JSZip from 'jszip';

import {
  getFormatSpec,
  inferMimeTypeFromRegistry,
  isBlockedExecutableExtension,
  listRegisteredFormats,
  registerFileFormat,
} from '../src/shared/fileFormatRegistry.js';
import { detectFileIntent } from '../src/shared/fileIntentDetector.js';
import {
  buildContentDisposition,
  inspectZipSafety,
  mintSignedDownloadToken,
  sanitizeSafeFilename,
  sanitizeSafeRelativePath,
  validateUploadedFile,
  verifySignedDownloadToken,
} from '../src/server/files/fileSecurityService.js';
import { buildProjectZipBuffer, validateSourceFileSyntax } from '../src/server/files/codeFileEngine.js';
import {
  annotatePdfFile,
  compressPdfFile,
  editUserFile,
  mergePdfFiles,
  splitPdfFile,
} from '../src/server/files/fileEditingService.js';
import {
  buildStructuredFilePreview,
  convertUserFile,
  deleteUserFile,
  generateDocumentFile,
  getUserFileRecord,
  renameUserFile,
} from '../src/server/files/fileIntelligenceEngine.js';
import { listFileVersions, recordFileVersion } from '../src/server/files/fileVersionService.js';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`PASS [${passed}]: ${name}`);
}

const TEST_USER = `test-universal-${Date.now()}`;
const OTHER_USER = `test-other-${Date.now()}`;

async function run() {
  // 1. Format registry & extensibility
  await test('Format registry supports 40+ formats and runtime registration', () => {
    const formats = listRegisteredFormats();
    assert.ok(formats.length >= 40, `Expected 40+ formats, got ${formats.length}`);
    assert.equal(getFormatSpec('docx')?.supportsCreate, true);
    assert.equal(getFormatSpec('doc')?.supportsCreate, false);
    assert.equal(
      inferMimeTypeFromRegistry('report.xlsx'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    assert.equal(isBlockedExecutableExtension('malware.exe'), true);
    assert.equal(isBlockedExecutableExtension('setup.sh'), false);

    registerFileFormat({
      ext: 'customfmt',
      label: 'Custom Test Format',
      category: 'other',
      mimeType: 'application/x-custom-test',
      previewKind: 'text',
      supportsCreate: true,
      supportsEdit: false,
      supportsUpload: true,
      isText: true,
    });
    assert.equal(getFormatSpec('customfmt')?.label, 'Custom Test Format');
  });

  // 2. Natural-language intent detector
  await test('Intent detector classifies creation, edit, convert, PDF, and project intents', () => {
    assert.equal(detectFileIntent('Create a professional PDF report about solar energy').intent, 'CREATE_FILE');
    assert.equal(detectFileIntent('Convert this DOCX file to PDF').intent, 'CONVERT_FILE');
    assert.equal(detectFileIntent('Merge these two PDF files together').intent, 'MERGE_FILES');
    assert.equal(detectFileIntent('Split report.pdf pages 1-2').intent, 'SPLIT_FILE');
    assert.equal(detectFileIntent('Compress my large PDF document').intent, 'COMPRESS_FILE');
    assert.equal(detectFileIntent('Build a multi-file React starter project zip').intent, 'GENERATE_PROJECT');
    assert.equal(detectFileIntent('Update the second slide of deck.pptx').intent, 'EDIT_FILE');
  });

  // 3. Styled PDF generation
  let pdfAId = '';
  let pdfBId = '';
  await test('Generates styled multi-page PDF with cover, TOC, and sections', async () => {
    const pdfA = await generateDocumentFile(TEST_USER, {
      format: 'pdf',
      filename: 'quarterly-report.pdf',
      title: 'Quarterly Performance Report',
      subtitle: 'Q4 Engineering & Product Summary',
      author: 'Adi AI',
      includeCoverPage: true,
      includeToc: true,
      includePageNumbers: true,
      bibliography: ['Internal Telemetry Review 2026'],
      content: [
        '# Executive Summary',
        'Revenue grew 28% year over year with strong retention.',
        '',
        '## Key Metrics',
        '| Metric | Q3 | Q4 |',
        '| --- | --- | --- |',
        '| Active Users | 12000 | 15400 |',
        '| Error Rate % | 0.4 | 0.18 |',
      ].join('\n'),
    });
    assert.ok(pdfA.size > 1000, 'PDF size should be substantial');
    pdfAId = pdfA.id;

    const pdfB = await generateDocumentFile(TEST_USER, {
      format: 'pdf',
      filename: 'appendix.pdf',
      title: 'Appendix Notes',
      content: 'Additional notes for appendix verification.',
    });
    pdfBId = pdfB.id;
  });

  // 4. Styled DOCX generation & preview
  let docxId = '';
  await test('Generates styled DOCX and builds rich HTML preview', async () => {
    const docx = await generateDocumentFile(TEST_USER, {
      format: 'docx',
      filename: 'proposal.docx',
      title: 'Cloud Migration Proposal',
      subtitle: 'Architecture & Timeline',
      includeCoverPage: true,
      content: [
        '# Goals',
        'Move workloads cleanly without downtime.',
        '',
        '## Phases',
        '- Phase 1: Audit',
        '- Phase 2: Staging',
        '- Phase 3: Production cutover',
        '',
        '> Note: All backups verified prior to cutover.',
        '',
        '```bash',
        'npm run build && npm test',
        '```',
      ].join('\n'),
    });
    assert.ok(docx.size > 1000);
    docxId = docx.id;

    const preview = await buildStructuredFilePreview(TEST_USER, docx.id);
    assert.equal(preview.kind, 'docx');
    assert.ok('html' in preview && typeof preview.html === 'string' && preview.html.includes('Cloud Migration Proposal'));
  });

  // 5. ExcelJS spreadsheet with live formula column totals
  let xlsxId = '';
  await test('Generates XLSX with styled headers, live formulas, and SUM totals on formula column', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const { resolveUserFilePath } = await import('../src/server/files/fileIntelligenceEngine.js');

    const xlsx = await generateDocumentFile(TEST_USER, {
      format: 'xlsx',
      filename: 'sales-sheet.xlsx',
      title: 'Sales Sheet',
      includeSummarySheet: true,
      sheets: [
        {
          name: 'Orders',
          headers: ['Item', 'Qty', 'Unit Price', 'Line Total'],
          rows: [
            ['Widget A', 2, 50, { formula: 'B2*C2' }],
            ['Widget B', 3, 40, { formula: 'B3*C3' }],
          ],
          includeTotalsRow: true,
        },
      ],
    });
    xlsxId = xlsx.id;

    const preview = await buildStructuredFilePreview(TEST_USER, xlsx.id);
    assert.equal(preview.kind, 'spreadsheet');
    if (preview.kind !== 'spreadsheet') throw new Error('Expected spreadsheet preview');
    assert.ok((preview.sheetCount || 0) >= 2, 'Expected Orders + Summary sheets');
    const ordersSheet = preview.sheets.find((s) => s.name === 'Orders');
    assert.ok(ordersSheet, 'Orders sheet must exist');
    assert.ok(ordersSheet.formulas >= 3, `Expected >= 3 formulas (row totals + SUM), got ${ordersSheet.formulas}`);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(resolveUserFilePath(TEST_USER, xlsx.relativePath));
    const ws = wb.getWorksheet('Orders')!;
    const d4Val = ws.getCell('D4').value as any;
    assert.equal(d4Val?.formula, 'SUM(D2:D3)');
  });

  // 6. Non-destructive XLSX edit + versioning
  await test('Edits XLSX non-destructively preserving original file and recording version history', async () => {
    const edited = await editUserFile(TEST_USER, xlsxId, {
      instruction: 'Add Widget C row',
      appendRows: [{ sheetName: 'Orders', rows: [['Widget C', 4, 25, { formula: 'B4*C4' }]] }],
    });
    assert.notEqual(edited.file.id, xlsxId, 'Edited file must be a new non-destructive record');
    const v = recordFileVersion(TEST_USER, {
      fileId: edited.file.id,
      parentFileId: xlsxId,
      filename: edited.file.filename,
      changeSummary: edited.summary,
    });
    assert.ok(v.versionNumber >= 1);
    const versions = listFileVersions(TEST_USER, edited.file.id);
    assert.ok(versions.length >= 1);
    assert.ok(getUserFileRecord(TEST_USER, xlsxId), 'Original file must remain untouched');
  });

  // 7. PowerPoint generation + speaker notes + slide edit
  await test('Generates PPTX with speaker notes and edits slide preserving other slides', async () => {
    const pptx = await generateDocumentFile(TEST_USER, {
      format: 'pptx',
      filename: 'launch-deck.pptx',
      title: 'Product Launch Deck',
      subtitle: '2026 Roadmap',
      slides: [
        { title: 'Overview', bullets: ['Fast onboarding', 'Global scale'], notes: 'Mention Q3 growth.' },
        { title: 'Next Steps', bullets: ['Beta rollout', 'Feedback loop'], notes: 'Invite questions.' },
      ],
    });
    const preview1 = await buildStructuredFilePreview(TEST_USER, pptx.id);
    assert.equal(preview1.kind, 'presentation');
    if (preview1.kind !== 'presentation') throw new Error('Expected presentation preview');
    assert.ok((preview1.slideCount || 0) >= 2);

    const edited = await editUserFile(TEST_USER, pptx.id, {
      instruction: 'Update slide 1 title',
      slideIndex: 1,
      newSlideTitle: 'Updated Overview Slide',
    });
    assert.notEqual(edited.file.id, pptx.id);
    const preview2 = await buildStructuredFilePreview(TEST_USER, edited.file.id);
    assert.equal(preview2.kind, 'presentation');
    if (preview2.kind !== 'presentation') throw new Error('Expected presentation preview');
    assert.equal(preview2.slideCount, preview1.slideCount);
  });

  // 8. Additional universal formats (ODT, ODS, ODP, EPUB, RTF, HTML, SRT, VTT)
  await test('Generates ODT, ODS, ODP, EPUB, RTF, HTML, SRT, and VTT files', async () => {
    const formats = ['odt', 'ods', 'odp', 'epub', 'rtf', 'html', 'srt', 'vtt'];
    for (const fmt of formats) {
      const rec = await generateDocumentFile(TEST_USER, {
        format: fmt,
        filename: `sample.${fmt}`,
        title: `Sample ${fmt.toUpperCase()}`,
        content: 'Hello universal file engine.',
        sheets: [{ name: 'Data', headers: ['Name', 'Score'], rows: [['Alice', 95]] }],
        slides: [{ title: 'Slide One', bullets: ['Point A'] }],
      });
      assert.ok(rec.size > 20, `Expected non-empty file for ${fmt}`);
    }
  });

  // 9. PDF merge, split, compress, annotate
  await test('PDF merge, split, compress, and annotate work end-to-end via pdf-lib', async () => {
    const merged = await mergePdfFiles(TEST_USER, [pdfAId, pdfBId], 'merged.pdf');
    assert.ok(merged.pageCount >= 2);

    const split = await splitPdfFile(TEST_USER, merged.file.id, '1-2');
    assert.equal(split.files.length, 1);

    const compressed = await compressPdfFile(TEST_USER, merged.file.id);
    assert.ok(compressed.file.size > 0);

    const annotated = await annotatePdfFile(TEST_USER, merged.file.id, {
      headerText: 'Adi AI Header',
      footerText: 'Confidential',
      watermarkText: 'DRAFT',
      addPageNumbers: true,
    });
    assert.equal(annotated.pageCount, merged.pageCount);
  });

  // 10. Conversions: DOCX -> PDF and MD -> HTML/XLSX
  await test('Converts DOCX to PDF and Markdown table to HTML and XLSX', async () => {
    const convertedPdf = await convertUserFile(TEST_USER, docxId, 'pdf');
    assert.equal(convertedPdf.ext, '.pdf');
    assert.ok(convertedPdf.size > 300);

    const md = await generateDocumentFile(TEST_USER, {
      format: 'md',
      filename: 'metrics.md',
      title: 'Metrics',
      content: '| Team | Score |\n| --- | --- |\n| Core | 98 |\n| Infra | 95 |\n',
    });
    const mdHtml = await convertUserFile(TEST_USER, md.id, 'html');
    assert.equal(mdHtml.ext, '.html');
    const mdXlsx = await convertUserFile(TEST_USER, md.id, 'xlsx');
    assert.equal(mdXlsx.ext, '.xlsx');
    assert.ok(mdXlsx.size > 1000);
  });

  // 11. Multi-file project ZIP + static syntax validation
  await test('Builds multi-file project ZIP with README and static syntax checks', async () => {
    const issues = validateSourceFileSyntax('bad.json', '{ invalid json');
    assert.ok(issues.length > 0, 'Expected syntax issue for broken JSON');

    const built = await buildProjectZipBuffer(
      'starter-app',
      [
        { path: 'src/index.ts', content: 'export const greet = (n: string) => `Hi ${n}`;' },
        { path: 'package.json', content: JSON.stringify({ name: 'starter-app', version: '1.0.0' }, null, 2) },
      ],
      { description: 'Starter test project', includeReadme: true }
    );

    assert.ok(built.fileCount >= 3);
    assert.ok(built.filePaths.some((p) => p.toLowerCase().endsWith('readme.md')));
    const zip = await JSZip.loadAsync(built.buffer);
    const safety = inspectZipSafety(zip, built.buffer.length);
    assert.ok(safety.entries.length >= 3);
  });

  // 12. Security safeguards (zip-slip, traversal, blocked executables, signed URLs, ownership, rename/delete)
  await test('Enforces path traversal, zip-slip, executable blocklist, signed token tamper, and user isolation', async () => {
    assert.throws(() => sanitizeSafeRelativePath('../etc/passwd'));
    assert.equal(sanitizeSafeFilename('../../secret?.txt'), 'secret_.txt');
    assert.throws(() => validateUploadedFile('payload.exe', 100));

    const badZip = new JSZip();
    badZip.file('../evil.txt', 'nope');
    const badZipBuf = await badZip.generateAsync({ type: 'nodebuffer' });
    assert.throws(() => inspectZipSafety(badZip, badZipBuf.length));

    const cd = buildContentDisposition('report Q4 (日本語).pdf', 'attachment');
    assert.ok(cd.includes("filename*=UTF-8''"));

    const { token } = mintSignedDownloadToken(TEST_USER, pdfAId, 60_000);
    assert.equal(verifySignedDownloadToken(token, pdfAId)?.uid, TEST_USER);
    assert.equal(verifySignedDownloadToken(token, 'wrong-file-id'), null);
    assert.equal(verifySignedDownloadToken(`${token}tampered`, pdfAId), null);

    // Ownership isolation
    assert.equal(getUserFileRecord(OTHER_USER, pdfAId), null);
    assert.equal(renameUserFile(OTHER_USER, pdfAId, 'hijack.pdf'), null);
    assert.equal(deleteUserFile(OTHER_USER, pdfAId), false);

    // Honest legacy binary rejection
    await assert.rejects(() =>
      generateDocumentFile(TEST_USER, { format: 'doc', filename: 'legacy.doc', content: 'old' })
    );
  });

  console.log(`\nALL ${passed} UNIVERSAL FILE TESTS PASSED.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
