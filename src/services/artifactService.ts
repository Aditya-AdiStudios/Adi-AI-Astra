import { FileArtifact, FileManifest } from '../types/artifact';
import { 
  createSingleFileBlob, 
  formatFileSize, 
  getFileMetadata,
  createTextFile,
  createJsonFile,
  createPdfFile,
  createZip,
  fileEventEmitter
} from './fileEngine';
import { sanitizeFileName } from './zipEngine';
import { triggerBlobDownload } from './downloadService';
import type { DocumentImageAsset } from '../lib/documentEngine';

// Active in-memory blobs for fast retrieval during session
const blobCache = new Map<string, Blob>();

export function registerArtifactBlob(id: string, blob: Blob): string {
  blobCache.set(id, blob);
  return URL.createObjectURL(blob);
}

export function getArtifactBlob(id: string): Blob | undefined {
  return blobCache.get(id);
}

export async function createZipArtifact(
  projectName: string,
  files: Array<{ path: string; content: string }>
): Promise<FileArtifact> {
  const cleanProj = projectName || 'Adi-Project';
  const result = await createZip(cleanProj, files);
  const id = `art-zip-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const downloadUrl = registerArtifactBlob(id, result.blob);

  return {
    id,
    name: result.filename,
    title: cleanProj,
    mimeType: 'application/zip',
    size: result.size,
    formattedSize: result.formattedSize,
    downloadUrl,
    createdAt: Date.now(),
    fileType: 'zip',
    filesCount: result.filesCount || files.length,
    files: files.map(f => ({
      path: f.path,
      content: f.content,
      size: new TextEncoder().encode(f.content).length
    }))
  };
}

export async function createPdfArtifact(
  title: string,
  content: string,
  htmlContent?: string,
  images?: DocumentImageAsset[],
  strictImages?: boolean
): Promise<FileArtifact> {
  const cleanTitle = title || 'Document';
  const result = await createPdfFile(cleanTitle, {
    title: cleanTitle,
    content,
    htmlContent,
    images,
    strictImages,
    appendUnreferencedImages: Boolean(images && images.length > 0),
  });
  const id = `art-pdf-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const downloadUrl = registerArtifactBlob(id, result.blob);

  return {
    id,
    name: result.filename,
    title: cleanTitle,
    mimeType: 'application/pdf',
    size: result.size,
    formattedSize: result.formattedSize,
    downloadUrl,
    createdAt: Date.now(),
    fileType: 'pdf',
    content,
    filesCount: result.filesCount || 1
  };
}

export async function createDocxArtifact(
  title: string,
  content: string,
  images?: DocumentImageAsset[],
  strictImages?: boolean
): Promise<FileArtifact> {
  const cleanTitle = (title || 'Document').replace(/\.docx$/i, '');
  const { generateAdiDocx } = await import('../lib/documentEngine');
  const generated = await generateAdiDocx(content || '', {
    title: cleanTitle,
    images,
    strictImages,
    appendUnreferencedImages: Boolean(images && images.length > 0),
  });
  const id = `art-docx-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const downloadUrl = registerArtifactBlob(id, generated.blob);

  return {
    id,
    name: generated.filename,
    title: cleanTitle,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    size: generated.size,
    formattedSize: formatFileSize(generated.size),
    downloadUrl,
    createdAt: Date.now(),
    fileType: 'docx',
    content,
    filesCount: 1,
  };
}

export async function createSingleFileArtifact(
  filename: string,
  content: string
): Promise<FileArtifact> {
  const cleanName = sanitizeFileName(filename || 'download.txt');
  let result;
  if (cleanName.toLowerCase().endsWith('.json')) {
    result = await createJsonFile(cleanName, content);
  } else {
    result = await createTextFile(cleanName, content);
  }

  const id = `art-file-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const downloadUrl = registerArtifactBlob(id, result.blob);

  return {
    id,
    name: result.filename,
    title: result.filename,
    mimeType: result.mimeType,
    size: result.size,
    formattedSize: result.formattedSize,
    downloadUrl,
    createdAt: Date.now(),
    fileType: result.fileType,
    content: result.content,
    language: (result.metadata && result.metadata.language) || getFileMetadata(result.filename).language
  };
}

export async function processFileManifest(
  manifest: FileManifest,
  onEvent?: (event: any) => void,
  images?: DocumentImageAsset[]
): Promise<FileArtifact> {
  if (onEvent) {
    onEvent({
      id: `ev-${Date.now()}`,
      type: 'file_generation',
      title: `Preparing ${manifest.filename || manifest.title || 'file'}`,
      status: 'running',
      timestamp: Date.now()
    });
  }
  if (manifest.type === 'zip' || (manifest.files && manifest.files.length > 0)) {
    const projName = manifest.title || manifest.filename.replace(/\.zip$/i, '') || 'Adi-Project';
    return createZipArtifact(projName, manifest.files || []);
  }

  if (manifest.type === 'pdf' || /\.pdf$/i.test(manifest.filename || '')) {
    const title = manifest.title || manifest.filename.replace(/\.pdf$/i, '') || 'Adi Document';
    return createPdfArtifact(title, manifest.content || '', undefined, images, Boolean(images && images.length > 0));
  }

  if (/\.docx$/i.test(manifest.filename || '')) {
    const title = manifest.title || manifest.filename.replace(/\.docx$/i, '') || 'Adi Document';
    return createDocxArtifact(title, manifest.content || '', images, Boolean(images && images.length > 0));
  }

  // Single file
  return createSingleFileArtifact(
    manifest.filename || 'download.txt',
    manifest.content || ''
  );
}

/**
 * Retrieves an artifact Blob from memory, local content, or authenticated/signed server URL.
 */
export async function getArtifactBlobAsync(artifact: FileArtifact): Promise<Blob | undefined> {
  let blob = getArtifactBlob(artifact.id);
  if (blob) return blob;

  // Regenerate from stored data if restoring from saved session
  if (typeof artifact.content === 'string' && artifact.content.startsWith('__base64__:')) {
    const b64 = artifact.content.slice('__base64__:'.length);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    blob = new Blob([bytes], { type: artifact.mimeType || 'application/octet-stream' });
    registerArtifactBlob(artifact.id, blob);
    return blob;
  }

  if (artifact.fileType === 'zip' && artifact.files && artifact.files.length > 0) {
    const res = await createZip(artifact.title || artifact.name, artifact.files);
    blob = res.blob;
    registerArtifactBlob(artifact.id, blob);
    return blob;
  }

  if (artifact.fileType === 'pdf' && artifact.content) {
    const res = await createPdfFile(artifact.title || artifact.name, {
      title: artifact.title || artifact.name,
      content: artifact.content,
    });
    blob = res.blob;
    registerArtifactBlob(artifact.id, blob);
    return blob;
  }

  if (artifact.content !== undefined && artifact.content !== '') {
    const res = await createTextFile(artifact.name, artifact.content, artifact.mimeType);
    blob = res.blob;
    registerArtifactBlob(artifact.id, blob);
    return blob;
  }

  const remoteUrl =
    (artifact.signedDownloadUrl &&
      artifact.signedDownloadUrl.startsWith('/api/files/') &&
      (!artifact.expiresAt || artifact.expiresAt > Date.now() + 5000) &&
      artifact.signedDownloadUrl) ||
    (artifact.downloadUrl && artifact.downloadUrl.startsWith('/api/files/') && artifact.downloadUrl) ||
    (artifact.serverFileId ? `/api/files/${encodeURIComponent(artifact.serverFileId)}/download` : '');

  if (remoteUrl) {
    const hasToken = remoteUrl.includes('token=');
    const resp = hasToken
      ? await fetch(remoteUrl)
      : await (async () => {
          const { resolveAuteAuthHeaders } = await import('./auteClient');
          const headers = await resolveAuteAuthHeaders();
          return fetch(remoteUrl, { headers });
        })();
    if (resp.ok) {
      blob = await resp.blob();
      registerArtifactBlob(artifact.id, blob);
      return blob;
    }
  }

  return undefined;
}

/**
 * Ensures the artifact is downloadable, regenerating the Blob from stored content or fetching via signed/auth URL if needed
 */
export async function downloadArtifact(artifact: FileArtifact): Promise<void> {
  const blob = await getArtifactBlobAsync(artifact);
  if (blob) {
    triggerBlobDownload(blob, artifact.name);
  } else {
    throw new Error(`Unable to prepare download for ${artifact.name}`);
  }
}

/**
 * Bundles multiple artifacts into a single client-side ZIP download.
 */
export async function downloadArtifactsAsZip(
  artifacts: FileArtifact[],
  archiveName = 'adi-files.zip'
): Promise<void> {
  if (!artifacts.length) throw new Error('No files selected to download.');
  const JSZipMod = (await import('jszip')).default;
  const zip = new JSZipMod();
  const usedNames = new Set<string>();
  let added = 0;

  for (const art of artifacts) {
    const blob = await getArtifactBlobAsync(art);
    if (!blob) continue;
    let safeName = sanitizeFileName(art.name || `file-${added + 1}`);
    if (usedNames.has(safeName.toLowerCase())) {
      const dot = safeName.lastIndexOf('.');
      const stem = dot > 0 ? safeName.slice(0, dot) : safeName;
      const ext = dot > 0 ? safeName.slice(dot) : '';
      let n = 2;
      while (usedNames.has(`${stem}-${n}${ext}`.toLowerCase())) n++;
      safeName = `${stem}-${n}${ext}`;
    }
    usedNames.add(safeName.toLowerCase());
    zip.file(safeName, blob);
    added++;
  }

  if (added === 0) throw new Error('Unable to read any selected files for ZIP export.');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const finalName = archiveName.toLowerCase().endsWith('.zip') ? archiveName : `${archiveName}.zip`;
  triggerBlobDownload(zipBlob, sanitizeFileName(finalName));
}
