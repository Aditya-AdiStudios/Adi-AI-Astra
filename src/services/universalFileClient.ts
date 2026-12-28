import type { FileFormatSpec } from '../shared/fileFormatRegistry';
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
  const resp = await fetch(url, {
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
  const resp = await fetch('/api/files/formats');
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
