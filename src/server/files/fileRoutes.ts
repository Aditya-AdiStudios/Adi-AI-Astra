import express, { Router } from 'express';
import { listRegisteredFormats } from '../../shared/fileFormatRegistry.js';
import { requireAuthenticatedCaller } from '../security/firebaseAuth.js';
import { emitBackendNotificationSafe } from '../notifications/notificationService.js';
import { buildProjectZipBuffer } from './codeFileEngine.js';
import { annotatePdfFile, compressPdfFile, editUserFile, mergePdfFiles, splitPdfFile } from './fileEditingService.js';
import {
  appendUploadChunkSafe, buildStructuredFilePreview, cancelUploadChunk, cleanupStaleUploadChunks, compareDocuments, convertUserFile, createZipArchiveFromUserFiles,
  deleteUserFile, enqueueFileJob, extractFullDocumentText, generateDocumentFile, getFileJob, getUserFileRecord,
  getUserFileStream, isDurableVaultStorage, listUserFiles, readFilePaginated, renameUserFile, saveUserFileBuffer, searchInsideDocument,
} from './fileIntelligenceEngine.js';
import {
  acquireUploadSlot,
  buildContentDisposition,
  checkDistributedUploadRateLimit,
  isUploadAbuseBlocked,
  mintSignedDownloadToken,
  recordUploadFailure,
  releaseUploadSlot,
  sanitizeSvgContent,
  validateUploadedFile,
  verifySignedDownloadToken,
} from './fileSecurityService.js';
import { cleanupExpiredTempFiles, listFileVersions, recordFileVersion } from './fileVersionService.js';

export interface FileRoutesOptions { authAdmin?: any; }

function attachDownloadMeta(file: any, userId: string) {
  const { token, expiresAt } = mintSignedDownloadToken(userId, file.id);
  return { ...file, downloadUrl: `/api/files/${file.id}/download`, signedDownloadUrl: `/api/files/${file.id}/download?token=${encodeURIComponent(token)}`, expiresAt };
}

export function createFileRoutes(options: FileRoutesOptions = {}): Router {
  const router = Router();
  const authAdmin = options.authAdmin;

  router.get('/api/files/formats', (_req, res) => { res.json({ formats: listRegisteredFormats() }); });

  router.get('/api/files', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    if (caller.authType !== 'firebase') return res.status(401).json({ error: 'Sign in required to access saved files.' });
    res.json({ files: listUserFiles(caller.userId) });
  });

  router.post('/api/files/upload', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    if (caller.authType !== 'firebase') return res.status(401).json({ error: 'Sign in required to save uploaded files.' });
    const abuse = isUploadAbuseBlocked(caller.userId);
    if (abuse.blocked) return res.status(429).json({ error: `Uploads temporarily paused after repeated failures. Retry in ${abuse.retryAfterSec}s.` });
    const rate = await checkDistributedUploadRateLimit(caller.userId, 'vault_upload', 60);
    if (!rate.allowed) return res.status(429).json({ error: `Too many uploads. Retry in ${rate.retryAfterSec}s.`, distributed: rate.distributed });
    if (!acquireUploadSlot(caller.userId, 6)) return res.status(429).json({ error: 'Too many concurrent uploads. Please wait for current uploads to finish.' });
    try {
      const body = req.body || {};
      const filename = body.filename || body.fileName;
      if (!filename || typeof filename !== 'string') return res.status(400).json({ error: 'filename is required' });
      let buffer = (body.contentBase64 || body.base64)
        ? Buffer.from(String(body.contentBase64 || body.base64).replace(/^data:[^;]+;base64,/, ''), 'base64')
        : Buffer.from(String(body.content ?? ''), 'utf8');
      const validated = validateUploadedFile(filename, buffer.length, { buffer });
      if (validated.mimeType === 'image/svg+xml' || validated.safeFilename.toLowerCase().endsWith('.svg')) {
        buffer = Buffer.from(sanitizeSvgContent(buffer.toString('utf8')), 'utf8');
      }
      if (body.uploadId) {
        const expectedSize = typeof body.expectedSize === 'number' && body.expectedSize > 0 ? body.expectedSize : undefined;
        const chunkIndex = typeof body.chunkIndex === 'number' && body.chunkIndex >= 0 ? body.chunkIndex : undefined;
        const totalChunks = typeof body.totalChunks === 'number' && body.totalChunks > 0 ? body.totalChunks : undefined;
        const expectedSha256 = typeof body.expectedSha256 === 'string' ? body.expectedSha256 : undefined;
        const chunkRes = await appendUploadChunkSafe(caller.userId, String(body.uploadId), validated.safeFilename, buffer, body.isFinal !== false, body.mimeType || validated.mimeType, { expectedSize, chunkIndex, totalChunks, expectedSha256 });
        return res.json({ success: true, durable: isDurableVaultStorage(), ...chunkRes, ...(chunkRes.record ? { file: attachDownloadMeta(chunkRes.record, caller.userId) } : {}) });
      }
      const record = saveUserFileBuffer(caller.userId, validated.safeFilename, buffer, { mimeType: body.mimeType || validated.mimeType, folder: body.folder });
      emitBackendNotificationSafe({ userId: caller.userId, eventId: `file_up_${record.id}`, category: 'library', eventType: 'upload_completed', title: 'File uploaded', body: `${record.filename} is ready in your Library.`, deepLink: '/?view=gallery', metadata: { fileId: record.id } });
      return res.status(201).json({ success: true, durable: isDurableVaultStorage(), file: attachDownloadMeta(record, caller.userId) });
    } catch (err: any) {
      recordUploadFailure(caller.userId);
      return res.status(400).json({ error: err?.message || 'File upload failed' });
    } finally {
      releaseUploadSlot(caller.userId);
    }
  });

  router.post('/api/files/upload-stream', express.raw({ type: '*/*', limit: '50mb' }), async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    if (caller.authType !== 'firebase') return res.status(401).json({ error: 'Sign in required to save uploaded files.' });
    const abuse = isUploadAbuseBlocked(caller.userId);
    if (abuse.blocked) return res.status(429).json({ error: `Uploads temporarily paused after repeated failures. Retry in ${abuse.retryAfterSec}s.` });
    const rate = await checkDistributedUploadRateLimit(caller.userId, 'vault_stream', 120);
    if (!rate.allowed) return res.status(429).json({ error: `Too many upload chunks. Retry in ${rate.retryAfterSec}s.`, distributed: rate.distributed });
    if (!acquireUploadSlot(caller.userId, 8)) return res.status(429).json({ error: 'Too many concurrent uploads. Please wait.' });
    try {
      const uploadId = String(req.headers['x-upload-id'] || '');
      const rawFileName = String(req.headers['x-file-name'] || 'upload.bin');
      if (uploadId && req.headers['x-upload-cancel'] === 'true') {
        const cancelled = cancelUploadChunk(caller.userId, uploadId, rawFileName);
        return res.json({ success: true, cancelled });
      }
      let buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      const expectedSizeRaw = Number(req.headers['x-expected-size'] || 0);
      const expectedSize = Number.isFinite(expectedSizeRaw) && expectedSizeRaw > 0 ? expectedSizeRaw : undefined;
      const chunkIndexHeader = req.headers['x-chunk-index'];
      const chunkIndexRaw = chunkIndexHeader !== undefined ? Number(chunkIndexHeader) : NaN;
      const chunkIndex = Number.isFinite(chunkIndexRaw) && chunkIndexRaw >= 0 ? chunkIndexRaw : undefined;
      const totalChunksHeader = req.headers['x-chunk-total'];
      const totalChunksRaw = totalChunksHeader !== undefined ? Number(totalChunksHeader) : NaN;
      const totalChunks = Number.isFinite(totalChunksRaw) && totalChunksRaw > 0 ? totalChunksRaw : undefined;
      const expectedSha256 = typeof req.headers['x-expected-sha256'] === 'string' ? req.headers['x-expected-sha256'] : undefined;
      const validated = validateUploadedFile(rawFileName, buf.length, { buffer: buf });
      const rawMimeHeader = String(req.headers['x-file-mime'] || '');
      const mimeType = rawMimeHeader && rawMimeHeader !== 'application/octet-stream'
        ? rawMimeHeader
        : validated.mimeType;
      const isSingleSvg = !uploadId && (mimeType === 'image/svg+xml' || validated.safeFilename.toLowerCase().endsWith('.svg'));
      if (isSingleSvg) {
        buf = Buffer.from(sanitizeSvgContent(buf.toString('utf8')), 'utf8');
      }
      if (uploadId) {
        const isFinal = req.headers['x-upload-final'] !== 'false';
        const chunkRes = await appendUploadChunkSafe(caller.userId, uploadId, validated.safeFilename, buf, isFinal, mimeType, {
          expectedSize,
          chunkIndex,
          totalChunks,
          expectedSha256,
        });
        return res.json({
          success: true,
          durable: isDurableVaultStorage(),
          ...chunkRes,
          ...(chunkRes.record ? { file: attachDownloadMeta(chunkRes.record, caller.userId) } : {}),
        });
      }
      return res.status(201).json({
        success: true,
        durable: isDurableVaultStorage(),
        file: attachDownloadMeta(saveUserFileBuffer(caller.userId, validated.safeFilename, buf, { mimeType }), caller.userId),
      });
    } catch (err: any) {
      recordUploadFailure(caller.userId);
      return res.status(400).json({ error: err?.message || 'Streaming upload failed' });
    } finally {
      releaseUploadSlot(caller.userId);
    }
  });

  router.post('/api/files/:fileId/preview', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try { res.json(await buildStructuredFilePreview(caller.userId, req.params.fileId)); }
    catch (err: any) { res.status(404).json({ error: err?.message || 'Preview failed' }); }
  });

  router.get('/api/files/:fileId/read', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try { res.json(await readFilePaginated(caller.userId, req.params.fileId, { page: Number(req.query.page || 1), pageSize: Number(req.query.pageSize || 50), extractImages: req.query.extractImages === 'true' })); }
    catch (err: any) { res.status(404).json({ error: err?.message || 'Failed to read file' }); }
  });

  router.post('/api/files/:fileId/extract', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const rec = getUserFileRecord(caller.userId, req.params.fileId);
      if (!rec) return res.status(404).json({ error: 'File not found or access denied.' });
      const offset = typeof req.body?.offset === 'number' ? req.body.offset : 0;
      const limit = typeof req.body?.limit === 'number' ? req.body.limit : 50;
      const extracted = await readFilePaginated(caller.userId, req.params.fileId, { page: Math.floor(Math.max(0, offset) / Math.max(1, limit)) + 1, pageSize: limit, extractImages: Boolean(req.body?.extractImages) });
      res.json({ file: rec, extracted });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'Extraction failed' }); }
  });

  router.post('/api/files/:fileId/search', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try { res.json(await searchInsideDocument(caller.userId, req.params.fileId, String(req.body?.query || ''), req.body?.maxMatches)); }
    catch (err: any) { res.status(400).json({ error: err?.message || 'Search failed' }); }
  });

  router.post('/api/files/:fileId/summarize', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const rec = getUserFileRecord(caller.userId, req.params.fileId);
      if (!rec) return res.status(404).json({ error: 'File not found' });
      const text = await extractFullDocumentText(caller.userId, req.params.fileId, 60_000);
      const lines = text.split('\n').filter((l) => l.trim().length > 0);
      res.json({ fileId: rec.id, filename: rec.filename, format: rec.format, size: rec.size, lineCount: lines.length, wordCount: text.split(/\s+/).filter(Boolean).length, excerpt: lines.slice(0, 12).join('\n') });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'Summarization failed' }); }
  });

  router.post('/api/files/compare', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { fileIdA, fileIdB } = req.body || {};
      if (!fileIdA || !fileIdB) return res.status(400).json({ error: 'fileIdA and fileIdB are required' });
      res.json(await compareDocuments(caller.userId, String(fileIdA), String(fileIdB)));
    } catch (err: any) { res.status(400).json({ error: err?.message || 'Comparison failed' }); }
  });

  router.post('/api/files/generate', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const filename = body.filename || body.fileName;
      if (!body.format || !filename) return res.status(400).json({ error: 'format and filename are required' });
      const genParams = { ...body, format: String(body.format), filename: String(filename) };
      if (body.asyncJob) return res.status(202).json({ job: enqueueFileJob(caller.userId, 'convert', () => generateDocumentFile(caller.userId, genParams)) });
      const file = await generateDocumentFile(caller.userId, genParams);
      emitBackendNotificationSafe({ userId: caller.userId, eventId: `file_gen_${file.id}`, category: 'library', eventType: 'document_generated', title: 'Document ready', body: `${file.filename} has been generated.`, deepLink: '/?view=gallery', metadata: { fileId: file.id, format: body.format } });
      res.status(201).json({ success: true, file: attachDownloadMeta(file, caller.userId) });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'Document generation failed' }); }
  });

  router.post('/api/files/project', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { projectName, files, description, includeReadme } = req.body || {};
      if (!projectName || !Array.isArray(files)) return res.status(400).json({ error: 'projectName and files array are required' });
      const built = await buildProjectZipBuffer(String(projectName), files, { description, includeReadme });
      const record = saveUserFileBuffer(caller.userId, String(projectName).toLowerCase().endsWith('.zip') ? String(projectName) : `${projectName}.zip`, built.buffer, { mimeType: 'application/zip' });
      res.status(201).json({ success: true, file: attachDownloadMeta(record, caller.userId), fileCount: built.fileCount, filePaths: built.filePaths, validationIssues: built.validationIssues });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'Project packaging failed' }); }
  });

  router.post('/api/files/convert', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { fileId, targetFormat, asyncJob } = req.body || {};
      if (!fileId || !targetFormat) return res.status(400).json({ error: 'fileId and targetFormat are required' });
      if (asyncJob) return res.status(202).json({ job: enqueueFileJob(caller.userId, 'convert', () => convertUserFile(caller.userId, String(fileId), targetFormat), String(fileId)) });
      const file = await convertUserFile(caller.userId, String(fileId), targetFormat);
      recordFileVersion(caller.userId, { fileId: file.id, parentFileId: String(fileId), filename: file.filename, changeSummary: `Converted to ${String(targetFormat).toUpperCase()}` });
      res.status(201).json({ success: true, file: attachDownloadMeta(file, caller.userId) });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'Conversion failed' }); }
  });

  router.post('/api/files/:fileId/edit', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const edited = await editUserFile(caller.userId, req.params.fileId, req.body || {});
      const version = recordFileVersion(caller.userId, { fileId: edited.file.id, parentFileId: edited.parentFileId, filename: edited.file.filename, changeSummary: edited.summary, promptOrigin: typeof req.body?.instruction === 'string' ? req.body.instruction : undefined });
      res.status(201).json({ success: true, file: attachDownloadMeta(edited.file, caller.userId), summary: edited.summary, version });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'File edit failed' }); }
  });

  router.patch('/api/files/:fileId', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const newFilename = String(req.body?.filename || req.body?.name || '').trim();
    if (!newFilename) return res.status(400).json({ error: 'filename is required' });
    const updated = renameUserFile(caller.userId, req.params.fileId, newFilename);
    if (!updated) return res.status(404).json({ error: 'File not found' });
    res.json({ success: true, file: attachDownloadMeta(updated, caller.userId) });
  });

  router.get('/api/files/:fileId/versions', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    if (!getUserFileRecord(caller.userId, req.params.fileId)) return res.status(404).json({ error: 'File not found' });
    res.json({ versions: listFileVersions(caller.userId, req.params.fileId) });
  });

  router.post('/api/files/pdf/merge', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const ids = Array.isArray(req.body?.fileIds) ? req.body.fileIds.map(String) : [];
      const result = await mergePdfFiles(caller.userId, ids, req.body?.outputFilename);
      recordFileVersion(caller.userId, { fileId: result.file.id, parentFileId: ids[0], filename: result.file.filename, changeSummary: `Merged ${result.sourceCount} PDFs (${result.pageCount} pages)` });
      res.status(201).json({ success: true, file: attachDownloadMeta(result.file, caller.userId), pageCount: result.pageCount, sourceCount: result.sourceCount });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'PDF merge failed' }); }
  });

  router.post('/api/files/pdf/split', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      if (!req.body?.fileId) return res.status(400).json({ error: 'fileId is required' });
      const result = await splitPdfFile(caller.userId, String(req.body.fileId), String(req.body.ranges || ''));
      for (const f of result.files) {
        recordFileVersion(caller.userId, { fileId: f.id, parentFileId: String(req.body.fileId), filename: f.filename, changeSummary: 'Split PDF page range' });
      }
      res.status(201).json({ success: true, files: result.files.map((f) => attachDownloadMeta(f, caller.userId)), originalPageCount: result.originalPageCount });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'PDF split failed' }); }
  });

  router.post('/api/files/pdf/compress', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      if (!req.body?.fileId) return res.status(400).json({ error: 'fileId is required' });
      const result = await compressPdfFile(caller.userId, String(req.body.fileId));
      recordFileVersion(caller.userId, { fileId: result.file.id, parentFileId: String(req.body.fileId), filename: result.file.filename, changeSummary: `Compressed PDF (${result.savedPct}% smaller)` });
      res.status(201).json({ success: true, file: attachDownloadMeta(result.file, caller.userId), originalBytes: result.originalBytes, compressedBytes: result.compressedBytes, savedBytes: result.savedBytes, savedPct: result.savedPct });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'PDF compression failed' }); }
  });

  router.post('/api/files/pdf/annotate', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      if (!req.body?.fileId) return res.status(400).json({ error: 'fileId is required' });
      const result = await annotatePdfFile(caller.userId, String(req.body.fileId), req.body);
      recordFileVersion(caller.userId, { fileId: result.file.id, parentFileId: String(req.body.fileId), filename: result.file.filename, changeSummary: result.summary || 'Annotated PDF' });
      res.status(201).json({ success: true, file: attachDownloadMeta(result.file, caller.userId), pageCount: result.pageCount, summary: result.summary });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'PDF annotation failed' }); }
  });

  router.post('/api/files/zip', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const { archiveName, fileIds } = req.body || {};
      if (!archiveName || !Array.isArray(fileIds)) return res.status(400).json({ error: 'archiveName and fileIds array are required' });
      res.status(201).json({ success: true, file: attachDownloadMeta(await createZipArchiveFromUserFiles(caller.userId, String(archiveName), fileIds.map(String)), caller.userId) });
    } catch (err: any) { res.status(400).json({ error: err?.message || 'ZIP creation failed' }); }
  });

  router.post('/api/files/:fileId/signed-url', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const rate = await checkDistributedUploadRateLimit(caller.userId, 'vault_sign', 120);
    if (!rate.allowed) return res.status(429).json({ error: `Too many sign requests. Retry in ${rate.retryAfterSec}s.` });
    const rec = getUserFileRecord(caller.userId, req.params.fileId);
    if (!rec) return res.status(404).json({ error: 'File not found or access denied.' });
    const { token, expiresAt } = mintSignedDownloadToken(caller.userId, rec.id, typeof req.body?.ttlMs === 'number' ? req.body.ttlMs : undefined);
    res.json({ success: true, url: `/api/files/${rec.id}/download?token=${encodeURIComponent(token)}`, expiresAt });
  });

  router.post('/api/files/cleanup', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const maxAgeMs = typeof req.body?.maxAgeMs === 'number' ? req.body.maxAgeMs : undefined;
    const removedChunks = cleanupStaleUploadChunks(caller.userId, maxAgeMs);
    res.json({ success: true, removedChunks, ...cleanupExpiredTempFiles(caller.userId, maxAgeMs) });
  });

  router.get('/api/files/jobs/:jobId', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    const job = getFileJob(caller.userId, req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json({ job });
  });

  router.get('/api/files/:fileId/download', async (req, res) => {
    const tokenParam = typeof req.query.token === 'string' ? req.query.token : '';
    let ownerUserId: string | null = null;
    if (tokenParam) {
      const verified = verifySignedDownloadToken(tokenParam, req.params.fileId);
      if (!verified) return res.status(403).json({ error: 'Download link is invalid or has expired.' });
      ownerUserId = verified.uid;
    } else {
      const caller = await requireAuthenticatedCaller(req, res, authAdmin);
      if (!caller) return;
      if (caller.authType !== 'firebase') return res.status(401).json({ error: 'Sign in required to download saved files.' });
      ownerUserId = caller.userId;
    }
    try {
      const { record, stream } = getUserFileStream(ownerUserId, req.params.fileId);
      const mimeLower = String(record.mimeType || '').toLowerCase();
      const isActiveScriptableType =
        mimeLower.includes('html') ||
        mimeLower.includes('svg') ||
        mimeLower.includes('xml') ||
        mimeLower.includes('javascript');
      const inline = !isActiveScriptableType && (req.query.inline === '1' || req.query.inline === 'true');
      res.setHeader('Content-Type', record.mimeType);
      res.setHeader('Content-Disposition', buildContentDisposition(record.filename, inline ? 'inline' : 'attachment'));
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      stream.pipe(res);
    } catch (err: any) { res.status(404).json({ error: err?.message || 'Download failed' }); }
  });

  router.delete('/api/files/:fileId', async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    if (!deleteUserFile(caller.userId, req.params.fileId)) return res.status(404).json({ error: 'File not found' });
    res.json({ success: true });
  });

  return router;
}
