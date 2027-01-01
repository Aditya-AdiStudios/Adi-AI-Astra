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
  supportsStorage?: boolean;
  supportsExtraction?: boolean;
  supportsNativeAi?: boolean;
  geminiSupportedMime?: string;
  maxSizeMB?: number;
  isText: boolean;
  highlightLang?: string;
  convertibleTo?: string[];
  limitationNote?: string;
}

export interface FileCapabilities {
  supportsUpload: boolean;
  supportsStorage: boolean;
  supportsExtraction: boolean;
  supportsNativeAi: boolean;
  geminiSupportedMime?: string;
  maxSizeMB: number;
  limitationNote?: string;
}

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  'exe', 'dll', 'com', 'scr', 'pif', 'msi', 'msp', 'hta', 'cpl',
  'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'jar', 'app', 'dmg', 'deb', 'rpm', 'elf', 'so', 'dylib',
]);

// Windows/script launchers blocked from upload; POSIX shell scripts (.sh/.bash/.zsh)
// are allowed strictly as inert read-only text (never executed, always Content-Disposition: attachment).
const BLOCKED_SCRIPT_UPLOAD_EXTENSIONS = new Set(['bat', 'cmd', 'ps1']);

const MIME_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
  'image/x-webp': 'image/webp',
  'image/x-ms-bmp': 'image/bmp',
  'image/heic-sequence': 'image/heic',
  'image/heif-sequence': 'image/heif',
  'image/vnd.microsoft.icon': 'image/x-icon',
  'audio/mp3': 'audio/mpeg',
  'audio/x-mpeg': 'audio/mpeg',
  'audio/x-mp3': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-aac': 'audio/aac',
  'audio/x-flac': 'audio/flac',
  'audio/x-ms-wma': 'audio/x-ms-wma',
  'video/x-m4v': 'video/mp4',
  'video/x-matroska': 'video/x-matroska',
  'application/x-zip-compressed': 'application/zip',
  'application/x-zip': 'application/zip',
  'application/x-pdf': 'application/pdf',
  'text/rtf': 'application/rtf',
  'application/x-yaml': 'application/yaml',
  'text/yaml': 'application/yaml',
  'text/x-yaml': 'application/yaml',
  'application/javascript': 'text/javascript',
  'text/x-javascript': 'text/javascript',
  'application/x-sh': 'text/x-shellscript',
  'text/x-sh': 'text/x-shellscript',
};

export function normalizeMimeType(rawMime?: string): string {
  const clean = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (!clean) return 'application/octet-stream';
  return MIME_ALIASES[clean] || clean;
}

const BASE_FORMATS: FileFormatSpec[] = [
  // Documents & Rich Text
  { ext: 'pdf', label: 'PDF Document', category: 'document', mimeType: 'application/pdf', previewKind: 'pdf', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: true, geminiSupportedMime: 'application/pdf', maxSizeMB: 40, isText: false, convertibleTo: ['txt', 'md', 'json', 'docx', 'xlsx', 'csv', 'html'] },
  { ext: 'docx', label: 'Word Document', category: 'document', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', previewKind: 'docx', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 40, isText: false, convertibleTo: ['pdf', 'txt', 'md', 'html', 'rtf', 'odt', 'json'] },
  { ext: 'doc', label: 'Legacy Word (.doc)', category: 'document', mimeType: 'application/msword', previewKind: 'unsupported', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 40, isText: false, convertibleTo: ['docx', 'pdf'], limitationNote: 'Legacy binary .doc files are stored safely, but full text extraction requires .docx or PDF.' },
  { ext: 'md', aliases: ['markdown'], label: 'Markdown', category: 'document', mimeType: 'text/markdown', previewKind: 'markdown', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 25, isText: true, highlightLang: 'markdown', convertibleTo: ['html', 'pdf', 'docx', 'txt', 'rtf', 'odt', 'epub', 'json', 'pptx'] },
  { ext: 'txt', aliases: ['text'], label: 'Plain Text', category: 'document', mimeType: 'text/plain', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 25, isText: true, convertibleTo: ['pdf', 'docx', 'md', 'html', 'rtf', 'odt', 'epub', 'json', 'csv'] },
  { ext: 'log', label: 'Log File', category: 'document', mimeType: 'text/plain', previewKind: 'text', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 25, isText: true },
  { ext: 'rtf', label: 'Rich Text Format', category: 'document', mimeType: 'application/rtf', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 25, isText: true, convertibleTo: ['txt', 'md', 'docx', 'pdf', 'html'] },
  { ext: 'odt', label: 'OpenDocument Text', category: 'document', mimeType: 'application/vnd.oasis.opendocument.text', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 40, isText: false, convertibleTo: ['txt', 'md', 'docx', 'pdf', 'html', 'rtf'] },
  { ext: 'epub', label: 'EPUB eBook', category: 'ebook', mimeType: 'application/epub+zip', previewKind: 'archive', supportsCreate: true, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 40, isText: false, convertibleTo: ['txt', 'md', 'html', 'pdf'] },

  // Spreadsheets & Data
  { ext: 'xlsx', label: 'Excel Workbook', category: 'spreadsheet', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', previewKind: 'spreadsheet', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 40, isText: false, convertibleTo: ['csv', 'json', 'pdf', 'ods', 'html', 'md', 'txt'] },
  { ext: 'xls', label: 'Legacy Excel (.xls)', category: 'spreadsheet', mimeType: 'application/vnd.ms-excel', previewKind: 'unsupported', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 40, isText: false, convertibleTo: ['xlsx', 'csv'], limitationNote: 'Legacy binary .xls files are stored safely, but cell extraction requires .xlsx or .csv.' },
  { ext: 'csv', aliases: ['tsv'], label: 'CSV Spreadsheet', category: 'spreadsheet', mimeType: 'text/csv', previewKind: 'csv', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 30, isText: true, convertibleTo: ['xlsx', 'ods', 'json', 'html', 'md', 'pdf', 'txt', 'xml'] },
  { ext: 'ods', label: 'OpenDocument Spreadsheet', category: 'spreadsheet', mimeType: 'application/vnd.oasis.opendocument.spreadsheet', previewKind: 'spreadsheet', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 40, isText: false, convertibleTo: ['xlsx', 'csv', 'json', 'pdf'] },
  { ext: 'json', aliases: ['jsonl', 'geojson'], label: 'JSON Data', category: 'data', mimeType: 'application/json', previewKind: 'json', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 25, isText: true, highlightLang: 'json', convertibleTo: ['csv', 'xlsx', 'xml', 'yaml', 'md', 'txt', 'pdf'] },
  { ext: 'xml', label: 'XML Document', category: 'data', mimeType: 'application/xml', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 25, isText: true, highlightLang: 'xml', convertibleTo: ['json', 'txt', 'md', 'html'] },
  { ext: 'yaml', aliases: ['yml'], label: 'YAML Config', category: 'config', mimeType: 'application/yaml', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'yaml', convertibleTo: ['json', 'txt'] },
  { ext: 'toml', label: 'TOML Config', category: 'config', mimeType: 'application/toml', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'ini', convertibleTo: ['json', 'txt'] },
  { ext: 'ini', aliases: ['env', 'cfg', 'conf', 'properties'], label: 'Configuration File', category: 'config', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'ini', convertibleTo: ['txt', 'json'] },

  // Presentations
  { ext: 'pptx', label: 'PowerPoint Deck', category: 'presentation', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', previewKind: 'presentation', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 50, isText: false, convertibleTo: ['pdf', 'odp', 'txt', 'md', 'json', 'html'] },
  { ext: 'ppt', label: 'Legacy PowerPoint (.ppt)', category: 'presentation', mimeType: 'application/vnd.ms-powerpoint', previewKind: 'unsupported', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 50, isText: false, convertibleTo: ['pptx', 'pdf'], limitationNote: 'Legacy binary .ppt files are stored safely, but slide extraction requires .pptx or PDF.' },
  { ext: 'odp', label: 'OpenDocument Presentation', category: 'presentation', mimeType: 'application/vnd.oasis.opendocument.presentation', previewKind: 'presentation', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 50, isText: false, convertibleTo: ['pptx', 'pdf', 'txt', 'md'] },

  // Web & PWA
  { ext: 'html', aliases: ['htm'], label: 'HTML Document', category: 'web', mimeType: 'text/html', previewKind: 'html', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 20, isText: true, highlightLang: 'html', convertibleTo: ['pdf', 'md', 'txt', 'docx'] },
  { ext: 'css', aliases: ['scss', 'sass', 'less'], label: 'Stylesheet', category: 'web', mimeType: 'text/css', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'css' },
  { ext: 'svg', label: 'SVG Vector Graphic', category: 'web', mimeType: 'image/svg+xml', previewKind: 'svg', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'xml', convertibleTo: ['xml', 'txt', 'html'], limitationNote: 'SVG markup is inspected as text and rasterized to PNG for vision models when needed.' },
  { ext: 'webmanifest', label: 'Web App Manifest', category: 'web', mimeType: 'application/manifest+json', previewKind: 'json', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 5, isText: true, highlightLang: 'json' },

  // Subtitles
  { ext: 'srt', label: 'SRT Subtitles', category: 'subtitle', mimeType: 'application/x-subrip', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 10, isText: true, convertibleTo: ['vtt', 'txt'] },
  { ext: 'vtt', label: 'WebVTT Subtitles', category: 'subtitle', mimeType: 'text/vtt', previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 10, isText: true, convertibleTo: ['srt', 'txt'] },

  // Programming & Source Code
  { ext: 'js', aliases: ['mjs', 'cjs', 'jsx'], label: 'JavaScript', category: 'code', mimeType: 'text/javascript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'javascript' },
  { ext: 'ts', aliases: ['mts', 'cts'], label: 'TypeScript', category: 'code', mimeType: 'text/typescript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'typescript' },
  { ext: 'tsx', label: 'React TypeScript', category: 'code', mimeType: 'text/typescript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'tsx' },
  { ext: 'py', aliases: ['pyw'], label: 'Python', category: 'code', mimeType: 'text/x-python', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'python' },
  { ext: 'java', label: 'Java', category: 'code', mimeType: 'text/x-java-source', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'java' },
  { ext: 'kt', aliases: ['kts'], label: 'Kotlin', category: 'code', mimeType: 'text/x-kotlin', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'kotlin' },
  { ext: 'swift', label: 'Swift', category: 'code', mimeType: 'text/x-swift', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'swift' },
  { ext: 'c', aliases: ['h'], label: 'C Source', category: 'code', mimeType: 'text/x-c', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'c' },
  { ext: 'cpp', aliases: ['cc', 'cxx', 'hpp', 'hh'], label: 'C++ Source', category: 'code', mimeType: 'text/x-c++', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'cpp' },
  { ext: 'cs', label: 'C# Source', category: 'code', mimeType: 'text/x-csharp', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'csharp' },
  { ext: 'php', label: 'PHP', category: 'code', mimeType: 'text/x-php', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'php' },
  { ext: 'sql', label: 'SQL Query', category: 'code', mimeType: 'application/sql', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 20, isText: true, highlightLang: 'sql' },
  { ext: 'go', label: 'Go', category: 'code', mimeType: 'text/x-go', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'go' },
  { ext: 'rs', label: 'Rust', category: 'code', mimeType: 'text/x-rust', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'rust' },
  { ext: 'rb', label: 'Ruby', category: 'code', mimeType: 'text/x-ruby', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'ruby' },
  { ext: 'sh', aliases: ['bash', 'zsh'], label: 'Shell Script', category: 'code', mimeType: 'text/x-shellscript', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 5, isText: true, highlightLang: 'bash', limitationNote: 'Handled strictly as inert read-only text for analysis; Adi AI never executes uploaded scripts.' },
  { ext: 'bat', aliases: ['cmd'], label: 'Batch Script', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: false, supportsStorage: false, supportsExtraction: false, supportsNativeAi: false, isText: true, highlightLang: 'batch', limitationNote: 'Blocked from upload for security reasons.' },
  { ext: 'ps1', label: 'PowerShell Script', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: false, supportsStorage: false, supportsExtraction: false, supportsNativeAi: false, isText: true, highlightLang: 'powershell', limitationNote: 'Blocked from upload for security reasons.' },
  { ext: 'vue', label: 'Vue Component', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'html' },
  { ext: 'svelte', label: 'Svelte Component', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 15, isText: true, highlightLang: 'html' },
  { ext: 'graphql', aliases: ['gql'], label: 'GraphQL Schema', category: 'code', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 10, isText: true, highlightLang: 'graphql' },
  { ext: 'dockerfile', label: 'Dockerfile', category: 'config', mimeType: 'text/plain', previewKind: 'code', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 5, isText: true, highlightLang: 'docker' },

  // Archives
  { ext: 'zip', label: 'ZIP Archive', category: 'archive', mimeType: 'application/zip', previewKind: 'archive', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 50, isText: false },
  { ext: '7z', label: '7-Zip Archive', category: 'archive', mimeType: 'application/x-7z-compressed', previewKind: 'archive', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 50, isText: false, limitationNote: '7-Zip archives can be uploaded and stored, but in-app content inspection currently supports .zip archives.' },
  { ext: 'tar', label: 'TAR Archive', category: 'archive', mimeType: 'application/x-tar', previewKind: 'archive', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 50, isText: false, limitationNote: 'TAR archives can be uploaded and stored, but in-app content inspection currently supports .zip archives.' },
  { ext: 'gz', aliases: ['tgz'], label: 'GZIP Archive', category: 'archive', mimeType: 'application/gzip', previewKind: 'archive', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 50, isText: false, limitationNote: 'GZIP archives can be uploaded and stored, but in-app content inspection currently supports .zip archives.' },

  // Images
  { ext: 'png', label: 'PNG Image', category: 'image', mimeType: 'image/png', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'image/png', maxSizeMB: 25, isText: false },
  { ext: 'jpg', aliases: ['jpeg'], label: 'JPEG Image', category: 'image', mimeType: 'image/jpeg', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'image/jpeg', maxSizeMB: 25, isText: false },
  { ext: 'webp', label: 'WebP Image', category: 'image', mimeType: 'image/webp', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'image/webp', maxSizeMB: 25, isText: false },
  { ext: 'gif', label: 'GIF Image', category: 'image', mimeType: 'image/gif', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'image/gif', maxSizeMB: 25, isText: false },
  { ext: 'bmp', label: 'BMP Image', category: 'image', mimeType: 'image/bmp', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, geminiSupportedMime: 'image/png', maxSizeMB: 25, isText: false, limitationNote: 'Converted to PNG/WebP automatically before AI vision analysis.' },
  { ext: 'heic', label: 'HEIC Image', category: 'image', mimeType: 'image/heic', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, geminiSupportedMime: 'image/jpeg', maxSizeMB: 25, isText: false, limitationNote: 'Converted to JPEG automatically before preview and AI vision analysis.' },
  { ext: 'heif', label: 'HEIF Image', category: 'image', mimeType: 'image/heif', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, geminiSupportedMime: 'image/jpeg', maxSizeMB: 25, isText: false, limitationNote: 'Converted to JPEG automatically before preview and AI vision analysis.' },
  { ext: 'tiff', aliases: ['tif'], label: 'TIFF Image', category: 'image', mimeType: 'image/tiff', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, geminiSupportedMime: 'image/png', maxSizeMB: 25, isText: false, limitationNote: 'Converted to PNG/JPEG when supported by browser before AI vision analysis.' },
  { ext: 'ico', label: 'Icon Image', category: 'image', mimeType: 'image/x-icon', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, geminiSupportedMime: 'image/png', maxSizeMB: 10, isText: false, limitationNote: 'Converted to PNG automatically before AI vision analysis.' },
  { ext: 'avif', label: 'AVIF Image', category: 'image', mimeType: 'image/avif', previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, geminiSupportedMime: 'image/webp', maxSizeMB: 25, isText: false, limitationNote: 'Converted to WebP/JPEG automatically before AI vision analysis.' },

  // Audio
  { ext: 'mp3', label: 'MP3 Audio', category: 'audio', mimeType: 'audio/mpeg', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'audio/mpeg', maxSizeMB: 30, isText: false },
  { ext: 'wav', label: 'WAV Audio', category: 'audio', mimeType: 'audio/wav', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'audio/wav', maxSizeMB: 30, isText: false },
  { ext: 'ogg', label: 'OGG Audio', category: 'audio', mimeType: 'audio/ogg', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'audio/ogg', maxSizeMB: 30, isText: false },
  { ext: 'm4a', label: 'M4A Audio', category: 'audio', mimeType: 'audio/mp4', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'audio/mp4', maxSizeMB: 30, isText: false },
  { ext: 'aac', label: 'AAC Audio', category: 'audio', mimeType: 'audio/aac', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'audio/aac', maxSizeMB: 30, isText: false },
  { ext: 'flac', label: 'FLAC Audio', category: 'audio', mimeType: 'audio/flac', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'audio/flac', maxSizeMB: 30, isText: false },
  { ext: 'opus', label: 'Opus Audio', category: 'audio', mimeType: 'audio/opus', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'audio/ogg', maxSizeMB: 30, isText: false },
  { ext: 'wma', label: 'WMA Audio', category: 'audio', mimeType: 'audio/x-ms-wma', previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 30, isText: false, limitationNote: 'WMA audio is uploaded and stored safely; convert to MP3/WAV/M4A for AI audio analysis.' },

  // Video
  { ext: 'mp4', label: 'MP4 Video', category: 'video', mimeType: 'video/mp4', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'video/mp4', maxSizeMB: 80, isText: false },
  { ext: 'webm', label: 'WebM Video', category: 'video', mimeType: 'video/webm', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'video/webm', maxSizeMB: 80, isText: false },
  { ext: 'mov', label: 'MOV Video', category: 'video', mimeType: 'video/quicktime', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'video/quicktime', maxSizeMB: 80, isText: false },
  { ext: 'm4v', label: 'M4V Video', category: 'video', mimeType: 'video/mp4', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: 'video/mp4', maxSizeMB: 80, isText: false },
  { ext: 'mkv', label: 'MKV Video', category: 'video', mimeType: 'video/x-matroska', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 80, isText: false, limitationNote: 'MKV video is stored safely; representative frame preview is used when native playback/video API is unavailable.' },
  { ext: 'avi', label: 'AVI Video', category: 'video', mimeType: 'video/x-msvideo', previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: false, maxSizeMB: 80, isText: false, limitationNote: 'AVI video is stored safely; convert to MP4 or WebM for native AI video analysis.' },
];

const formatByExt = new Map<string, FileFormatSpec>();
const uniqueFormats: FileFormatSpec[] = [];

export function registerFileFormat(spec: FileFormatSpec): void {
  const normalizedExt = spec.ext.toLowerCase().replace(/^\./, '');
  const entry: FileFormatSpec = {
    supportsStorage: spec.supportsUpload,
    supportsExtraction: spec.isText,
    supportsNativeAi: false,
    maxSizeMB: spec.category === 'video' ? 80 : spec.category === 'audio' ? 30 : spec.category === 'image' ? 25 : 40,
    ...spec,
    ext: normalizedExt,
    mimeType: normalizeMimeType(spec.mimeType),
  };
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

export function getFormatCapabilities(filenameOrExt: string, mimeType = ''): FileCapabilities {
  const spec = resolveFormatFromFilename(filenameOrExt, mimeType);
  return {
    supportsUpload: spec.supportsUpload,
    supportsStorage: spec.supportsStorage ?? spec.supportsUpload,
    supportsExtraction: spec.supportsExtraction ?? spec.isText,
    supportsNativeAi: spec.supportsNativeAi ?? false,
    geminiSupportedMime: spec.geminiSupportedMime,
    maxSizeMB: spec.maxSizeMB ?? (spec.category === 'video' ? 80 : spec.category === 'audio' ? 30 : spec.category === 'image' ? 25 : 40),
    limitationNote: spec.limitationNote,
  };
}

export function resolveFormatFromFilename(filename: string, mimeType = ''): FileFormatSpec {
  const ext = extractExtension(filename);
  const direct = ext ? formatByExt.get(ext) : undefined;
  if (direct) return direct;

  const lowerMime = normalizeMimeType(mimeType);
  if (lowerMime && lowerMime !== 'application/octet-stream') {
    const matched = uniqueFormats.find((f) => f.mimeType.toLowerCase() === lowerMime);
    if (matched) return matched;
    if (lowerMime.startsWith('image/')) {
      const native = /^image\/(png|jpeg|webp|gif)$/.test(lowerMime);
      return { ext: ext || 'png', label: 'Image', category: 'image', mimeType: lowerMime, previewKind: 'image', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: native, geminiSupportedMime: native ? lowerMime : 'image/png', maxSizeMB: 25, isText: false };
    }
    if (lowerMime.startsWith('audio/')) {
      return { ext: ext || 'mp3', label: 'Audio', category: 'audio', mimeType: lowerMime, previewKind: 'audio', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: true, geminiSupportedMime: lowerMime, maxSizeMB: 30, isText: false };
    }
    if (lowerMime.startsWith('video/')) {
      return { ext: ext || 'mp4', label: 'Video', category: 'video', mimeType: lowerMime, previewKind: 'video', supportsCreate: false, supportsEdit: false, supportsUpload: true, supportsStorage: true, supportsExtraction: false, supportsNativeAi: /^video\/(mp4|webm|quicktime)$/.test(lowerMime), geminiSupportedMime: lowerMime, maxSizeMB: 80, isText: false };
    }
    if (lowerMime.startsWith('text/')) {
      return { ext: ext || 'txt', label: 'Text File', category: 'document', mimeType: lowerMime, previewKind: 'text', supportsCreate: true, supportsEdit: true, supportsUpload: true, supportsStorage: true, supportsExtraction: true, supportsNativeAi: false, maxSizeMB: 25, isText: true };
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
    supportsStorage: true,
    supportsExtraction: false,
    supportsNativeAi: false,
    maxSizeMB: 40,
    isText: false,
    limitationNote: 'This file type can be uploaded and stored, though automatic content analysis may not be available.',
  };
}

export function inferMimeTypeFromRegistry(filename: string, provided?: string): string {
  const normalized = normalizeMimeType(provided);
  if (normalized && normalized !== 'application/octet-stream') return normalized;
  const spec = getFormatSpec(filename);
  return spec ? spec.mimeType : 'application/octet-stream';
}

const HEIC_SIG_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);
const MP4_VIDEO_BRANDS = new Set(['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'mp71', 'dash', 'm4v ']);
const M4A_AUDIO_BRANDS = new Set(['m4a ', 'm4b ', 'm4p ']);

/**
 * Detects dangerous executable binary signatures (Windows PE/EXE, Linux ELF, macOS Mach-O)
 * to prevent MIME/extension spoofing.
 */
export function detectDangerousBinarySignature(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;
  // Windows PE / DOS MZ executable
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) {
    return 'PE/MZ executable';
  }
  // Linux ELF binary
  if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
    return 'ELF executable';
  }
  // macOS Mach-O (32/64-bit, big/little endian, fat binary)
  if (
    (bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfa && (bytes[3] === 0xce || bytes[3] === 0xcf)) ||
    (bytes[0] === 0xce && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe) ||
    (bytes[0] === 0xcf && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe) ||
    (bytes[0] === 0xca && bytes[1] === 0xfe && bytes[2] === 0xba && bytes[3] === 0xbe)
  ) {
    // Java .class also uses 0xCAFEBABE, both are disallowed executable binaries
    return 'Mach-O/Java binary';
  }
  return null;
}

/**
 * Detects canonical MIME type from leading binary magic bytes across images, documents,
 * archives, audio, and video formats.
 */
export function detectMimeBySignature(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;

  // PDF: %PDF-
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return 'application/pdf';
  }

  // PNG
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // BMP
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // ICO
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    return 'image/x-icon';
  }
  // TIFF
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return 'image/tiff';
  }

  // RIFF container: WebP, WAV, AVI
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    const fourcc = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (fourcc === 'WEBP') return 'image/webp';
    if (fourcc === 'WAVE') return 'audio/wav';
    if (fourcc === 'AVI ') return 'video/x-msvideo';
  }

  // ISO BMFF / ftyp box: HEIC, AVIF, MP4, MOV, M4A
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (HEIC_SIG_BRANDS.has(brand)) return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    if (M4A_AUDIO_BRANDS.has(brand)) return 'audio/mp4';
    if (MP4_VIDEO_BRANDS.has(brand)) return 'video/mp4';
    for (let offset = 16; offset + 4 <= Math.min(bytes.length, 64); offset += 4) {
      const compat = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]).toLowerCase();
      if (compat === 'avif' || compat === 'avis') return 'image/avif';
      if (HEIC_SIG_BRANDS.has(compat)) return 'image/heic';
      if (compat === 'qt  ') return 'video/quicktime';
      if (M4A_AUDIO_BRANDS.has(compat)) return 'audio/mp4';
    }
    return 'video/mp4';
  }

  // EBML container (WebM / Matroska MKV)
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const probeLen = Math.min(bytes.length, 128);
    let head = '';
    for (let i = 0; i < probeLen; i++) head += String.fromCharCode(bytes[i]);
    if (head.toLowerCase().includes('matroska')) return 'video/x-matroska';
    return 'video/webm';
  }

  // ZIP / OOXML / ODF / EPUB (all share PK signature)
  if (
    bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06) || (bytes[2] === 0x07 && bytes[3] === 0x08))
  ) {
    return 'application/zip';
  }

  // GZIP
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return 'application/gzip';
  }

  // 7-Zip
  if (bytes.length >= 6 && bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf && bytes[4] === 0x27 && bytes[5] === 0x1c) {
    return 'application/x-7z-compressed';
  }

  // Legacy OLE Compound File (.doc / .xls / .ppt)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1
  ) {
    return 'application/x-ole-storage';
  }

  // Audio signatures
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return 'audio/mpeg'; // ID3
  if (bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2)) return 'audio/mpeg';
  if (bytes[0] === 0xff && (bytes[1] === 0xf1 || bytes[1] === 0xf9)) return 'audio/aac';
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return 'audio/flac';
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'audio/ogg';

  // SVG / XML check (text header)
  if (bytes.length >= 5) {
    const sample = bytes.subarray(0, Math.min(bytes.length, 256));
    let head = '';
    for (let i = 0; i < sample.length; i++) head += String.fromCharCode(sample[i]);
    const trimmed = head.trimStart().toLowerCase();
    if (trimmed.startsWith('<svg') || (trimmed.startsWith('<?xml') && trimmed.includes('<svg'))) {
      return 'image/svg+xml';
    }
  }

  return null;
}

export function listRegisteredFormats(filter?: {
  category?: FileFormatCategory;
  supportsCreate?: boolean;
  supportsEdit?: boolean;
  supportsUpload?: boolean;
}): FileFormatSpec[] {
  return uniqueFormats.filter((f) => {
    if (filter?.category && f.category !== filter.category) return false;
    if (typeof filter?.supportsCreate === 'boolean' && f.supportsCreate !== filter.supportsCreate) return false;
    if (typeof filter?.supportsEdit === 'boolean' && f.supportsEdit !== filter.supportsEdit) return false;
    if (typeof filter?.supportsUpload === 'boolean' && f.supportsUpload !== filter.supportsUpload) return false;
    return true;
  });
}

export function isBlockedUploadExtension(filename: string): boolean {
  const ext = extractExtension(filename);
  return BLOCKED_EXECUTABLE_EXTENSIONS.has(ext) || BLOCKED_SCRIPT_UPLOAD_EXTENSIONS.has(ext);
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

