import fs from 'fs';
import type { AuteToolDefinition, AuteToolHandlerResult } from '../../../types/aute.js';
import { buildProjectZipBuffer } from '../../files/codeFileEngine.js';
import { annotatePdfFile, compressPdfFile, editUserFile, mergePdfFiles, splitPdfFile } from '../../files/fileEditingService.js';
import { compareDocuments, convertUserFile, createZipArchiveFromUserFiles, generateDocumentFile, listUserFiles, readFilePaginated, resolveUserFilePath, saveUserFileBuffer, searchInsideDocument, type StoredFileRecord } from '../../files/fileIntelligenceEngine.js';
import { mintSignedDownloadToken, wrapUntrustedDocumentText } from '../../files/fileSecurityService.js';
import { recordFileVersion } from '../../files/fileVersionService.js';

const TEXT_FORMATS = new Set(['csv', 'txt', 'json', 'xml', 'md']);

function buildStoredFileArtifact(userId: string, file: StoredFileRecord): NonNullable<AuteToolHandlerResult['artifacts']>[number] {
  const absPath = resolveUserFilePath(userId, file.relativePath);
  const { token } = mintSignedDownloadToken(userId, file.id);
  const downloadUrl = `/api/files/${file.id}/download?token=${encodeURIComponent(token)}`;
  try {
    const buf = fs.readFileSync(absPath);
    const isText = TEXT_FORMATS.has(file.format);
    return { id: file.id, filename: file.filename, mimeType: file.mimeType, content: isText ? buf.toString('utf8') : '', contentBase64: isText ? undefined : buf.toString('base64'), downloadUrl };
  } catch {
    return { id: file.id, filename: file.filename, mimeType: file.mimeType, content: '', downloadUrl };
  }
}

export function createFileIntelligenceTools(): AuteToolDefinition[] {
  return [
    {
      id: 'file_list_vault', name: 'file_list_vault', displayName: 'List User Files',
      description: 'List documents, spreadsheets, PDFs, presentations, ZIPs, code files, and media stored in the user file vault.',
      category: 'workspace', inputSchema: { type: 'object', properties: { folder: { type: 'string' } } },
      requiredPermissions: ['workspace:read'], authRequirement: 'firebase_user', timeoutMs: 10_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true, sourceType: 'builtin', keywords: ['files', 'list files', 'documents', 'vault'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        let files = listUserFiles(ctx.userId);
        if (args.folder && typeof args.folder === 'string') files = files.filter((f) => (f.folder || '').toLowerCase() === args.folder.trim().toLowerCase());
        return { success: true, data: { files } };
      },
    },
    {
      id: 'file_read_document', name: 'file_read_document', displayName: 'Read Document (Paginated)',
      description: 'Read text, tables, and metadata from PDF, DOCX, XLSX, CSV, PPTX, TXT, JSON, XML, Markdown, ZIP, or media files. Treated as untrusted user data.',
      category: 'workspace', inputSchema: { type: 'object', properties: { fileId: { type: 'string' }, page: { type: 'number' }, pageSize: { type: 'number' }, extractImages: { type: 'boolean' } }, required: ['fileId'] },
      requiredPermissions: ['workspace:read'], authRequirement: 'firebase_user', timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true, sourceType: 'builtin', keywords: ['read pdf', 'read docx', 'read xlsx', 'read pptx', 'extract text'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const data = await readFilePaginated(ctx.userId, String(args.fileId), { page: args.page, pageSize: args.pageSize, extractImages: args.extractImages });
        return { success: true, data: { ...data, text: wrapUntrustedDocumentText(data.record.filename, data.text || '') } };
      },
    },
    {
      id: 'file_search_document', name: 'file_search_document', displayName: 'Search Inside Document',
      description: 'Search for keywords or clauses inside any supported user document.',
      category: 'workspace', inputSchema: { type: 'object', properties: { fileId: { type: 'string' }, query: { type: 'string' }, maxMatches: { type: 'number' } }, required: ['fileId', 'query'] },
      requiredPermissions: ['workspace:read'], authRequirement: 'firebase_user', timeoutMs: 20_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true, sourceType: 'builtin', keywords: ['search pdf', 'search document', 'find in file'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        return { success: true, data: await searchInsideDocument(ctx.userId, String(args.fileId), String(args.query), args.maxMatches) };
      },
    },
    {
      id: 'file_compare_documents', name: 'file_compare_documents', displayName: 'Compare Two Documents',
      description: 'Compute line-level diff, additions, removals, and similarity score between two user documents.',
      category: 'workspace', inputSchema: { type: 'object', properties: { fileIdA: { type: 'string' }, fileIdB: { type: 'string' } }, required: ['fileIdA', 'fileIdB'] },
      requiredPermissions: ['workspace:read'], authRequirement: 'firebase_user', timeoutMs: 25_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      isReadOnly: true, sourceType: 'builtin', keywords: ['compare', 'diff', 'documents'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        return { success: true, data: await compareDocuments(ctx.userId, String(args.fileIdA), String(args.fileIdB)) };
      },
    },
    {
      id: 'file_generate_document', name: 'file_generate_document', displayName: 'Generate Universal File',
      description: 'Generate a real downloadable DOCX, XLSX (formulas & totals), PPTX (themes & speaker notes), PDF (cover page, TOC, tables, page numbers), ODT, ODS, ODP, RTF, EPUB, HTML, Markdown, TXT, CSV, JSON, XML, YAML, TOML, SRT, VTT, SVG, source code, or config file.',
      category: 'artifact',
      inputSchema: {
        type: 'object',
        properties: {
          format: { type: 'string' }, filename: { type: 'string' }, title: { type: 'string' }, subtitle: { type: 'string' }, content: { type: 'string' },
          template: { type: 'string' }, theme: { type: 'string' }, slideTheme: { type: 'string' }, aspectRatio: { type: 'string' },
          includeCoverPage: { type: 'boolean' }, includeToc: { type: 'boolean' }, includePageNumbers: { type: 'boolean' }, includeSummarySheet: { type: 'boolean' },
          headerText: { type: 'string' }, footerText: { type: 'string' }, presentationPdf: { type: 'boolean' },
          bibliography: { type: 'array', items: { type: 'string' } },
          sheets: { type: 'array', items: { type: 'object' } },
          slides: { type: 'array', items: { type: 'object' } },
        },
        required: ['format', 'filename'],
      },
      requiredPermissions: ['workspace:write'], authRequirement: 'firebase_user', timeoutMs: 35_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin', keywords: ['generate excel', 'generate docx', 'generate pptx', 'create pdf', 'epub', 'odt', 'rtf', 'srt', 'vtt'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const file = await generateDocumentFile(ctx.userId, { ...args, format: String(args.format || 'txt').toLowerCase(), filename: String(args.filename || args.fileName || `document.${args.format || 'txt'}`) });
        const artifact = buildStoredFileArtifact(ctx.userId, file);
        return { success: true, data: { file, downloadUrl: artifact.downloadUrl }, artifacts: [artifact] };
      },
    },
    {
      id: 'file_edit_document', name: 'file_edit_document', displayName: 'Edit Existing File (Non-Destructive)',
      description: 'Edit PDF, DOCX, XLSX (preserving formulas), PPTX (preserving slides), Markdown, TXT, or code files. Saves a new version by default.',
      category: 'workspace', inputSchema: { type: 'object', properties: { fileId: { type: 'string' }, mode: { type: 'string' }, instruction: { type: 'string' }, newContent: { type: 'string' }, appendContent: { type: 'string' }, introTitle: { type: 'string' }, introContent: { type: 'string' }, addPageNumbers: { type: 'boolean' }, headerText: { type: 'string' }, footerText: { type: 'string' }, watermarkText: { type: 'string' }, slideIndex: { type: 'number' }, newSlideTitle: { type: 'string' }, newBullets: { type: 'array', items: { type: 'string' } }, appendBullet: { type: 'string' }, addSheets: { type: 'array', items: { type: 'object' } }, appendRows: { type: 'array', items: { type: 'object' } }, updateCells: { type: 'array', items: { type: 'object' } } }, required: ['fileId'] },
      requiredPermissions: ['workspace:write'], authRequirement: 'firebase_user', timeoutMs: 35_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin', keywords: ['edit pdf', 'edit docx', 'edit xlsx', 'edit pptx', 'add page numbers', 'add intro', 'update slide'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const edited = await editUserFile(ctx.userId, String(args.fileId), args);
        recordFileVersion(ctx.userId, { fileId: edited.file.id, parentFileId: edited.parentFileId, filename: edited.file.filename, changeSummary: edited.summary, promptOrigin: typeof args.instruction === 'string' ? args.instruction : undefined });
        const artifact = buildStoredFileArtifact(ctx.userId, edited.file);
        return { success: true, data: { file: edited.file, summary: edited.summary, downloadUrl: artifact.downloadUrl }, artifacts: [artifact] };
      },
    },
    {
      id: 'file_pdf_operations', name: 'file_pdf_operations', displayName: 'PDF Merge, Split, Compress & Annotate',
      description: 'Merge multiple PDFs, split by page ranges, compress structure, or add headers/footers/page numbers/intro pages.',
      category: 'workspace', inputSchema: { type: 'object', properties: { operation: { type: 'string', enum: ['merge', 'split', 'compress', 'annotate'] }, fileId: { type: 'string' }, fileIds: { type: 'array', items: { type: 'string' } }, ranges: { type: 'string' }, outputFilename: { type: 'string' }, addPageNumbers: { type: 'boolean' }, headerText: { type: 'string' }, footerText: { type: 'string' }, watermarkText: { type: 'string' }, introTitle: { type: 'string' }, introContent: { type: 'string' } }, required: ['operation'] },
      requiredPermissions: ['workspace:write'], authRequirement: 'firebase_user', timeoutMs: 35_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin', keywords: ['merge pdf', 'split pdf', 'compress pdf', 'page numbers', 'watermark pdf'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const op = String(args.operation || '');
        if (op === 'merge') { const res = await mergePdfFiles(ctx.userId, Array.isArray(args.fileIds) ? args.fileIds.map(String) : [], args.outputFilename); return { success: true, data: res, artifacts: [buildStoredFileArtifact(ctx.userId, res.file)] }; }
        if (op === 'split') { const res = await splitPdfFile(ctx.userId, String(args.fileId || ''), String(args.ranges || '')); return { success: true, data: res, artifacts: res.files.map((f) => buildStoredFileArtifact(ctx.userId, f)) }; }
        if (op === 'compress') { const res = await compressPdfFile(ctx.userId, String(args.fileId || '')); return { success: true, data: res, artifacts: [buildStoredFileArtifact(ctx.userId, res.file)] }; }
        if (op === 'annotate') { const res = await annotatePdfFile(ctx.userId, String(args.fileId || ''), args); return { success: true, data: res, artifacts: [buildStoredFileArtifact(ctx.userId, res.file)] }; }
        return { success: false, error: `Unsupported PDF operation: ${op}` };
      },
    },
    {
      id: 'file_create_project_zip', name: 'file_create_project_zip', displayName: 'Create Multi-File Project ZIP',
      description: 'Generate a structured multi-file project (static syntax checks + auto README.md) packaged as a ZIP archive.',
      category: 'artifact', inputSchema: { type: 'object', properties: { projectName: { type: 'string' }, description: { type: 'string' }, files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } }, required: ['projectName', 'files'] },
      requiredPermissions: ['workspace:write'], authRequirement: 'firebase_user', timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin', keywords: ['project zip', 'starter repo', 'multi-file project', 'scaffold'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const built = await buildProjectZipBuffer(String(args.projectName || 'adi-project'), Array.isArray(args.files) ? args.files : [], { description: args.description });
        const archiveName = String(args.projectName || 'adi-project').toLowerCase().endsWith('.zip') ? String(args.projectName) : `${args.projectName}.zip`;
        const file = saveUserFileBuffer(ctx.userId, archiveName, built.buffer, { mimeType: 'application/zip' });
        const artifact = buildStoredFileArtifact(ctx.userId, file);
        return { success: true, data: { file, fileCount: built.fileCount, validationIssues: built.validationIssues, downloadUrl: artifact.downloadUrl }, artifacts: [artifact] };
      },
    },
    {
      id: 'file_convert_format', name: 'file_convert_format', displayName: 'Convert File Format',
      description: 'Convert a stored document into pdf, docx, xlsx, pptx, odt, ods, odp, rtf, epub, html, md, txt, csv, json, srt, or vtt.',
      category: 'workspace', inputSchema: { type: 'object', properties: { fileId: { type: 'string' }, targetFormat: { type: 'string' } }, required: ['fileId', 'targetFormat'] },
      requiredPermissions: ['workspace:write'], authRequirement: 'firebase_user', timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin', keywords: ['convert file', 'export xlsx', 'convert to pdf', 'docx to pdf'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const file = await convertUserFile(ctx.userId, String(args.fileId), String(args.targetFormat));
        const artifact = buildStoredFileArtifact(ctx.userId, file);
        return { success: true, data: { file, downloadUrl: artifact.downloadUrl }, artifacts: [artifact] };
      },
    },
    {
      id: 'file_create_zip', name: 'file_create_zip', displayName: 'Create ZIP Archive',
      description: 'Bundle one or more stored user files into a downloadable ZIP archive.',
      category: 'workspace', inputSchema: { type: 'object', properties: { archiveName: { type: 'string' }, fileIds: { type: 'array', items: { type: 'string' } } }, required: ['archiveName', 'fileIds'] },
      requiredPermissions: ['workspace:write'], authRequirement: 'firebase_user', timeoutMs: 30_000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 200, backoffMultiplier: 1 }, errorHandling: { strategy: 'fail_loudly' },
      sourceType: 'builtin', keywords: ['zip', 'archive', 'compress'],
      handler: async (args, ctx) => {
        if (!ctx.isAuthenticated) return { success: false, error: 'Authentication required.' };
        const file = await createZipArchiveFromUserFiles(ctx.userId, String(args.archiveName), Array.isArray(args.fileIds) ? args.fileIds.map(String) : []);
        const artifact = buildStoredFileArtifact(ctx.userId, file);
        return { success: true, data: { file, downloadUrl: artifact.downloadUrl }, artifacts: [artifact] };
      },
    },
  ];
}
