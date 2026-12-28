import JSZip from 'jszip';
import ts from 'typescript';
import { extractExtension } from '../../shared/fileFormatRegistry.js';
import { sanitizeSafeRelativePath } from './fileSecurityService.js';

export interface ProjectFileEntry { path: string; content: string; }
export interface SyntaxValidationIssue { path: string; severity: 'error' | 'warning'; message: string; }

export function validateSourceFileSyntax(filePath: string, content: string): SyntaxValidationIssue[] {
  const issues: SyntaxValidationIssue[] = [];
  const ext = extractExtension(filePath);
  if (ext === 'json' || ext === 'webmanifest') {
    try { JSON.parse(content); } catch (err: any) { issues.push({ path: filePath, severity: 'error', message: `Invalid JSON: ${err?.message || 'parse error'}` }); }
    return issues;
  }
  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].includes(ext)) {
    const kind = ext === 'tsx' ? ts.ScriptKind.TSX : ext === 'jsx' ? ts.ScriptKind.JSX : ext === 'ts' || ext === 'mts' || ext === 'cts' ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, kind);
    for (const d of ((sf as any).parseDiagnostics || []).slice(0, 5)) {
      issues.push({ path: filePath, severity: 'error', message: ts.flattenDiagnosticMessageText(d.messageText, ' ') });
    }
    return issues;
  }
  if ((ext === 'xml' || ext === 'svg') && (!content.trim().startsWith('<') || !content.trim().endsWith('>'))) {
    issues.push({ path: filePath, severity: 'warning', message: 'XML/SVG should start and end with angle brackets.' });
  }
  return issues;
}

export async function buildProjectZipBuffer(
  projectName: string,
  files: ProjectFileEntry[],
  options?: { description?: string; includeReadme?: boolean }
): Promise<{ buffer: Buffer; fileCount: number; validationIssues: SyntaxValidationIssue[]; filePaths: string[] }> {
  if (!Array.isArray(files) || files.length === 0) throw new Error('At least one project file is required.');
  const rootFolder = sanitizeSafeRelativePath(projectName || 'adi-project').replace(/\//g, '_');
  const zip = new JSZip();
  const validationIssues: SyntaxValidationIssue[] = [];
  const filePaths: string[] = [];
  let hasReadme = false;
  for (const f of files) {
    const relPath = sanitizeSafeRelativePath(f.path);
    if (relPath.toLowerCase() === 'readme.md' || relPath.toLowerCase().endsWith('/readme.md')) hasReadme = true;
    const content = String(f.content ?? '');
    validationIssues.push(...validateSourceFileSyntax(relPath, content));
    zip.file(`${rootFolder}/${relPath}`, content);
    filePaths.push(relPath);
  }
  if (options?.includeReadme !== false && !hasReadme) {
    zip.file(`${rootFolder}/README.md`, `# ${rootFolder}\n\n${options?.description || 'Generated project archive.'}\n\n## Project Files\n\n${filePaths.map((p) => `- \`${p}\``).join('\n')}\n`);
    filePaths.push('README.md');
  }
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { buffer, fileCount: filePaths.length, validationIssues, filePaths };
}
