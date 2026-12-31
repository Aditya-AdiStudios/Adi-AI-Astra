export type ArtifactType =
  | 'zip'
  | 'pdf'
  | 'text'
  | 'code'
  | 'json'
  | 'csv'
  | 'html'
  | 'markdown'
  | 'xml'
  | 'yaml'
  | 'toml'
  | 'ini'
  | 'sql'
  | 'svg'
  | 'rtf'
  | 'odt'
  | 'ods'
  | 'odp'
  | 'epub'
  | 'srt'
  | 'vtt'
  | 'image'
  | 'audio'
  | 'video'
  | 'document'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'file'
  | 'other';

export type FileAgentAction =
  | 'understanding_request'
  | 'planning'
  | 'creating_structure'
  | 'creating_file'
  | 'validating'
  | 'creating_pdf'
  | 'creating_zip'
  | 'verifying_archive'
  | 'creating_artifact'
  | 'completed'
  | 'failed';

export interface FileAgentEvent {
  id: string;
  type: 'file_generation';
  action: FileAgentAction;
  status: 'queued' | 'running' | 'completed' | 'failed';
  message: string;
  metadata?: {
    filename?: string;
    path?: string;
    current?: number;
    total?: number;
    error?: string;
    size?: number;
    formattedSize?: string;
  };
  timestamp: number;
}

export interface ArtifactProgressStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed';
}

export interface ArtifactFile {
  path: string;
  content: string;
  size?: number;
  mimeType?: string;
}

export interface FileArtifact {
  id: string;
  name: string;
  title?: string;
  mimeType: string;
  size: number;
  formattedSize: string;
  downloadUrl?: string;
  signedDownloadUrl?: string;
  expiresAt?: number;
  previewUrl?: string;
  createdAt: number;
  fileType: ArtifactType;
  filesCount?: number;
  pageCount?: number;
  sheetCount?: number;
  slideCount?: number;
  version?: number;
  parentFileId?: string;
  serverFileId?: string;
  promptOrigin?: string;
  files?: ArtifactFile[];
  content?: string;
  language?: string;
  error?: string;
  isGenerating?: boolean;
  progressSteps?: ArtifactProgressStep[];
}

export interface FileManifestSheet {
  name?: string;
  headers?: string[];
  rows: Array<Array<string | number | boolean | null>>;
  formulas?: Record<string, string>;
  summaryRow?: boolean;
  colWidths?: number[];
}

export interface FileManifestSlide {
  title: string;
  subtitle?: string;
  bullets?: string[];
  content?: string;
  notes?: string;
  layout?: string;
}

export interface FileManifest {
  operation?: 'create_project' | 'create_file' | 'create_zip' | 'create_pdf';
  type: 'zip' | 'pdf' | 'file' | string;
  format?: string;
  filename: string;
  title?: string;
  subtitle?: string;
  author?: string;
  projectName?: string;
  files?: Array<{ path: string; content: string }>;
  content?: string;
  sheets?: FileManifestSheet[];
  slides?: FileManifestSlide[];
  slideTheme?: string;
  theme?: string;
  includeCoverPage?: boolean;
  includeToc?: boolean;
  includePageNumbers?: boolean;
  includeSummarySheet?: boolean;
  headerText?: string;
  footerText?: string;
  mimeType?: string;
  output?: {
    format?: string;
  };
}
