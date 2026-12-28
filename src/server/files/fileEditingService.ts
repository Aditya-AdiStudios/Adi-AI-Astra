import fs from 'fs';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import {
  extractFullDocumentText,
  getUserFileRecord,
  readFilePaginated,
  resolveUserFilePath,
  saveUserFileBuffer,
  type StoredFileRecord,
} from './fileIntelligenceEngine.js';
import { renderStyledDocxBuffer, renderStyledPdfBuffer } from './documentRenderer.js';
import { editExistingPptxBuffer } from './presentationEngine.js';
import { editExistingXlsxBuffer, type SheetSpec } from './spreadsheetEngine.js';
import { sanitizeSafeFilename } from './fileSecurityService.js';

function parsePageRanges(rangeSpec: string, totalPages: number): number[][] {
  const raw = String(rangeSpec || '').trim();
  if (!raw) return Array.from({ length: totalPages }, (_, i) => [i]);
  const groups: number[][] = [];
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Math.max(1, Number(rangeMatch[1]));
      const end = Math.min(totalPages, Number(rangeMatch[2]));
      const indices: number[] = [];
      for (let p = start; p <= end; p++) indices.push(p - 1);
      if (indices.length > 0) groups.push(indices);
    } else if (/^\d+$/.test(token)) {
      const p = Number(token);
      if (p >= 1 && p <= totalPages) groups.push([p - 1]);
    }
  }
  if (groups.length === 0) throw new Error(`No valid pages found in range "${rangeSpec}" (PDF has ${totalPages} page(s)).`);
  return groups;
}

export async function mergePdfFiles(userId: string, fileIds: string[], outputFilename = 'merged-document.pdf'): Promise<{ file: StoredFileRecord; pageCount: number; sourceCount: number }> {
  if (!Array.isArray(fileIds) || fileIds.length < 2) throw new Error('At least two PDF files are required to merge.');
  const merged = await PDFDocument.create();
  let sourceCount = 0;
  for (const fid of fileIds) {
    const rec = getUserFileRecord(userId, fid);
    if (!rec) throw new Error(`File "${fid}" was not found or access is denied.`);
    if (rec.ext !== '.pdf' && rec.format !== 'pdf') throw new Error(`File "${rec.filename}" is not a PDF. Convert it to PDF first.`);
    const srcPdf = await PDFDocument.load(fs.readFileSync(resolveUserFilePath(userId, rec.relativePath)));
    const copied = await merged.copyPages(srcPdf, srcPdf.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
    sourceCount++;
  }
  merged.setTitle(sanitizeSafeFilename(outputFilename).replace(/\.pdf$/i, ''));
  merged.setProducer('Adi AI');
  const outBytes = await merged.save({ useObjectStreams: true });
  const safeName = sanitizeSafeFilename(outputFilename.toLowerCase().endsWith('.pdf') ? outputFilename : `${outputFilename}.pdf`);
  return { file: saveUserFileBuffer(userId, safeName, Buffer.from(outBytes), { mimeType: 'application/pdf' }), pageCount: merged.getPageCount(), sourceCount };
}

export async function splitPdfFile(userId: string, fileId: string, rangeSpec = ''): Promise<{ files: StoredFileRecord[]; originalPageCount: number }> {
  const rec = getUserFileRecord(userId, fileId);
  if (!rec) throw new Error('PDF file not found or access denied.');
  if (rec.ext !== '.pdf' && rec.format !== 'pdf') throw new Error(`File "${rec.filename}" is not a PDF.`);
  const srcPdf = await PDFDocument.load(fs.readFileSync(resolveUserFilePath(userId, rec.relativePath)));
  const totalPages = srcPdf.getPageCount();
  const groups = parsePageRanges(rangeSpec, totalPages);
  const baseName = rec.filename.replace(/\.pdf$/i, '');
  const outFiles: StoredFileRecord[] = [];
  for (const indices of groups) {
    const partPdf = await PDFDocument.create();
    const copied = await partPdf.copyPages(srcPdf, indices);
    copied.forEach((p) => partPdf.addPage(p));
    const label = indices.length === 1 ? `p${indices[0] + 1}` : `p${indices[0] + 1}-${indices[indices.length - 1] + 1}`;
    const outBytes = await partPdf.save({ useObjectStreams: true });
    outFiles.push(saveUserFileBuffer(userId, sanitizeSafeFilename(`${baseName}_${label}.pdf`), Buffer.from(outBytes), { mimeType: 'application/pdf' }));
  }
  return { files: outFiles, originalPageCount: totalPages };
}

export async function compressPdfFile(userId: string, fileId: string): Promise<{ file: StoredFileRecord; originalBytes: number; compressedBytes: number; savedBytes: number; savedPct: number }> {
  const rec = getUserFileRecord(userId, fileId);
  if (!rec) throw new Error('PDF file not found or access denied.');
  if (rec.ext !== '.pdf' && rec.format !== 'pdf') throw new Error(`File "${rec.filename}" is not a PDF.`);
  const srcBytes = fs.readFileSync(resolveUserFilePath(userId, rec.relativePath));
  const pdf = await PDFDocument.load(srcBytes);
  const outBytes = await pdf.save({ useObjectStreams: true, addDefaultPage: false });
  const compressedBytes = outBytes.byteLength;
  const file = saveUserFileBuffer(userId, sanitizeSafeFilename(`${rec.filename.replace(/\.pdf$/i, '')}_compressed.pdf`), Buffer.from(outBytes), { mimeType: 'application/pdf' });
  const savedBytes = Math.max(0, srcBytes.length - compressedBytes);
  return { file, originalBytes: srcBytes.length, compressedBytes, savedBytes, savedPct: srcBytes.length > 0 ? Math.round((savedBytes / srcBytes.length) * 1000) / 10 : 0 };
}

export async function annotatePdfFile(
  userId: string,
  fileId: string,
  options: { addPageNumbers?: boolean; headerText?: string; footerText?: string; watermarkText?: string; introTitle?: string; introContent?: string; outputFilename?: string }
): Promise<{ file: StoredFileRecord; pageCount: number; summary: string }> {
  const rec = getUserFileRecord(userId, fileId);
  if (!rec) throw new Error('PDF file not found or access denied.');
  if (rec.ext !== '.pdf' && rec.format !== 'pdf') throw new Error(`File "${rec.filename}" is not a PDF.`);
  const pdf = await PDFDocument.load(fs.readFileSync(resolveUserFilePath(userId, rec.relativePath)));
  const actions: string[] = [];

  if (options.introTitle || options.introContent) {
    const introPdf = await PDFDocument.load(renderStyledPdfBuffer({ title: options.introTitle || 'Introduction', content: options.introContent || '', includePageNumbers: false }));
    const introPages = await pdf.copyPages(introPdf, introPdf.getPageIndices());
    introPages.forEach((p, idx) => pdf.insertPage(idx, p));
    actions.push(`Inserted ${introPages.length} introduction page(s)`);
  }

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const total = pages.length;
  pages.forEach((page, idx) => {
    const { width, height } = page.getSize();
    if (options.headerText) page.drawText(options.headerText, { x: 40, y: height - 24, size: 9, font, color: rgb(0.42, 0.45, 0.5) });
    if (options.addPageNumbers || options.footerText) {
      const txt = [options.footerText, options.addPageNumbers ? `Page ${idx + 1} of ${total}` : ''].filter(Boolean).join('  ·  ');
      page.drawText(txt, { x: Math.max(24, (width - font.widthOfTextAtSize(txt, 9)) / 2), y: 18, size: 9, font, color: rgb(0.42, 0.45, 0.5) });
    }
    if (options.watermarkText) page.drawText(options.watermarkText, { x: width * 0.18, y: height * 0.45, size: 42, font, color: rgb(0.75, 0.78, 0.85), opacity: 0.3 });
  });
  if (options.headerText) actions.push('Added header');
  if (options.footerText) actions.push('Added footer');
  if (options.addPageNumbers) actions.push('Added page numbers');
  if (options.watermarkText) actions.push('Added watermark');

  const outBytes = await pdf.save({ useObjectStreams: true });
  const outName = sanitizeSafeFilename(options.outputFilename || `${rec.filename.replace(/\.pdf$/i, '')}_edited.pdf`);
  return { file: saveUserFileBuffer(userId, outName.toLowerCase().endsWith('.pdf') ? outName : `${outName}.pdf`, Buffer.from(outBytes), { mimeType: 'application/pdf' }), pageCount: total, summary: actions.join(', ') || 'Updated PDF.' };
}

export async function editUserFile(
  userId: string,
  fileId: string,
  payload: {
    mode?: 'new_version' | 'replace'; instruction?: string; newContent?: string; appendContent?: string; title?: string;
    introTitle?: string; introContent?: string; addPageNumbers?: boolean; headerText?: string; footerText?: string; watermarkText?: string;
    addSheets?: SheetSpec[]; appendRows?: Array<{ sheetName: string; rows: any[][] }>; updateCells?: Array<{ sheetName: string; cell: string; value: any }>;
    slideIndex?: number; newSlideTitle?: string; newBullets?: string[]; appendBullet?: string;
  }
): Promise<{ file: StoredFileRecord; summary: string; parentFileId: string }> {
  const original = getUserFileRecord(userId, fileId);
  if (!original) throw new Error('File not found or access denied.');
  const ext = original.ext.toLowerCase();
  if (['.doc', '.xls', '.ppt'].includes(ext)) throw new Error(`Legacy binary "${ext}" files cannot be edited directly. Convert to "${ext}x" first.`);

  const existingBuf = fs.readFileSync(resolveUserFilePath(userId, original.relativePath));
  const replaceInPlace = payload.mode === 'replace';
  const baseName = original.filename.slice(0, original.filename.length - original.ext.length);
  const targetName = replaceInPlace ? original.filename : sanitizeSafeFilename(`${baseName}_v2${original.ext}`);

  if (ext === '.pdf') {
    const edited = await annotatePdfFile(userId, fileId, { ...payload, outputFilename: targetName });
    return { file: edited.file, summary: edited.summary, parentFileId: original.id };
  }
  if (ext === '.xlsx') {
    const res = await editExistingXlsxBuffer(existingBuf, { addSheets: payload.addSheets, appendRows: payload.appendRows, updateCells: payload.updateCells });
    return { file: saveUserFileBuffer(userId, targetName, res.buffer, { existingFileId: replaceInPlace ? original.id : undefined, mimeType: original.mimeType }), summary: res.summary, parentFileId: original.id };
  }
  if (ext === '.pptx') {
    const res = await editExistingPptxBuffer(existingBuf, { slideIndex: Math.max(1, Number(payload.slideIndex || 1)), newTitle: payload.newSlideTitle, newBullets: payload.newBullets, appendBullet: payload.appendBullet });
    return { file: saveUserFileBuffer(userId, targetName, res.buffer, { existingFileId: replaceInPlace ? original.id : undefined, mimeType: original.mimeType }), summary: res.summary, parentFileId: original.id };
  }
  if (ext === '.docx') {
    const priorText = await extractFullDocumentText(userId, fileId, 120_000);
    const updatedContent = typeof payload.newContent === 'string' ? payload.newContent : [payload.introContent, priorText, payload.appendContent].filter(Boolean).join('\n\n');
    const buf = await renderStyledDocxBuffer({ title: payload.title || baseName, content: updatedContent, includePageNumbers: payload.addPageNumbers !== false, headerText: payload.headerText, footerText: payload.footerText });
    return { file: saveUserFileBuffer(userId, targetName, buf, { existingFileId: replaceInPlace ? original.id : undefined, mimeType: original.mimeType }), summary: 'Updated DOCX document.', parentFileId: original.id };
  }
  const readRes = await readFilePaginated(userId, fileId, { page: 1, pageSize: 200 });
  const nextText = typeof payload.newContent === 'string' ? payload.newContent : [payload.introContent, existingBuf.toString('utf8'), payload.appendContent].filter(Boolean).join('\n\n');
  return { file: saveUserFileBuffer(userId, targetName, Buffer.from(nextText, 'utf8'), { existingFileId: replaceInPlace ? original.id : undefined, mimeType: original.mimeType }), summary: `Updated ${original.filename} (${readRes.totalItems} prior units preserved).`, parentFileId: original.id };
}
