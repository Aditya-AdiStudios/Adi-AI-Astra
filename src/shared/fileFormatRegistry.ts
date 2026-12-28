/**
 * Extensible Universal File Format Registry for Adi AI / Astra.
 * Shared across frontend UI, model tooling, and backend file engines.
 * New formats can be added at runtime via `registerFileFormat()`.
 */

export type FileFormatCategory =
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'code'
  | 'data'
  | 'web'
  | 'subtitle'
  | 'config'
  | 'archive'
  | 'ebook'
  | 'image'
  | 'audio'
  | 'video'
  | 'other';

export type FilePreviewKind =
  | 'pdf'
  | 'docx'
  | 'spreadsheet'
  | 'presentation'
  | 'markdown'
  | 'html'
  | 'code'
  | 'json'
  | 'csv'
  | 'svg'
  | 'image'
  | 'audio'
  | 'video'
  | 'archive'
  | 'text'
  | 'unsupported';

export interface FileFormatSpec {
  ext: string;
  aliases?: string[];
  label: string;
  category: FileFormatCategory;
  mimeType: string;
  previewKind: FilePreviewKind;
  supportsCreate: boolean;
  supportsEdit: boolean;
  supportsUpload: boolean;
  isText: boolean;
  highlightLang?: string;
  convertibleTo?: string[];
  limitationNote?: string;
}

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  'exe', 'dll', 'com', 'scr', 'pif', 'msi', 'msp', 'hta', 'cpl',
  'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'jar', 'app', 'dmg', 'deb', 'rpm', 'elf', 'so', 'dylib',
]);

const GENERATABLE_SCRIPT_EXTENSIONS = new Set(['sh', 'bash', 'bat', 'cmd', 'ps1', 'zsh']);

const BASE_FORMATS: FileFormatSpec[] = [
  // Documents & Rich Text
  { ext: 'pdf', label: 'PDF Document', category: 'document', mimeType: 'application/pdf', previewKind: 'pdf', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false, convertibleTo: ['txt', 'md', 'json', 'docx', 'xlsx', 'csv', 'html'] },
  { ext: 'docx', label: 'Word Document', category: 'document', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', previewKind: 'docx', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false, convertibleTo: ['pdf', 'txt', 'md', 'html', 'rtf', 'odt', 'json'] },
  { ext: 'doc', label: 'Legacy Word (.doc)', category: 'document', mimeType: 'application/msword', previewKind: 'unsupported', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false, convertibleTo: ['docx', 'pdf'], limitationNote: 'Legacy binary .doc files cannot be generated or edited directly; create or convert to .docx instead.' },
  { ext: 'md', aliases: ['markdown'], label: 'Markdown', category: 'document', mimeType: 'text/markdown', previewKind: 'markdown', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'markdown', convertibleTo: ['html', 'pdf', 'docx', 'txt', 'rtf', 'odt', 'epub', 'json', 'pptx'] },
  { ext: 'txt', aliases: ['text', 'log'], label: 'Plain Text', category: 'document', mimeType: 'text/plain', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, convertibleTo: ['pdf', 'docx', 'md', 'html', 'rtf', 'odt', 'epub', 'json', 'csv'] },
  { ext: 'rtf', label: 'Rich Text Format', category: 'document', mimeType: 'application/rtf', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, convertibleTo: ['txt', 'md', 'docx', 'pdf', 'html'] },
  { ext: 'odt', label: 'OpenDocument Text', category: 'document', mimeType: 'application/vnd.oasis.opendocument.text', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false, convertibleTo: ['txt', 'md', 'docx', 'pdf', 'html', 'rtf'] },
  { ext: 'epub', label: 'EPUB eBook', category: 'ebook', mimeType: 'application/epub+zip', previewKind: 'archive', supportsCreate: true, supportsEdit: false, supportsUpload: true, isText: false, convertibleTo: ['txt', 'md', 'html', 'pdf'] },

  // Spreadsheets & Data
  { ext: 'xlsx', label: 'Excel Workbook', category: 'spreadsheet', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', previewKind: 'spreadsheet', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false, convertibleTo: ['csv', 'json', 'pdf', 'ods', 'html', 'md', 'txt'] },
  { ext: 'xls', label: 'Legacy Excel (.xls)', category: 'spreadsheet', mimeType: 'application/vnd.ms-excel', previewKind: 'unsupported', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false, convertibleTo: ['xlsx', 'csv'], limitationNote: 'Legacy binary .xls files cannot be edited directly; use .xlsx for full formula and formatting support.' },
  { ext: 'csv', aliases: ['tsv'], label: 'CSV Spreadsheet', category: 'spreadsheet', mimeType: 'text/csv', previewKind: 'csv', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, convertibleTo: ['xlsx', 'ods', 'json', 'html', 'md', 'pdf', 'txt', 'xml'] },
  { ext: 'ods', label: 'OpenDocument Spreadsheet', category: 'spreadsheet', mimeType: 'application/vnd.oasis.opendocument.spreadsheet', previewKind: 'spreadsheet', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false, convertibleTo: ['xlsx', 'csv', 'json', 'pdf'] },
  { ext: 'json', aliases: ['jsonl', 'geojson'], label: 'JSON Data', category: 'data', mimeType: 'application/json', previewKind: 'json', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'json', convertibleTo: ['csv', 'xlsx', 'xml', 'yaml', 'md', 'txt', 'pdf'] },
  { ext: 'xml', label: 'XML Document', category: 'data', mimeType: 'application/xml', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'xml', convertibleTo: ['json', 'txt', 'md', 'html'] },
  { ext: 'yaml', aliases: ['yml'], label: 'YAML Config', category: 'config', mimeType: 'application/yaml', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'yaml', convertibleTo: ['json', 'txt'] },
  { ext: 'toml', label: 'TOML Config', category: 'config', mimeType: 'application/toml', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'ini', convertibleTo: ['json', 'txt'] },
  { ext: 'ini', aliases: ['env', 'cfg', 'conf', 'properties'], label: 'Configuration File', category: 'config', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'ini', convertibleTo: ['txt', 'json'] },

  // Presentations
  { ext: 'pptx', label: 'PowerPoint Deck', category: 'presentation', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', previewKind: 'presentation', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false, convertibleTo: ['pdf', 'odp', 'txt', 'md', 'json', 'html'] },
  { ext: 'ppt', label: 'Legacy PowerPoint (.ppt)', category: 'presentation', mimeType: 'application/vnd.ms-powerpoint', previewKind: 'unsupported', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false, convertibleTo: ['pptx', 'pdf'], limitationNote: 'Legacy binary .ppt files cannot be generated or edited directly; create or export as .pptx instead.' },
  { ext: 'odp', label: 'OpenDocument Presentation', category: 'presentation', mimeType: 'application/vnd.oasis.opendocument.presentation', previewKind: 'presentation', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false, convertibleTo: ['pptx', 'pdf', 'txt', 'md'] },

  // Web & PWA
  { ext: 'html', aliases: ['htm'], label: 'HTML Document', category: 'web', mimeType: 'text/html', previewKind: 'html', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'html', convertibleTo: ['pdf', 'md', 'txt', 'docx'] },
  { ext: 'css', aliases: ['scss', 'sass', 'less'], label: 'Stylesheet', category: 'web', mimeType: 'text/css', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'css' },
  { ext: 'svg', label: 'SVG Vector Graphic', category: 'web', mimeType: 'image/svg+xml', previewKind: 'svg', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'xml', convertibleTo: ['xml', 'txt', 'html'] },
  { ext: 'webmanifest', label: 'Web App Manifest', category: 'web', mimeType: 'application/manifest+json', previewKind: 'json', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'json' },

  // Subtitles
  { ext: 'srt', label: 'SRT Subtitles', category: 'subtitle', mimeType: 'application/x-subrip', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, convertibleTo: ['vtt', 'txt'] },
  { ext: 'vtt', label: 'WebVTT Subtitles', category: 'subtitle', mimeType: 'text/vtt', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, convertibleTo: ['srt', 'txt'] },

  // Programming & Source Code
  { ext: 'js', aliases: ['mjs', 'cjs', 'jsx'], label: 'JavaScript', category: 'code', mimeType: 'text/javascript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'javascript' },
  { ext: 'ts', aliases: ['mts', 'cts'], label: 'TypeScript', category: 'code', mimeType: 'text/typescript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'typescript' },
  { ext: 'tsx', label: 'React TypeScript', category: 'code', mimeType: 'text/typescript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'tsx' },
  { ext: 'py', aliases: ['pyw'], label: 'Python', category: 'code', mimeType: 'text/x-python', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'python' },
  { ext: 'java', label: 'Java', category: 'code', mimeType: 'text/x-java-source', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'java' },
  { ext: 'kt', aliases: ['kts'], label: 'Kotlin', category: 'code', mimeType: 'text/x-kotlin', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'kotlin' },
  { ext: 'swift', label: 'Swift', category: 'code', mimeType: 'text/x-swift', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'swift' },
  { ext: 'c', aliases: ['h'], label: 'C Source', category: 'code', mimeType: 'text/x-c', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'c' },
  { ext: 'cpp', aliases: ['cc', 'cxx', 'hpp', 'hh'], label: 'C++ Source', category: 'code', mimeType: 'text/x-c++', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'cpp' },
  { ext: 'cs', label: 'C# Source', category: 'code', mimeType: 'text/x-csharp', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'csharp' },
  { ext: 'php', label: 'PHP', category: 'code', mimeType: 'text/x-php', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'php' },
  { ext: 'sql', label: 'SQL Query', category: 'code', mimeType: 'application/sql', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'sql' },
  { ext: 'go', label: 'Go', category: 'code', mimeType: 'text/x-go', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'go' },
  { ext: 'rs', label: 'Rust', category: 'code', mimeType: 'text/x-rust', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'rust' },
  { ext: 'rb', label: 'Ruby', category: 'code', mimeType: 'text/x-ruby', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'ruby' },
  { ext: 'sh', aliases: ['bash', 'zsh'], label: 'Shell Script', category: 'code', mimeType: 'text/x-shellscript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: false, isText: true, highlightLang: 'bash', limitationNote: 'Generated as downloadable text; Adi AI never executes uploaded shell scripts.' },
  { ext: 'bat', aliases: ['cmd'], label: 'Batch Script', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: false, isText: true, highlightLang: 'batch' },
  { ext: 'ps1', label: 'PowerShell Script', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: false, isText: true, highlightLang: 'powershell' },
  { ext: 'vue', label: 'Vue Component', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'html' },
  { ext: 'svelte', label: 'Svelte Component', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'html' },
  { ext: 'graphql', aliases: ['gql'], label: 'GraphQL Schema', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'graphql' },
  { ext: 'dockerfile', label: 'Dockerfile', category: 'config', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true, highlightLang: 'docker' },

  // Archives
  { ext: 'zip', label: 'ZIP Archive', category: 'archive', mimeType: 'application/zip', previewKind: 'archive', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: false },

  // Media
  { ext: 'png', label: 'PNG Image', category: 'image', mimeType: 'image/png', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'jpg', aliases: ['jpeg'], label: 'JPEG Image', category: 'image', mimeType: 'image/jpeg', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'webp', label: 'WebP Image', category: 'image', mimeType: 'image/webp', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'gif', label: 'GIF Image', category: 'image', mimeType: 'image/gif', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'mp3', label: 'MP3 Audio', category: 'audio', mimeType: 'audio/mpeg', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'wav', label: 'WAV Audio', category: 'audio', mimeType: 'audio/wav', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'ogg', label: 'OGG Audio', category: 'audio', mimeType: 'audio/ogg', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'm4a', label: 'M4A Audio', category: 'audio', mimeType: 'audio/mp4', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'mp4', label: 'MP4 Video', category: 'video', mimeType: 'video/mp4', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'webm', label: 'WebM Video', category: 'video', mimeType: 'video/webm', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
  { ext: 'mov', label: 'MOV Video', category: 'video', mimeType: 'video/quicktime', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false },
];

const formatByExt = new Map<string, FileFormatSpec>();
const uniqueFormats: FileFormatSpec[] = [];

export function registerFileFormat(spec: FileFormatSpec): void {
  const normalizedExt = spec.ext.toLowerCase().replace(/^\./, '');
  const entry: FileFormatSpec = { ...spec, ext: normalizedExt };
  formatByExt.set(normalizedExt, entry);
  for (const alias of entry.aliases || []) {
    formatByExt.set(alias.toLowerCase().replace(/^\./, ''), entry);
  }
  const idx = uniqueFormats.findIndex((f) => f.ext === normalizedExt);
  if (idx >= 0) uniqueFormats[idx] = entry;
  else uniqueFormats.push(entry);
}

for (const fmt of BASE_FORMATS) {
  registerFileFormat(fmt);
}

export function extractExtension(filenameOrExt: string): string {
  const raw = String(filenameOrExt || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw === 'dockerfile') return 'dockerfile';
  const base = raw.split(/[\\/]/).pop() || raw;
  if (base === 'dockerfile') return 'dockerfile';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx === -1) return raw.replace(/^\./, '');
  return base.slice(dotIdx + 1);
}

export function getFormatSpec(filenameOrExt: string): FileFormatSpec | null {
  const ext = extractExtension(filenameOrExt);
  if (!ext) return null;
  return formatByExt.get(ext) || null;
}

export function resolveFormatFromFilename(filename: string, mimeType = ''): FileFormatSpec {
  const ext = extractExtension(filename);
  const direct = ext ? formatByExt.get(ext) : undefined;
  if (direct) return direct;

  const lowerMime = String(mimeType || '').toLowerCase();
  if (lowerMime) {
    const matched = uniqueFormats.find((f) => f.mimeType.toLowerCase() === lowerMime);
    if (matched) return matched;
    if (lowerMime.startsWith('image/')) {
      return { ext: ext || 'png', label: 'Image', category: 'image', mimeType: lowerMime, previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false };
    }
    if (lowerMime.startsWith('audio/')) {
      return { ext: ext || 'mp3', label: 'Audio', category: 'audio', mimeType: lowerMime, previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false };
    }
    if (lowerMime.startsWith('video/')) {
      return { ext: ext || 'mp4', label: 'Video', category: 'video', mimeType: lowerMime, previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, isText: false };
    }
    if (lowerMime.startsWith('text/')) {
      return { ext: ext || 'txt', label: 'Text File', category: 'document', mimeType: lowerMime, previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, isText: true };
    }
  }

  return {
    ext: ext || 'bin',
    label: ext ? `${ext.toUpperCase()} File` : 'Binary File',
    category: 'other',
    mimeType: lowerMime || 'application/octet-stream',
    previewKind: 'unsupported',
    supportsCreate: false,
    supportsEdit: false,
    supportsUpload: true,
    isText: false,
  };
}

export function inferMimeTypeFromRegistry(filename: string, provided?: string): string {
  if (provided && provided !== 'application/octet-stream') return provided;
  const spec = getFormatSpec(filename);
  return spec ? spec.mimeType : 'application/octet-stream';
}

export function listRegisteredFormats(filter?: {
  category?: FileFormatCategory;
  supportsCreate?: boolean;
  supportsEdit?: boolean;
}): FileFormatSpec[] {
  return uniqueFormats.filter((f) => {
    if (filter?.category && f.category !== filter.category) return false;
    if (typeof filter?.supportsCreate === 'boolean' && f.supportsCreate !== filter.supportsCreate) return false;
    if (typeof filter?.supportsEdit === 'boolean' && f.supportsEdit !== filter.supportsEdit) return false;
    return true;
  });
}

export function isBlockedUploadExtension(filename: string): boolean {
  const ext = extractExtension(filename);
  return BLOCKED_EXECUTABLE_EXTENSIONS.has(ext) || GENERATABLE_SCRIPT_EXTENSIONS.has(ext);
}

export function isBlockedExecutableExtension(filename: string): boolean {
  return BLOCKED_EXECUTABLE_EXTENSIONS.has(extractExtension(filename));
}

export function isTextBasedFormat(filenameOrExt: string): boolean {
  return Boolean(getFormatSpec(filenameOrExt)?.isText);
}

export function isSupportedConversion(sourceExtOrName: string, targetExt: string): boolean {
  const src = getFormatSpec(sourceExtOrName);
  const tgt = extractExtension(targetExt);
  if (!src || !tgt) return false;
  if (src.ext === tgt) return true;
  return Boolean(src.convertibleTo?.includes(tgt));
}
