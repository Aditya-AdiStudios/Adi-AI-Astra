/**
 * Intelligent File Intent Detector for Adi AI / Astra.
 * Classifies natural-language requests (with optional attached file info)
 * into concrete universal file operations.
 */

export type FileIntentType =
  | 'CREATE_FILE'
  | 'EDIT_FILE'
  | 'CONVERT_FILE'
  | 'ANALYZE_FILE'
  | 'PREVIEW_FILE'
  | 'DOWNLOAD_FILE'
  | 'MERGE_FILES'
  | 'SPLIT_FILE'
  | 'COMPRESS_FILE'
  | 'GENERATE_PROJECT'
  | 'EXPORT_DATA'
  | 'NONE';

export type DocumentTemplateHint =
  | 'report'
  | 'study_notes'
  | 'proposal'
  | 'letter'
  | 'article'
  | 'documentation'
  | 'presentation'
  | 'spreadsheet'
  | 'resume'
  | 'invoice'
  | 'general';

export interface FileAttachmentHint {
  name?: string;
  mimeType?: string;
  size?: number;
}

export interface FileIntentResult {
  intent: FileIntentType;
  confidence: number;
  targetFormat?: string;
  sourceFormats?: string[];
  templateHint?: DocumentTemplateHint;
  suggestedOperations: string[];
  reason: string;
}

const FORMAT_PATTERNS: Array<{ format: string; regex: RegExp }> = [
  { format: 'pdf', regex: /\b(pdf|portable document)\b/i },
  { format: 'docx', regex: /\b(docx|word\s+(?:doc|document|file)|ms\s*word|microsoft\s*word)\b/i },
  { format: 'xlsx', regex: /\b(xlsx|excel|spreadsheet|workbook|xlxs)\b/i },
  { format: 'pptx', regex: /\b(pptx|powerpoint|slide\s*deck|presentation\s*(?:file|deck|slides)?|slides)\b/i },
  { format: 'odt', regex: /\b(odt|opendocument\s+text)\b/i },
  { format: 'ods', regex: /\b(ods|opendocument\s+spreadsheet)\b/i },
  { format: 'odp', regex: /\b(odp|opendocument\s+presentation)\b/i },
  { format: 'rtf', regex: /\b(rtf|rich\s+text)\b/i },
  { format: 'epub', regex: /\b(epub|ebook|e-book)\b/i },
  { format: 'csv', regex: /\b(csv|comma[\s-]separated)\b/i },
  { format: 'tsv', regex: /\b(tsv|tab[\s-]separated)\b/i },
  { format: 'json', regex: /\b(json|webmanifest|manifest\.json)\b/i },
  { format: 'xml', regex: /\b(xml)\b/i },
  { format: 'yaml', regex: /\b(yaml|yml)\b/i },
  { format: 'toml', regex: /\b(toml)\b/i },
  { format: 'ini', regex: /\b(\.ini|ini\s+file|cfg\s+file|conf\s+file)\b/i },
  { format: 'html', regex: /\b(html|webpage|web\s+page)\b/i },
  { format: 'md', regex: /\b(markdown|\.md\b|readme)\b/i },
  { format: 'txt', regex: /\b(plain\s*text|\.txt\b|text\s+file|notepad\s+file)\b/i },
  { format: 'svg', regex: /\b(svg|vector\s+(?:graphic|icon|diagram))\b/i },
  { format: 'srt', regex: /\b(srt|subrip)\b/i },
  { format: 'vtt', regex: /\b(vtt|webvtt)\b/i },
  { format: 'zip', regex: /\b(zip|archive|bundle\s+files|zip\s+file)\b/i },
  { format: 'py', regex: /\b(python\s+file|\.py\b)\b/i },
  { format: 'tsx', regex: /\b(tsx|react\s+component\s+file)\b/i },
  { format: 'ts', regex: /\b(typescript\s+file|\.ts\b)\b/i },
  { format: 'js', regex: /\b(javascript\s+file|\.js\b)\b/i },
  { format: 'sql', regex: /\b(sql\s+file|\.sql\b|schema\s+sql)\b/i },
  { format: 'sh', regex: /\b(shell\s+script|\.sh\b|bash\s+script)\b/i },
  { format: 'bat', regex: /\b(batch\s+file|\.bat\b)\b/i },
  { format: 'ps1', regex: /\b(powershell\s+script|\.ps1\b)\b/i },
];

function detectMentionedFormats(text: string): string[] {
  const found: string[] = [];
  for (const { format, regex } of FORMAT_PATTERNS) {
    if (regex.test(text) && !found.includes(format)) found.push(format);
  }
  return found;
}

function detectTemplateHint(text: string, targetFormat?: string): DocumentTemplateHint | undefined {
  if (/\b(study\s+notes?|revision|exam\s+notes?|chapter\s+notes?|flashcards?|key\s+questions|short[\s-]answer)\b/i.test(text)) return 'study_notes';
  if (/\b(invoice|bill|receipt|quotation|quote)\b/i.test(text)) return 'invoice';
  if (/\b(resume|cv|curriculum\s+vitae)\b/i.test(text)) return 'resume';
  if (/\b(proposal|pitch|rfp|business\s+plan)\b/i.test(text)) return 'proposal';
  if (/\b(report|whitepaper|analysis|findings|quarterly|annual\s+report)\b/i.test(text)) return 'report';
  if (/\b(letter|cover\s+letter|resignation|application\s+letter)\b/i.test(text)) return 'letter';
  if (/\b(documentation|technical\s+doc|api\s+doc|handbook|manual|guide|readme)\b/i.test(text)) return 'documentation';
  if (/\b(article|essay|blog|post|newsletter)\b/i.test(text)) return 'article';
  if (targetFormat === 'pptx' || targetFormat === 'odp') return 'presentation';
  if (targetFormat === 'xlsx' || targetFormat === 'ods' || targetFormat === 'csv') return 'spreadsheet';
  return 'general';
}

function getAttachmentFormats(attachments: FileAttachmentHint[]): string[] {
  const exts: string[] = [];
  for (const a of attachments) {
    const name = String(a?.name || '').toLowerCase();
    const dot = name.lastIndexOf('.');
    if (dot !== -1) {
      const ext = name.slice(dot + 1);
      if (ext && !exts.includes(ext)) exts.push(ext);
    }
  }
  return exts;
}

export function detectFileIntent(userText: string, attachments: FileAttachmentHint[] = []): FileIntentResult {
  const text = String(userText || '').trim();
  const hasAttachments = attachments.length > 0;
  const sourceFormats = getAttachmentFormats(attachments);
  const mentionedFormats = detectMentionedFormats(text);

  if (!text && !hasAttachments) {
    return { intent: 'NONE', confidence: 0, suggestedOperations: [], reason: 'Empty input' };
  }

  if (/\b(merge|combine|join|concatenate)\b/i.test(text) && (mentionedFormats.includes('pdf') || sourceFormats.includes('pdf') || attachments.length >= 2 || /\bfiles?\b/i.test(text))) {
    const fmt = mentionedFormats.includes('pdf') || sourceFormats.includes('pdf') ? 'pdf' : 'zip';
    return { intent: 'MERGE_FILES', confidence: 0.94, targetFormat: fmt, sourceFormats, suggestedOperations: fmt === 'pdf' ? ['pdf_merge', 'validate_output', 'generate_download'] : ['create_zip', 'generate_download'], reason: `User requested merging multiple files into ${fmt.toUpperCase()}.` };
  }

  if (/\b(split|separate|extract\s+pages?|break\s+up)\b/i.test(text) && (mentionedFormats.includes('pdf') || sourceFormats.includes('pdf'))) {
    return { intent: 'SPLIT_FILE', confidence: 0.92, targetFormat: 'pdf', sourceFormats, suggestedOperations: ['pdf_split', 'create_zip_optional', 'generate_download'], reason: 'User requested splitting a PDF into separate pages or ranges.' };
  }

  if (/\b(compress|shrink|reduce\s+(?:the\s+)?(?:file\s+)?size|optimize\s+pdf)\b/i.test(text) && (mentionedFormats.includes('pdf') || sourceFormats.includes('pdf') || /\bzip\b/i.test(text))) {
    const fmt = mentionedFormats.includes('zip') ? 'zip' : 'pdf';
    return { intent: 'COMPRESS_FILE', confidence: 0.9, targetFormat: fmt, sourceFormats, suggestedOperations: [fmt === 'pdf' ? 'pdf_compress' : 'create_zip', 'generate_download'], reason: `User requested compressing file size as ${fmt.toUpperCase()}.` };
  }

  const convertMatch = text.match(/\b(?:convert|export|turn|change|save|transform|extract\s+tables?\s+(?:from|into|to))\b[\s\S]{0,60}\b(?:to|into|as)\s+(?:\.?)(pdf|docx|doc|xlsx|xls|pptx|ppt|odt|ods|odp|rtf|epub|csv|tsv|json|xml|yaml|yml|html|md|markdown|txt|text|svg|srt|vtt|zip)\b/i);
  if (convertMatch) {
    let target = convertMatch[1].toLowerCase();
    if (target === 'markdown') target = 'md';
    if (target === 'text') target = 'txt';
    if (target === 'yml') target = 'yaml';
    return { intent: 'CONVERT_FILE', confidence: 0.95, targetFormat: target, sourceFormats, templateHint: detectTemplateHint(text, target), suggestedOperations: ['parse_source', 'convert_format', 'verify_output', 'generate_download'], reason: `User explicitly asked to convert or extract content into .${target}.` };
  }

  if (/\b(generate|create|build|scaffold|make|package)\b/i.test(text) && /\b(project|multi[\s-]file|starter\s+repo|folder\s+structure|codebase|boilerplate|pwa\s+files|full\s+project|complete\s+app)\b/i.test(text) && (mentionedFormats.includes('zip') || /\b(download|archive|repo|files|structure|readme)\b/i.test(text))) {
    return { intent: 'GENERATE_PROJECT', confidence: 0.9, targetFormat: 'zip', sourceFormats, templateHint: 'documentation', suggestedOperations: ['plan_file_tree', 'validate_syntax', 'generate_readme', 'create_zip', 'generate_download'], reason: 'User asked for a multi-file structured project packaged for download.' };
  }

  if (/\b(export|dump|download)\b/i.test(text) && /\b(table|data|dataset|rows|results|records)\b/i.test(text) && mentionedFormats.length > 0) {
    const target = mentionedFormats[0];
    return { intent: 'EXPORT_DATA', confidence: 0.89, targetFormat: target, sourceFormats, templateHint: 'spreadsheet', suggestedOperations: ['structure_data', 'create_file', 'generate_download'], reason: `User asked to export structured data as .${target}.` };
  }

  const editVerb = /\b(edit|modify|update|revise|rewrite|fix\s+(?:grammar|formatting|typos|bugs|errors)|add\s+(?:an?\s+)?(?:intro|introduction|page\s+numbers?|headers?|footers?|sheet|tab|column|slide|section|summary|chart|conclusion|watermark)|insert|append|remove|replace|reformat|clean\s+up|polish|translate)\b/i.test(text);
  const explicitTargetRef =
    /\b(this|the|my|uploaded|existing)\s+(?:pdf|docx|word|doc|excel|xlsx|spreadsheet|workbook|pptx|powerpoint|presentation|slides?|file|document|code|script|csv)\b/i.test(text) ||
    /\b\w[\w.-]*\.(?:pdf|docx|xlsx|pptx|odt|ods|odp|csv|md|txt|json|xml|html|rtf|srt|vtt|py|ts|tsx|js|sql)\b/i.test(text);
  if (editVerb && (hasAttachments || explicitTargetRef)) {
    const target = mentionedFormats[0] || sourceFormats[0];
    return { intent: 'EDIT_FILE', confidence: 0.91, targetFormat: target, sourceFormats, templateHint: detectTemplateHint(text, target), suggestedOperations: ['load_original', 'preserve_original', 'apply_edit', 'create_new_version', 'generate_download'], reason: `User requested modifying an existing ${target ? target.toUpperCase() : ''} file while preserving the original.` };
  }

  if (/\b(preview|open|view|show\s+contents?|inspect)\b/i.test(text) && (hasAttachments || /\b(file|pdf|docx|xlsx|pptx|zip|document)\b/i.test(text))) {
    return { intent: 'PREVIEW_FILE', confidence: 0.85, sourceFormats, suggestedOperations: ['read_metadata', 'render_preview'], reason: 'User asked to preview or inspect a file.' };
  }

  if (/\b(download\s+(?:link|file|again|as|it)|give\s+me\s+the\s+download)\b/i.test(text)) {
    return { intent: 'DOWNLOAD_FILE', confidence: 0.84, targetFormat: mentionedFormats[0], sourceFormats, suggestedOperations: ['mint_signed_url', 'trigger_download'], reason: 'User asked to download a generated or stored file.' };
  }

  const createVerb = /\b(create|generate|make|build|write|prepare|produce|design|draft|compile|save\s+as|give\s+me|send\s+me|need\s+an?)\b/i.test(text);
  const explicitFileCue = /\b(file|downloadable|document|workbook|spreadsheet|deck|presentation|notes|report|invoice|resume|template|archive|manifest|subtitle|subtitles|ebook|script)\b/i.test(text);
  if (createVerb && mentionedFormats.length > 0 && (explicitFileCue || /\b(pdf|docx|xlsx|pptx|odt|ods|odp|rtf|epub|csv|srt|vtt|zip|webmanifest)\b/i.test(text))) {
    const target = mentionedFormats[0];
    return { intent: 'CREATE_FILE', confidence: 0.93, targetFormat: target, sourceFormats, templateHint: detectTemplateHint(text, target), suggestedOperations: ['design_structure', 'generate_file', 'validate_output', 'generate_download'], reason: `User asked to create a downloadable .${target} file.` };
  }

  if (hasAttachments && /\b(analy[sz]e|summari[sz]e|explain|review|compare|extract|find|search|audit|check|read|what\s+is\s+in|insights?)\b/i.test(text)) {
    return { intent: 'ANALYZE_FILE', confidence: 0.86, sourceFormats, suggestedOperations: ['extract_content', 'analyze_data'], reason: 'User asked to analyze or summarize an attached file.' };
  }

  return { intent: 'NONE', confidence: 0, sourceFormats, suggestedOperations: [], reason: 'Standard conversational request.' };
}
