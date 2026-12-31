import type { FileFormatSpec } from '../shared/fileFormatRegistry';
import { resolveApiUrl } from '../config/api';
import { resolveAuteAuthHeaders } from './auteClient';

export interface StructuredSheetPreview {
  name: string;
  headers?: string[];
  rows: Array<Array<string | number | boolean | null>>;
  formulas: number;
}

export interface StructuredSlidePreview {
  index: number;
  title: string;
  body: string[];
  notes?: string;
}

export interface StructuredArchiveEntry {
  name: string;
  dir?: boolean;
  uncompressedSize: number;
}

export interface StructuredFilePreview {
  kind: 'spreadsheet' | 'docx' | 'presentation' | 'pdf' | 'archive' | 'text';
  record?: any;
  sheetCount?: number;
  sheets?: StructuredSheetPreview[];
  stats?: Array<{
    name: string;
    rowCount: number;
    formulas: number;
    columns: Array<{ column: string; count: number; numericCount: number; min?: number; max?: number; sum?: number; average?: number }>;
  }>;
  html?: string;
  text?: string;
  wordCount?: number;
  slideCount?: number;
  slides?: StructuredSlidePreview[];
  pageCount?: number;
  entries?: StructuredArchiveEntry[];
  totalUncompressed?: number;
  totalItems?: number;
  page?: number;
  pageSize?: number;
}

export interface FileVersionRecord {
  id: string;
  fileId: string;
  parentFileId?: string;
  versionNumber: number;
  filename: string;
  changeSummary: string;
  promptOrigin?: string;
  createdAt: number;
}

async function authJsonFetch<T = any>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = await resolveAuteAuthHeaders();
  const resp = await fetch(resolveApiUrl(url), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
      ...(init.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `Request failed (${resp.status})`);
  }
  return data as T;
}

export async function fetchSupportedFileFormats(): Promise<FileFormatSpec[]> {
  const resp = await fetch(resolveApiUrl('/api/files/formats'));
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || 'Failed to load supported file formats');
  }
  return Array.isArray(data?.formats) ? data.formats : [];
}

export async function fetchStructuredFilePreview(fileId: string): Promise<StructuredFilePreview> {
  return authJsonFetch<StructuredFilePreview>(`/api/files/${encodeURIComponent(fileId)}/preview`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function generateUniversalFile(payload: Record<string, any>) {
  return authJsonFetch<{ success: boolean; file?: any; job?: any }>('/api/files/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function uploadGeneratedArtifactToVault(payload: {
  filename: string;
  content?: string;
  contentBase64?: string;
  mimeType?: string;
  folder?: string;
}) {
  return authJsonFetch<{ success: boolean; file: any }>('/api/files/upload', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function renameStoredFile(fileId: string, filename: string) {
  return authJsonFetch<{ success: boolean; file: any }>(`/api/files/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ filename }),
  });
}

export async function convertStoredFile(fileId: string, targetFormat: string) {
  return authJsonFetch<{ success: boolean; file: any }>('/api/files/convert', {
    method: 'POST',
    body: JSON.stringify({ fileId, targetFormat }),
  });
}

export async function editStoredFile(fileId: string, payload: Record<string, any>) {
  return authJsonFetch<{ success: boolean; file: any; summary?: string; version?: FileVersionRecord }>(
    `/api/files/${encodeURIComponent(fileId)}/edit`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchFileVersions(fileId: string): Promise<FileVersionRecord[]> {
  const data = await authJsonFetch<{ versions: FileVersionRecord[] }>(
    `/api/files/${encodeURIComponent(fileId)}/versions`,
    { method: 'GET' }
  );
  return Array.isArray(data?.versions) ? data.versions : [];
}

export async function mintSignedFileDownloadUrl(fileId: string, ttlMs?: number) {
  return authJsonFetch<{ success: boolean; url: string; expiresAt: number }>(
    `/api/files/${encodeURIComponent(fileId)}/signed-url`,
    {
      method: 'POST',
      body: JSON.stringify(ttlMs ? { ttlMs } : {}),
    }
  );
}

export async function deleteStoredFile(fileId: string) {
  return authJsonFetch<{ success: boolean }>(`/api/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

export async function bundleStoredFilesAsZip(archiveName: string, fileIds: string[]) {
  return authJsonFetch<{ success: boolean; file: any }>('/api/files/zip', {
    method: 'POST',
    body: JSON.stringify({ archiveName, fileIds }),
  });
}

export async function createProjectZipOnServer(payload: {
  projectName: string;
  files: Array<{ path: string; content: string }>;
  description?: string;
  includeReadme?: boolean;
}) {
  return authJsonFetch<{ success: boolean; file: any; fileCount: number; filePaths: string[]; validationIssues?: any[] }>(
    '/api/files/project',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function mergeStoredPdfs(fileIds: string[], outputFilename?: string) {
  return authJsonFetch<{ success: boolean; file: any; pageCount: number; sourceCount: number }>('/api/files/pdf/merge', {
    method: 'POST',
    body: JSON.stringify({ fileIds, outputFilename }),
  });
}

export async function splitStoredPdf(fileId: string, ranges: string) {
  return authJsonFetch<{ success: boolean; files: any[]; originalPageCount: number }>('/api/files/pdf/split', {
    method: 'POST',
    body: JSON.stringify({ fileId, ranges }),
  });
}

export async function compressStoredPdf(fileId: string) {
  return authJsonFetch<{ success: boolean; file: any; originalBytes: number; compressedBytes: number; savedBytes: number; savedPct: number }>(
    '/api/files/pdf/compress',
    {
      method: 'POST',
      body: JSON.stringify({ fileId }),
    }
  );
}

export async function annotateStoredPdf(
  fileId: string,
  options: {
    addPageNumbers?: boolean;
    headerText?: string;
    footerText?: string;
    watermarkText?: string;
    introTitle?: string;
    introContent?: string;
  }
) {
  return authJsonFetch<{ success: boolean; file: any; pageCount: number; summary: string }>('/api/files/pdf/annotate', {
    method: 'POST',
    body: JSON.stringify({ fileId, ...options }),
  });
}

export async function compareStoredFiles(fileIdA: string, fileIdB: string) {
  return authJsonFetch<any>('/api/files/compare', {
    method: 'POST',
    body: JSON.stringify({ fileIdA, fileIdB }),
  });
}

export async function summarizeStoredFile(fileId: string) {
  return authJsonFetch<{ fileId: string; filename: string; format: string; size: number; lineCount: number; wordCount: number; excerpt: string }>(
    `/api/files/${encodeURIComponent(fileId)}/summarize`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
}

