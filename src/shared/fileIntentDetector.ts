export type FileIntentOperation =
  | 'create'
  | 'edit'
  | 'convert'
  | 'merge_pdf'
  | 'split_pdf'
  | 'compress_pdf'
  | 'annotate_pdf'
  | 'create_zip'
  | 'none';

export interface FileIntentResult {
  shouldGenerateFile: boolean;
  isExplicitTrigger: boolean;
  operation: FileIntentOperation;
  requestedFormats: string[];
  wantsZip: boolean;
  wantsPdf: boolean;
  wantsSpreadsheet: boolean;
  wantsDocument: boolean;
  wantsPresentation: boolean;
  wantsEditOrConvert: boolean;
}

const NON_CODE_FILE_FORMATS = new Set([
  'pdf',
  'docx',
  'doc',
  'odt',
  'rtf',
  'epub',
  'xlsx',
  'xls',
  'ods',
  'csv',
  'tsv',
  'pptx',
  'ppt',
  'odp',
  'zip',
  'srt',
  'vtt',
]);

/**
 * Classifies natural-language user prompts to decide whether the AI should create,
 * edit, convert, or bundle downloadable files vs. replying with normal inline chat/code blocks.
 *
 * Preserves chat code-block behavior for ordinary coding prompts like
 * "write a python script to sort a list" or "create a React button component".
 */
export function detectFileIntent(text: string): FileIntentResult {
  const empty: FileIntentResult = {
    shouldGenerateFile: false,
    isExplicitTrigger: false,
    operation: 'none',
    requestedFormats: [],
    wantsZip: false,
    wantsPdf: false,
    wantsSpreadsheet: false,
    wantsDocument: false,
    wantsPresentation: false,
    wantsEditOrConvert: false,
  };
  if (!text || !text.trim()) return empty;

  const lower = text.toLowerCase();
  const hasLkTrigger = lower.includes('lk!');
  const wantsZip =
    /\bzip\b|\.zip\b|\bproject\s+archive\b|\bmulti[-\s]?file\s+(?:project|package|bundle)\b|\bpackage\s+(?:into|as|in)\s+(?:a\s+)?zip\b|\bbundle\s+(?:these|files|project)\b/i.test(
      lower
    );
  const wantsDownload =
    /\bdownload(?:able)?\b|\bdownload\s+link\b|\bfile\s+card\b|\bgenerate\s+(?:a\s+)?file\b|\bcreate\s+(?:a\s+)?file\b|\bsave\s+(?:this|it|as|to)\b|\bexport\s+(?:this|it|as|to)\b/i.test(
      lower
    );

  const requestedFormats = new Set<string>();
  const addFmt = (fmt: string) => requestedFormats.add(fmt);

  // Documents & Reports
  if (/\bpdf\b|\.pdf\b/i.test(lower)) addFmt('pdf');
  if (/\bdocx\b|\.docx\b|\bword\s+(?:doc|document|file)\b|\bmicrosoft\s+word\b/i.test(lower)) addFmt('docx');
  if (/\bodt\b|\.odt\b|\bopendocument\s+text\b/i.test(lower)) addFmt('odt');
  if (/\brtf\b|\.rtf\b|\brich\s+text\s+(?:file|format|document)\b/i.test(lower)) addFmt('rtf');
  if (/\bepub\b|\.epub\b|\be[-\s]?book\s+file\b/i.test(lower)) addFmt('epub');

  // Spreadsheets & Data
  if (/\bxlsx\b|\.xlsx\b|\bexcel(?:\s+(?:file|sheet|spreadsheet|workbook|budget|tracker|table|report))?\b/i.test(lower)) {
    addFmt('xlsx');
  }
  if (/\bods\b|\.ods\b|\bopendocument\s+spreadsheet\b/i.test(lower)) addFmt('ods');
  if (/\bspreadsheet\b|\bworkbook\b/i.test(lower) && !requestedFormats.has('xlsx') && !requestedFormats.has('ods')) {
    addFmt('xlsx');
  }
  if (/\bcsv\b|\.csv\b/i.test(lower)) addFmt('csv');

  // Presentations
  if (/\bpptx\b|\.pptx\b|\bpowerpoint\b|\bslide\s*deck\b|\bpresentation\s+(?:file|deck|slides|in\s+pptx|as\s+pptx)\b/i.test(lower)) {
    addFmt('pptx');
  }
  if (/\bodp\b|\.odp\b|\bopendocument\s+presentation\b/i.test(lower)) addFmt('odp');

  // Subtitles
  if (/\bsrt\b|\.srt\b|\bsubtitle\s+file\b/i.test(lower)) addFmt('srt');
  if (/\bvtt\b|\.vtt\b|\bwebvtt\b/i.test(lower)) addFmt('vtt');

  // Structured text / markup / SVG / config / code ONLY when phrased as file/export/save/download creation
  const explicitTextFileMatch = lower.match(
    /\.(md|txt|json|xml|yaml|yml|toml|ini|sql|html|htm|svg|py|ts|tsx|js|jsx|css|sh|ps1|java|cpp|c|go|rs|php|rb|swift|kt)\b/gi
  );
  if (explicitTextFileMatch && (wantsDownload || /\b(?:create|generate|make|build|export|save|prepare|convert)\b/i.test(lower))) {
    for (const m of explicitTextFileMatch) {
      addFmt(m.replace('.', '').toLowerCase());
    }
  }
  if (/\bmarkdown\s+file\b|\breadme\.md\b|\bplain\s+text\s+file\b/i.test(lower)) {
    addFmt(/\breadme|markdown\b/i.test(lower) ? 'md' : 'txt');
  }
  if (wantsZip) addFmt('zip');

  // Detect operations
  const isMergePdf = /\bmerge\b[\s\S]{0,30}\bpdf\b|\bcombine\b[\s\S]{0,30}\bpdf\b/i.test(lower);
  const isSplitPdf = /\bsplit\b[\s\S]{0,30}\bpdf\b|\bextract\s+pages\b/i.test(lower);
  const isCompressPdf = /\bcompress\b[\s\S]{0,30}\bpdf\b|\bshrink\b[\s\S]{0,30}\bpdf\b|\breduce\s+(?:the\s+)?pdf\s+size\b/i.test(lower);
  const isAnnotatePdf = /\b(?:watermark|page\s*numbers?|header|footer)\b[\s\S]{0,30}\bpdf\b|\bpdf\b[\s\S]{0,30}\b(?:watermark|page\s*numbers?)\b/i.test(lower);
  const isConvert =
    /\bconvert\s+(?:this|the|my|it|a|an|file|doc|pdf|docx|xlsx|pptx|csv|json|md|txt|html)?[\s\S]{0,40}\b(?:to|into)\s+\.?(pdf|docx|xlsx|pptx|csv|json|md|txt|html|xml|rtf|odt|ods|odp|epub|srt|vtt)\b/i.test(
      lower
    ) ||
    /\bexport\s+(?:this|the|my|it)?[\s\S]{0,30}\b(?:as|to)\s+\.?(pdf|docx|xlsx|pptx|csv|json|md|txt|html|xml|rtf|odt|ods|odp|epub|zip)\b/i.test(
      lower
    );

  const isEdit =
    /\b(edit|modify|update|revise|add\s+(?:a\s+)?(?:page|section|intro|introduction|sheet|row|column|slide|bullet|header|footer|watermark)|replace\s+(?:in|inside)|append\s+to)\s+(?:this|the|my|uploaded|attached)?\s*(?:file|document|doc|pdf|docx|xlsx|excel|spreadsheet|pptx|powerpoint|deck|presentation|csv|json|md|txt)\b/i.test(
      lower
    );

  // Exclude purely conversational coding prompts unless user explicitly asks for downloadable file/zip/non-code document
  const hasNonCodeFormat = Array.from(requestedFormats).some((f) => NON_CODE_FILE_FORMATS.has(f));
  const hasCreationVerb =
    /\b(create|make|generate|build|prepare|write|draft|produce|turn\s+into|save|export|convert|bundle|package|merge|split|compress|edit|update|add)\b/i.test(
      lower
    );

  // Also detect natural phrasing like "short notes in PDF", "report as DOCX", "budget in Excel", "slides in PPTX"
  const hasInAsFormatPhrase =
    /\b(in|as|into|to)\s+(?:a\s+|an\s+)?\.?(pdf|docx|word\s+doc(?:ument)?|excel|xlsx|spreadsheet|pptx|powerpoint|odt|ods|odp|rtf|epub|csv|srt|vtt|zip)\b/i.test(
      lower
    );

  const shouldGenerateFile = Boolean(
    hasLkTrigger ||
      wantsZip ||
      wantsDownload ||
      isMergePdf ||
      isSplitPdf ||
      isCompressPdf ||
      isAnnotatePdf ||
      isConvert ||
      isEdit ||
      (hasNonCodeFormat && (hasCreationVerb || hasInAsFormatPhrase)) ||
      (requestedFormats.size > 0 && hasInAsFormatPhrase && !/\bwrite\s+(?:a\s+)?(?:python|javascript|typescript|react|html|css|java|c\+\+)\s+(?:code|script|program|function|component)\b/i.test(lower))
  );

  let operation: FileIntentOperation = 'none';
  if (isMergePdf) operation = 'merge_pdf';
  else if (isSplitPdf) operation = 'split_pdf';
  else if (isCompressPdf) operation = 'compress_pdf';
  else if (isAnnotatePdf) operation = 'annotate_pdf';
  else if (isConvert) operation = 'convert';
  else if (isEdit) operation = 'edit';
  else if (wantsZip) operation = 'create_zip';
  else if (shouldGenerateFile) operation = 'create';

  return {
    shouldGenerateFile,
    isExplicitTrigger: hasLkTrigger || wantsDownload || wantsZip,
    operation,
    requestedFormats: Array.from(requestedFormats),
    wantsZip,
    wantsPdf: requestedFormats.has('pdf'),
    wantsSpreadsheet: requestedFormats.has('xlsx') || requestedFormats.has('ods') || requestedFormats.has('csv'),
    wantsDocument:
      requestedFormats.has('docx') ||
      requestedFormats.has('odt') ||
      requestedFormats.has('rtf') ||
      requestedFormats.has('epub') ||
      requestedFormats.has('pdf'),
    wantsPresentation: requestedFormats.has('pptx') || requestedFormats.has('odp'),
    wantsEditOrConvert: isEdit || isConvert || isMergePdf || isSplitPdf || isCompressPdf || isAnnotatePdf,
  };
}
