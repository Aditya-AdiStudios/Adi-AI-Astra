import fs from 'fs';
import path from 'path';
import { getUserFilesRoot, sanitizeUserNamespace } from './fileIntelligenceEngine.js';

export interface FileVersionEntry {
  fileId: string;
  parentFileId: string;
  versionNumber: number;
  filename: string;
  changeSummary: string;
  promptOrigin?: string;
  createdAt: number;
}

function getVersionLogPath(userId: string): string {
  const dir = path.resolve(getUserFilesRoot(), sanitizeUserNamespace(userId));
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, '.adi_file_versions.json');
}

function loadVersions(userId: string): FileVersionEntry[] {
  const p = getVersionLogPath(userId);
  try { if (fs.existsSync(p)) { const parsed = JSON.parse(fs.readFileSync(p, 'utf8')); return Array.isArray(parsed) ? parsed : []; } } catch {}
  return [];
}

function saveVersions(userId: string, entries: FileVersionEntry[]) {
  fs.writeFileSync(getVersionLogPath(userId), JSON.stringify(entries.slice(0, 500), null, 2), 'utf8');
}

function findRootParentId(entries: FileVersionEntry[], fileId: string): string {
  let current = fileId;
  const seen = new Set<string>();
  while (!seen.has(current)) {
    seen.add(current);
    const hit = entries.find((e) => e.fileId === current);
    if (!hit || hit.parentFileId === current) break;
    current = hit.parentFileId;
  }
  return current;
}

export function recordFileVersion(userId: string, params: { fileId: string; parentFileId: string; filename: string; changeSummary: string; promptOrigin?: string }): FileVersionEntry {
  const existing = loadVersions(userId);
  const rootParent = findRootParentId(existing, params.parentFileId);
  const siblingCount = existing.filter((e) => e.parentFileId === rootParent || e.fileId === rootParent).length;
  const entry: FileVersionEntry = { fileId: params.fileId, parentFileId: rootParent, versionNumber: Math.max(2, siblingCount + 2), filename: params.filename, changeSummary: params.changeSummary, promptOrigin: params.promptOrigin, createdAt: Date.now() };
  existing.unshift(entry);
  saveVersions(userId, existing);
  return entry;
}

export function listFileVersions(userId: string, fileId: string): FileVersionEntry[] {
  const entries = loadVersions(userId);
  const rootId = findRootParentId(entries, fileId);
  return entries.filter((e) => e.parentFileId === rootId || e.fileId === rootId).sort((a, b) => b.createdAt - a.createdAt);
}

export function cleanupExpiredTempFiles(userId: string, maxAgeMs = 24 * 60 * 60 * 1000): { deletedCount: number; freedBytes: number } {
  const dir = path.resolve(getUserFilesRoot(), sanitizeUserNamespace(userId));
  if (!fs.existsSync(dir)) return { deletedCount: 0, freedBytes: 0 };
  const cutoff = Date.now() - Math.max(60_000, maxAgeMs);
  let deletedCount = 0; let freedBytes = 0;
  const scan = (targetDir: string) => {
    for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
      const full = path.join(targetDir, entry.name);
      if (entry.isDirectory()) { if (entry.name === 'tmp' || entry.name.startsWith('tmp_')) scan(full); continue; }
      const isPart = entry.name.startsWith('.upload_') && entry.name.endsWith('.part');
      const isInTmp = path.basename(targetDir) === 'tmp' || path.basename(targetDir).startsWith('tmp_');
      if (!isPart && !isInTmp) continue;
      try { const stat = fs.statSync(full); if (stat.mtimeMs < cutoff) { freedBytes += stat.size; fs.unlinkSync(full); deletedCount++; } } catch {}
    }
  };
  scan(dir);
  return { deletedCount, freedBytes };
}
