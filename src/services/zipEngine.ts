import JSZip from 'jszip';
import { ArtifactFile } from '../types/artifact';

export function sanitizePath(filePath: string): string {
  // Normalize separators and block path traversal / drive prefixes
  const normalized = String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/^[a-zA-Z]:/, '')
    .trim();
  const safeSegments = normalized
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..' && !seg.includes('\0'));
  return safeSegments.join('/');
}

export function sanitizeFileName(name: string): string {
  return name
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

export interface ZipResult {
  blob: Blob;
  size: number;
  filename: string;
  filesCount: number;
  files: ArtifactFile[];
}

export async function createZipArchive(
  projectName: string,
  files: Array<{ path: string; content: string }>
): Promise<ZipResult> {
  if (!files || files.length === 0) {
    throw new Error("No files provided for ZIP archive");
  }

  const zip = new JSZip();
  const sanitizedFiles: ArtifactFile[] = [];
  const seenPaths = new Set<string>();

  const rawProjectName = sanitizeFileName(projectName || 'Adi-Project');
  const zipFileName = rawProjectName.toLowerCase().endsWith('.zip') 
    ? rawProjectName 
    : `${rawProjectName}.zip`;

  for (const file of files) {
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(String(file.path || ''))) {
      throw new Error(`Unsafe archive path rejected: ${file.path}`);
    }
    const cleanPath = sanitizePath(file.path);
    if (!cleanPath || seenPaths.has(cleanPath)) continue;
    seenPaths.add(cleanPath);

    const content = typeof file.content === 'string' ? file.content : String(file.content ?? '');
    zip.file(cleanPath, content);

    const sizeInBytes = new TextEncoder().encode(content).length;
    sanitizedFiles.push({
      path: cleanPath,
      content,
      size: sizeInBytes
    });
  }

  if (sanitizedFiles.length === 0) {
    throw new Error("All file paths were invalid or empty");
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  return {
    blob,
    size: blob.size,
    filename: zipFileName,
    filesCount: sanitizedFiles.length,
    files: sanitizedFiles
  };
}
