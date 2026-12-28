export type RichContentType =
  | "email"
  | "letter"
  | "article"
  | "essay"
  | "passage"
  | "lyrics"
  | "plan"
  | "social_post"
  | "chat_message"
  | "professional_message"
  | "prompt"
  | "notes"
  | "report"
  | "documentation"
  | "code"
  | "general_text";

export type RichContentFormat = "markdown" | "plain" | "code" | "diagram";

export interface EmailParts {
  headers: Array<{ label: string; value: string }>;
  subject?: string;
  greeting?: string;
  body: string;
  closing?: string;
  signature?: string;
}

export interface DetectedRichContent {
  contentType: RichContentType;
  label: string;
  title: string;
  subtitle?: string;
  format: RichContentFormat;
  content: string;
  isStructuredEnvelope: boolean;
  emailParts?: EmailParts;
}

export const CONTENT_TYPE_LABELS: Record<RichContentType, string> = {
  email: "Email",
  letter: "Letter",
  article: "Article",
  essay: "Essay",
  passage: "Passage",
  lyrics: "Lyrics",
  plan: "Plan",
  social_post: "Post",
  chat_message: "Message",
  professional_message: "Message",
  prompt: "Prompt",
  notes: "Notes",
  report: "Report",
  documentation: "Documentation",
  code: "Code",
  general_text: "Text",
};

const VALID_CONTENT_TYPES = new Set<RichContentType>(
  Object.keys(CONTENT_TYPE_LABELS) as RichContentType[]
);

const EXPLICIT_CODE_LANGUAGES = new Set([
  "js",
  "jsx",
  "javascript",
  "ts",
  "tsx",
  "typescript",
  "py",
  "python",
  "cs",
  "csharp",
  "java",
  "kt",
  "kotlin",
  "swift",
  "go",
  "golang",
  "rs",
  "rust",
  "c",
  "cpp",
  "cc",
  "h",
  "hpp",
  "php",
  "rb",
  "ruby",
  "sql",
  "html",
  "htm",
  "xml",
  "css",
  "scss",
  "sass",
  "less",
  "bash",
  "sh",
  "shell",
  "zsh",
  "powershell",
  "ps1",
  "cmd",
  "bat",
  "yaml",
  "yml",
  "json",
  "jsonc",
  "json5",
  "toml",
  "ini",
  "env",
  "dockerfile",
  "docker",
  "graphql",
  "gql",
  "prisma",
  "glsl",
  "hlsl",
  "shader",
  "lua",
  "r",
  "matlab",
  "dart",
  "scala",
  "perl",
  "makefile",
  "cmake",
  "diff",
  "patch",
  "regex",
  "solidity",
  "sol",
  "vue",
  "svelte",
  "astro",
  "csv",
  "tsv",
]);

const DIAGRAM_LANGUAGES = new Set([
  "diagram",
  "mermaid",
  "ascii",
  "art",
  "flowchart",
  "chart",
  "tree",
  "plantuml",
  "dot",
]);

const HINT_TO_CONTENT_TYPE: Record<string, RichContentType> = {
  email: "email",
  mail: "email",
  letter: "letter",
  cover_letter: "letter",
  application: "letter",
  resignation: "letter",
  article: "article",
  blog: "article",
  essay: "essay",
  passage: "passage",
  paragraph: "passage",
  story: "passage",
  speech: "passage",
  lyrics: "lyrics",
  lyric: "lyrics",
  song: "lyrics",
  poem: "lyrics",
  poetry: "lyrics",
  social_post: "social_post",
  post: "social_post",
  caption: "social_post",
  chat_message: "chat_message",
  message: "professional_message",
  professional_message: "professional_message",
  prompt: "prompt",
  notes: "notes",
  note: "notes",
  study: "notes",
  summary: "notes",
  report: "report",
  documentation: "documentation",
  docs: "documentation",
  doc: "documentation",
  readme: "documentation",
  spec: "documentation",
  plan: "plan",
  roadmap: "plan",
  itinerary: "plan",
  schedule: "plan",
};

const BOX_DRAWING_RE = /[┌─│└├┤┼┬┴═║╔╗╚╝▼▲►◄→←↑↓╭╮╯╰╋━┃]/;

const GREETING_LINE_RE =
  /^(dear|hi|hello|hey|greetings|respected|good\s+(?:morning|afternoon|evening)|to\s+whom\s+it\s+may\s+concern)\b[^\n]{0,80}[,:]\s*$/i;

const CLOSING_LINE_RE =
  /^(best\s+regards|warm\s+regards|kind\s+regards|with\s+regards|regards|sincerely|yours\s+sincerely|yours\s+faithfully|yours\s+truly|best\s+wishes|best|thanks\s+and\s+regards|thank\s+you|thanks|cheers|respectfully|cordially|warmly|take\s+care)[,.!]?\s*$/i;

const EMAIL_HEADER_RE = /^(subject|to|from|cc|bcc|date)\s*:\s*(.+)$/i;

/**
 * Safe URL transform blocking javascript:, vbscript:, data:text/html, etc.
 */
export function safeMarkdownUrlTransform(url: string): string {
  const trimmed = String(url || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("#") || trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase().replace(/[\s\u0000-\u001f]/g, "");
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:")
  ) {
    return "";
  }
  if (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:")
  ) {
    return trimmed;
  }
  // Allow relative domain/path without dangerous scheme
  if (!/^[a-z][a-z0-9+.-]*:/i.test(lower)) {
    return trimmed;
  }
  return "";
}

/**
 * Attempts to parse an internal structured envelope:
 * { "contentType": "article", "title": "...", "content": "...", "format": "markdown" }
 */
export function parseStructuredContentEnvelope(
  raw: string
): Partial<DetectedRichContent> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  if (!trimmed.includes('"content"') || !trimmed.includes('"contentType"')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.content !== "string" ||
      typeof parsed.contentType !== "string"
    ) {
      return null;
    }
    const rawType = parsed.contentType.trim().toLowerCase() as RichContentType;
    if (!VALID_CONTENT_TYPES.has(rawType)) return null;
    const rawFormat =
      typeof parsed.format === "string"
        ? (parsed.format.trim().toLowerCase() as RichContentFormat)
        : "markdown";
    const format: RichContentFormat =
      rawFormat === "plain" || rawFormat === "code" || rawFormat === "diagram"
        ? rawFormat
        : "markdown";
    return {
      contentType: rawType,
      label: CONTENT_TYPE_LABELS[rawType],
      title: typeof parsed.title === "string" ? parsed.title.trim() : "",
      subtitle: typeof parsed.subtitle === "string" ? parsed.subtitle.trim() : undefined,
      format,
      content: parsed.content,
      isStructuredEnvelope: true,
    };
  } catch {
    return null;
  }
}

/**
 * Checks whether raw text looks like actual executable source code rather than
 * natural prose or a prompt that merely mentions technical words (e.g., "C#", "Rigidbody").
 */
export function isLikelySourceCode(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const lines = trimmed.split(/\r?\n/);

  // Strong prose/prompt signals immediately rule out raw source code
  if (
    /^(write|create|build|design|generate|act\s+as|you\s+are|draft|compose|explain|summarize|dear|hi|hello|subject\s*:)/i.test(
      trimmed
    )
  ) {
    // Unless it's clearly a SQL/code line like `CREATE TABLE ...`
    if (!/^(create\s+(?:table|index|view|function|procedure|database)\b|select\s+.+\s+from\b)/i.test(trimmed)) {
      return false;
    }
  }

  let codeLineScore = 0;
  let proseLineScore = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Clear code statements
    if (
      /^(using\s+[\w.]+;|namespace\s+[\w.]+|import\s+.+from\s+|from\s+[\w.]+\s+import\s+|export\s+(?:default\s+)?(?:function|class|const|let|interface|type)\b|#include\s*[<"]|package\s+[\w.]+;?|public\s+(?:class|struct|interface|enum|static|void|async|override)\b|private\s+(?:class|struct|readonly|static|void|float|int|bool|string|GameObject|Transform|Rigidbody)\b|protected\s+|def\s+\w+\s*\(|function\s+\w+\s*\(|const\s+\w+\s*[:=]|let\s+\w+\s*[:=]|var\s+\w+\s*[:=]|class\s+\w+|if\s*\(.+\)\s*\{?|for\s*\(.+\)\s*\{?|while\s*\(.+\)\s*\{?|return\b.*;|\}\s*(?:else|catch|finally)?\s*\{?|\/\/|\/\*|\*\/|\[SerializeField\]|@[A-Za-z_]\w*)/.test(
        line
      )
    ) {
      codeLineScore += 2;
      continue;
    }

    if (/[;{}]\s*$/.test(line) && !/^[-*•]\s/.test(line)) {
      codeLineScore += 1;
    }

    // Clear natural-language prose lines (bullets starting with capitalized verb/sentence, sentences ending in period without `;`)
    if (
      /^[-*•]\s+[A-Z][a-z]+/.test(line) ||
      (/^[A-Z][^.!?{};=]{18,}[.!?]\s*$/.test(line) && !line.includes("();"))
    ) {
      proseLineScore += 2;
    }
  }

  const nonEmpty = lines.filter((l) => l.trim().length > 0).length;
  if (nonEmpty === 0) return false;

  // Require clear majority of code lines and minimal prose dominance
  if (codeLineScore >= 4 && codeLineScore > proseLineScore * 1.5) return true;
  if (nonEmpty <= 4 && codeLineScore >= 2 && proseLineScore === 0) return true;
  return false;
}

/**
 * Checks whether raw text is an ASCII / box-drawing diagram.
 */
export function isLikelyAsciiDiagram(text: string): boolean {
  const matches = text.match(new RegExp(BOX_DRAWING_RE.source, "g"));
  if (!matches || matches.length < 3) return false;
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const diagramLines = lines.filter((l) => BOX_DRAWING_RE.test(l)).length;
  return diagramLines >= 2 || matches.length >= 6;
}

/**
 * Extracts structured parts of an email (Subject/To/From/Greeting/Body/Closing/Signature).
 */
export function parseEmailParts(raw: string): EmailParts {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const headers: Array<{ label: string; value: string }> = [];
  let subject: string | undefined;
  let i = 0;

  // Skip leading blank lines
  while (i < lines.length && !lines[i].trim()) i++;

  // Parse leading header lines (Subject:, To:, From:, Cc:, etc.)
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      if (headers.length > 0) {
        i++;
        break;
      }
      i++;
      continue;
    }
    const cleanLine = line.replace(/^\*\*|\*\*$/g, "").replace(/\*\*/g, "");
    const m = cleanLine.match(EMAIL_HEADER_RE);
    if (m) {
      const label = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
      const value = m[2].trim();
      headers.push({ label, value });
      if (label.toLowerCase() === "subject") subject = value;
      i++;
    } else {
      break;
    }
  }

  // Skip blank lines before greeting
  while (i < lines.length && !lines[i].trim()) i++;

  let greeting: string | undefined;
  if (i < lines.length && GREETING_LINE_RE.test(lines[i].trim())) {
    greeting = lines[i].trim();
    i++;
    while (i < lines.length && !lines[i].trim()) i++;
  }

  // Scan backwards for closing + signature block
  let end = lines.length - 1;
  while (end >= i && !lines[end].trim()) end--;

  let closingIdx = -1;
  // Look within the last 8 non-empty lines for a closing phrase
  let nonEmptySeen = 0;
  for (let k = end; k >= i && nonEmptySeen < 8; k--) {
    const line = lines[k].trim();
    if (!line) continue;
    nonEmptySeen++;
    if (CLOSING_LINE_RE.test(line.replace(/^\*\*|\*\*$/g, ""))) {
      closingIdx = k;
      break;
    }
  }

  let closing: string | undefined;
  let signature: string | undefined;
  let bodyEnd = end;

  if (closingIdx !== -1 && closingIdx > i) {
    closing = lines[closingIdx].trim();
    const sigLines = lines
      .slice(closingIdx + 1, end + 1)
      .map((l) => l.trimEnd())
      .join("\n")
      .trim();
    if (sigLines) signature = sigLines;
    bodyEnd = closingIdx - 1;
  }

  const body = lines
    .slice(i, bodyEnd + 1)
    .join("\n")
    .trim();

  return {
    headers,
    subject,
    greeting,
    body: body || raw.trim(),
    closing,
    signature,
  };
}

function extractTitleAndSubtitle(content: string): { title: string; subtitle?: string } {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let title = "";
  let titleIdx = -1;

  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const hMatch = line.match(/^#{1,2}\s+(.+?)\s*$/);
    if (hMatch) {
      title = hMatch[1].replace(/\*\*/g, "").trim();
      titleIdx = i;
      break;
    }
    const boldTitleMatch = line.match(/^\*\*(.{3,90})\*\*$/);
    if (boldTitleMatch && i === 0) {
      title = boldTitleMatch[1].trim();
      titleIdx = i;
      break;
    }
    if (i === 0 && line.length <= 90 && !/[.!?]$/.test(line) && !/^[-*•]\s/.test(line)) {
      title = line.replace(/\*\*/g, "").trim();
      titleIdx = i;
      break;
    }
    break;
  }

  let subtitle: string | undefined;
  if (titleIdx !== -1) {
    for (let j = titleIdx + 1; j < Math.min(lines.length, titleIdx + 4); j++) {
      const line = lines[j].trim();
      if (!line) continue;
      if (/^([*_])([^*\n_]{8,140})\1$/.test(line)) {
        subtitle = line.slice(1, -1).trim();
      } else if (/^###\s+/.test(line) || /^##\s+/.test(line)) {
        break;
      } else if (line.length >= 12 && line.length <= 120 && !/[.!?]$/.test(line) && !/^[-*•\d]/.test(line)) {
        // Short standalone tagline directly under an H1 title
        if (/^#{1}\s+/.test(lines[titleIdx].trim())) {
          subtitle = line;
        }
      }
      break;
    }
  }

  return { title, subtitle };
}

/**
 * Strips Markdown formatting cleanly for `.txt` export.
 */
export function stripMarkdownToPlain(markdown: string): string {
  return String(markdown || "")
    .replace(/\r\n/g, "\n")
    .replace(/```[\w-]*\n([\s\S]*?)```/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "----------------------------------------")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Splits a Markdown document into copyable sections keyed by H1-H3 headings.
 */
export function extractSectionText(markdown: string, headingText: string): string {
  const normalizedTarget = headingText.replace(/\s+/g, " ").trim().toLowerCase();
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  let start = -1;
  let startLevel = 0;

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s{0,3}(#{1,3})\s+(.+?)\s*$/);
    if (!m) continue;
    const level = m[1].length;
    const text = m[2].replace(/[*_`~]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
    if (start === -1 && text === normalizedTarget) {
      start = i;
      startLevel = level;
    } else if (start !== -1 && level <= startLevel) {
      return lines.slice(start, i).join("\n").trim();
    }
  }

  if (start !== -1) {
    return lines.slice(start).join("\n").trim();
  }
  return "";
}

/**
 * Comprehensive content-aware detector with structured-envelope support and
 * reliable heuristic fallback.
 */
export function detectContentType(
  rawText: string,
  options?: { hintLang?: string; userQuery?: string }
): DetectedRichContent {
  const cleanedRaw = String(rawText || "").replace(/\r\n/g, "\n");
  const trimmed = cleanedRaw.trim();
  const hint = String(options?.hintLang || "").trim().toLowerCase();
  const userQuery = String(options?.userQuery || "").trim().toLowerCase();

  // 1. Check structured JSON envelope first
  const envelope = parseStructuredContentEnvelope(trimmed);
  if (envelope && envelope.contentType && envelope.content !== undefined) {
    const cType = envelope.contentType;
    const emailParts = cType === "email" ? parseEmailParts(envelope.content) : undefined;
    return {
      contentType: cType,
      label: CONTENT_TYPE_LABELS[cType],
      title: envelope.title || emailParts?.subject || CONTENT_TYPE_LABELS[cType],
      subtitle: envelope.subtitle,
      format: envelope.format || "markdown",
      content: envelope.content,
      isStructuredEnvelope: true,
      emailParts,
    };
  }

  // 2. Explicit diagram languages or ASCII art diagrams
  if (DIAGRAM_LANGUAGES.has(hint) || ((hint === "" || hint === "text" || hint === "plain" || hint === "plaintext" || hint === "txt") && isLikelyAsciiDiagram(trimmed))) {
    return {
      contentType: "general_text",
      label: hint === "mermaid" ? "Mermaid" : "Diagram",
      title: hint === "mermaid" ? "Mermaid Diagram" : "Diagram",
      format: "diagram",
      content: cleanedRaw,
      isStructuredEnvelope: false,
    };
  }

  // 3. Explicit real programming language fences (never reclassify as prose)
  if (EXPLICIT_CODE_LANGUAGES.has(hint)) {
    return {
      contentType: "code",
      label: hint.toUpperCase(),
      title: hint.toUpperCase(),
      format: "code",
      content: cleanedRaw,
      isStructuredEnvelope: false,
    };
  }

  // 4. Unlabeled / text / markdown block that is genuinely executable source code
  if ((hint === "" || hint === "text" || hint === "txt" || hint === "plain" || hint === "plaintext" || hint === "code") && isLikelySourceCode(trimmed)) {
    return {
      contentType: "code",
      label: "Code",
      title: "Code",
      format: "code",
      content: cleanedRaw,
      isStructuredEnvelope: false,
    };
  }

  // 5. Explicit content-type fence hint (e.g. ```email, ```prompt, ```article, ```notes, ```report)
  const hintMappedType = HINT_TO_CONTENT_TYPE[hint];

  const hasSubjectHeader = /(?:^|\n)\s*\*{0,2}subject\s*:\*{0,2}\s+.+/im.test(trimmed);
  const hasGreeting = /(?:^|\n)\s*(dear|hi|hello|hey|respected|good\s+(?:morning|afternoon|evening)|to\s+whom\s+it\s+may\s+concern)\b[^\n]{0,80}[,:]\s*$/im.test(trimmed);
  const hasClosing = /(?:^|\n)\s*(best\s+regards|warm\s+regards|kind\s+regards|with\s+regards|regards|sincerely|yours\s+sincerely|yours\s+faithfully|yours\s+truly|best\s+wishes|thanks\s+and\s+regards|thank\s+you|respectfully|cordially)\s*[,.!]?\s*$/im.test(trimmed);
  const headingCount = (trimmed.match(/^\s{0,3}#{1,3}\s+/gm) || []).length;
  const bulletCount = (trimmed.match(/^\s*(?:[-*•+]|\d+[.)])\s+/gm) || []).length;
  const tableRowCount = (trimmed.match(/^\s*\|.+\|\s*$/gm) || []).length;

  let detectedType: RichContentType = hintMappedType || "general_text";

  const hasLyricsStructure = /(?:^|\n)\s*[\[(]?(?:verse|chorus|pre-chorus|post-chorus|bridge|hook|outro|intro|refrain)(?:\s+\d+)?[\])]?\s*:?\s*$/im.test(trimmed);
  const hasPlanStructure =
    /\b(?:day\s+1|week\s+1|phase\s+1|month\s+1|step\s+1|milestone\s+1)\b/i.test(trimmed) &&
    (headingCount >= 1 || bulletCount >= 3);

  if (!hintMappedType || hint === "document" || hint === "writing") {
    // Email detection (strongest structural signature)
    if (
      hasSubjectHeader ||
      (/\b(email|e-mail|mail\s+to)\b/i.test(userQuery) && (hasGreeting || hasClosing)) ||
      (hasGreeting && hasClosing && /(?:^|\n)\s*(to|from|cc|subject)\s*:/im.test(trimmed))
    ) {
      detectedType = "email";
    }
    // Lyrics / song / poem detection
    else if (
      hasLyricsStructure ||
      /\b(lyrics?|song\s+about|write\s+(?:a|an)\s+(?:song|rap|poem|verse|ballad|chorus|anthem))\b/i.test(userQuery)
    ) {
      detectedType = "lyrics";
    }
    // Prompt detection (including technical prompts that mention C#, Unity, Python, etc.)
    else if (
      /\b(prompt|system\s+prompt|image\s+prompt|midjourney|dalle|imagen|ai\s+prompt)\b/i.test(userQuery) ||
      /^(act\s+as\s+(?:a|an)\b|you\s+are\s+(?:a|an)\b|write\s+(?:a|an)\s+(?:modular|complete|detailed|production|comprehensive|clean)?\s*[\w#+.-]+\s+(?:script|prompt|app|code|component|function|class|article|email|letter|story|report|essay)|create\s+(?:a|an)\s+(?:photorealistic|cinematic|detailed|ultra|high-resolution|modular|complete|3d|2d)\b|generate\s+(?:a|an)\s+(?:detailed|photorealistic|cinematic|modular|complete)\b)/i.test(
        trimmed
      ) ||
      /\b(negative\s+prompt:|--ar\s+\d+:\d+|output\s+format:|system\s+instructions?:|prompt\s+requirements?:)\b/i.test(
        trimmed
      ) ||
      (/\b(requirements|constraints|technical\s+specifications?|expected\s+output|acceptance\s+criteria)\s*:/i.test(
        trimmed
      ) &&
        bulletCount >= 2 &&
        !/\b(executive\s+summary|findings|methodology)\b/i.test(trimmed))
    ) {
      detectedType = "prompt";
    }
    // Formal letter detection
    else if (
      /\b(letter|cover\s+letter|resignation|leave\s+application|formal\s+application|notice)\b/i.test(userQuery) ||
      (hasGreeting && hasClosing && !hasSubjectHeader)
    ) {
      detectedType = "letter";
    }
    // Plan / roadmap / itinerary / schedule detection
    else if (
      hasPlanStructure ||
      /\b(plan|roadmap|itinerary|schedule|workout\s+plan|study\s+plan|diet\s+plan|meal\s+plan|business\s+plan|action\s+plan|lesson\s+plan|project\s+plan)\b/i.test(userQuery)
    ) {
      detectedType = "plan";
    }
    // Documentation detection
    else if (
      /\b(documentation|api\s+reference|readme|developer\s+docs|user\s+guide)\b/i.test(userQuery) ||
      (headingCount >= 2 &&
        /\b(installation|getting\s+started|api\s+reference|endpoints?|prerequisites|configuration|troubleshooting|changelog|parameters?|usage)\b/i.test(
          trimmed
        ))
    ) {
      detectedType = "documentation";
    }
    // Report detection
    else if (
      /\b(report|analysis|quarterly|annual|audit|whitepaper|proposal)\b/i.test(userQuery) ||
      /\b(executive\s+summary|key\s+findings|methodology|recommendations?|performance\s+overview|financial\s+summary)\b/i.test(
        trimmed
      ) ||
      (headingCount >= 2 && tableRowCount >= 3)
    ) {
      detectedType = "report";
    }
    // Notes / Study mode detection
    else if (
      /\b(notes|study\s+notes|revision|cheat\s*sheet|flashcards|takeaways|lecture)\b/i.test(userQuery) ||
      /\b(study\s+notes|key\s+takeaways|key\s+concepts|important\s+points|quick\s+notes|definitions?|exam\s+tips?|revision\s+notes)\b/i.test(
        trimmed
      ) ||
      (headingCount >= 1 && bulletCount >= 4 && trimmed.length >= 160 && !/\b(conclusion|introduction)\b/i.test(trimmed))
    ) {
      detectedType = "notes";
    }
    // Essay detection
    else if (
      /\b(essay|composition|argumentative|persuasive)\b/i.test(userQuery) ||
      (trimmed.length >= 500 && /\b(in\s+conclusion|furthermore|moreover|thesis)\b/i.test(trimmed) && bulletCount === 0)
    ) {
      detectedType = "essay";
    }
    // Passage / speech / story / paragraph detection
    else if (
      /\b(passage|paragraph|short\s+story|story\s+about|speech\s+on|speech\s+about|write\s+(?:a|an)\s+(?:passage|paragraph|speech|story))\b/i.test(userQuery)
    ) {
      detectedType = "passage";
    }
    // Article detection
    else if (
      /\b(article|blog|post\s+about|guide\s+on|editorial)\b/i.test(userQuery) ||
      (headingCount >= 2 && trimmed.length >= 260) ||
      (headingCount >= 1 && /\b(introduction|conclusion|overview)\b/i.test(trimmed) && trimmed.length >= 180)
    ) {
      detectedType = "article";
    }
    // Social post detection
    else if (
      /\b(tweet|linkedin\s+post|instagram\s+caption|social\s+media\s+post|post\s+caption)\b/i.test(userQuery) ||
      ((trimmed.match(/#[A-Za-z]\w{2,}/g) || []).length >= 2 && trimmed.length <= 800)
    ) {
      detectedType = "social_post";
    }
    // Short WhatsApp / chat-style message
    else if (
      /\b(whatsapp|text\s+message|dm|sms|short\s+message|casual\s+message)\b/i.test(userQuery) ||
      (trimmed.length <= 360 && headingCount === 0 && bulletCount === 0 && /^(hi|hey|hello|yo|good\s+(?:morning|afternoon|evening))\b/i.test(trimmed))
    ) {
      detectedType = "chat_message";
    }
    // General prose fallback
    else {
      detectedType = "general_text";
    }
  }

  const emailParts = detectedType === "email" ? parseEmailParts(cleanedRaw) : undefined;
  const { title, subtitle } = extractTitleAndSubtitle(cleanedRaw);

  return {
    contentType: detectedType,
    label: CONTENT_TYPE_LABELS[detectedType],
    title: title || emailParts?.subject || "",
    subtitle,
    format: "markdown",
    content: cleanedRaw,
    isStructuredEnvelope: false,
    emailParts,
  };
}

const CODE_DISPLAY_LABELS: Record<string, string> = {
  html: "HTML",
  htm: "HTML",
  xml: "XML",
  svg: "SVG",
  css: "CSS",
  scss: "SCSS",
  sass: "Sass",
  less: "Less",
  js: "JavaScript",
  javascript: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  py: "Python",
  python: "Python",
  python3: "Python",
  cs: "C#",
  csharp: "C#",
  unity: "Unity",
  cpp: "C++",
  "c++": "C++",
  cc: "C++",
  c: "C",
  h: "C",
  hpp: "C++",
  java: "Java",
  kt: "Kotlin",
  kotlin: "Kotlin",
  swift: "Swift",
  go: "Go",
  golang: "Go",
  rs: "Rust",
  rust: "Rust",
  rb: "Ruby",
  ruby: "Ruby",
  php: "PHP",
  sql: "SQL",
  postgres: "SQL",
  postgresql: "SQL",
  mysql: "SQL",
  sqlite: "SQL",
  json: "JSON",
  jsonc: "JSON",
  json5: "JSON",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  ini: "INI",
  env: "ENV",
  sh: "Bash",
  bash: "Bash",
  shell: "Shell",
  zsh: "Shell",
  ps1: "PowerShell",
  powershell: "PowerShell",
  bat: "Batch",
  cmd: "Batch",
  dart: "Dart",
  flutter: "Flutter",
  lua: "Lua",
  r: "R",
  matlab: "MATLAB",
  scala: "Scala",
  perl: "Perl",
  elixir: "Elixir",
  haskell: "Haskell",
  graphql: "GraphQL",
  gql: "GraphQL",
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  makefile: "Makefile",
  cmake: "CMake",
  glsl: "GLSL",
  hlsl: "HLSL",
  wgsl: "WGSL",
  shader: "Shader",
  shaderlab: "Unity Shader",
  gdscript: "GDScript",
  gd: "GDScript",
  mermaid: "Mermaid",
  diagram: "Diagram",
  ascii: "Diagram",
  flowchart: "Diagram",
  chart: "Diagram",
  tree: "Diagram",
  diff: "Diff",
  csv: "CSV",
  md: "Markdown",
  markdown: "Markdown",
  txt: "Text",
  text: "Text",
  plain: "Text",
  plaintext: "Text",
  prompt: "Prompt",
  email: "Email",
  letter: "Letter",
  article: "Article",
  passage: "Passage",
  writing: "Writing",
  code: "Code",
};

/**
 * Returns a clean human-readable display label for a code block language
 * (e.g., "HTML", "TypeScript", "CSS", "Python", "Unity", "C#").
 */
export function formatCodeLanguageLabel(lang?: string, code?: string): string {
  const normalized = String(lang || "").trim().toLowerCase();
  if (
    (normalized === "cs" || normalized === "csharp" || normalized === "unity") &&
    code &&
    /\b(UnityEngine|MonoBehaviour|GameObject|ScriptableObject|Transform|Rigidbody|Vector3|SerializeField)\b/.test(code)
  ) {
    return "Unity";
  }
  if (normalized && CODE_DISPLAY_LABELS[normalized]) {
    return CODE_DISPLAY_LABELS[normalized];
  }
  if (!normalized) {
    if (code && /\b(UnityEngine|MonoBehaviour|GameObject)\b/.test(code)) return "Unity";
    return "Code";
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export interface StandaloneDeliverable {
  intro: string;
  deliverable: string;
  outro: string;
  detected: DetectedRichContent;
}

const DELIVERABLE_REQUEST_RE =
  /(?:\b(write|draft|compose|create|generate|give\s+me|make\s+me|rewrite|prepare|craft|pen)\b[\s\S]{0,60}\b(prompt|system\s+prompt|image\s+prompt|email|e-mail|letter|cover\s+letter|application|resignation|passage|paragraph|essay|article|blog|lyrics?|song|poem|poetry|rap|ballad|plan|roadmap|itinerary|schedule|speech|story|script|report|notes?|study\s+notes|documentation|readme|notice)\b|\b(?:study|workout|diet|meal|business|action|lesson|project|trip|travel)\s+(?:plan|itinerary|roadmap|schedule)\b|^\s*(?:plan|design\s+a\s+plan\s+for)\s+(?:a|an|my|our|the|\d+[- ]?(?:day|week|month))\b)/i;

const SHORT_DELIVERABLE_TYPES = new Set<RichContentType>([
  "email",
  "letter",
  "prompt",
  "lyrics",
  "social_post",
]);

const CONVERSATIONAL_INTRO_RE =
  /^(?:sure|certainly|of\s+course|absolutely|here(?:'s|\s+is|\s+are)|below\s+is|i(?:'ve|\s+have)\s+(?:written|drafted|created|prepared|composed|made)|alright|okay|got\s+it|happy\s+to\s+help|great)\b[^\n]{0,180}[:.!]?\s*$/i;

const CONVERSATIONAL_OUTRO_RE =
  /^(?:let\s+me\s+know|hope\s+this\s+helps|feel\s+free\s+to|if\s+you(?:'d|\s+would)\s+like|would\s+you\s+like|want\s+me\s+to|i\s+can\s+(?:also\s+)?(?:adjust|refine|expand|shorten|translate|edit|tweak)|tell\s+me\s+if|need\s+any\s+(?:changes|edits|adjustments))\b/i;

/**
 * Extracts a standalone writing deliverable (prompt, email, letter, passage, essay,
 * article, lyrics, plan, etc.) when an assistant reply wasn't wrapped in a ```document fence,
 * preserving short conversational intro/outro text outside the card box (ChatGPT-style).
 */
export function extractStandaloneDeliverable(
  rawText: string,
  userQuery?: string
): StandaloneDeliverable | null {
  const cleaned = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!cleaned) return null;

  // Never interfere with replies containing fenced code blocks, media tags, or canvas apps
  if (
    cleaned.includes("```") ||
    /<adi-(?:generating-|canvas|media-|deep-research|memory)/i.test(cleaned)
  ) {
    return null;
  }

  const query = String(userQuery || "").trim();
  const askedForDeliverable = DELIVERABLE_REQUEST_RE.test(query);

  // Strong structural markers that prove the response is a standalone deliverable even without query context
  const hasEmailStructure =
    /(?:^|\n)\s*\*{0,2}subject\s*:\*{0,2}\s+.+/im.test(cleaned) &&
    /(?:^|\n)\s*(dear|hi|hello|respected|good\s+(?:morning|afternoon|evening)|to\s+whom)/im.test(cleaned);
  const hasLetterStructure =
    /(?:^|\n)\s*(?:dear|respected)\s+[^\n]{1,60}[,:]\s*$/im.test(cleaned) &&
    /(?:^|\n)\s*(?:best\s+regards|warm\s+regards|kind\s+regards|sincerely|yours\s+(?:sincerely|faithfully|truly)|respectfully|cordially)[,.!]?\s*$/im.test(cleaned);
  const hasLyricsStructure =
    /(?:^|\n)\s*[\[(]?(?:verse|chorus|pre-chorus|bridge|hook|outro)(?:\s+\d+)?[\])]?\s*:?\s*$/im.test(cleaned) &&
    (cleaned.match(/(?:^|\n)\s*[\[(]?(?:verse|chorus|pre-chorus|bridge|hook|outro)(?:\s+\d+)?[\])]?\s*:?\s*$/gim) || []).length >= 2;
  const hasPromptStructure =
    /^(?:sure[^\n]*\n+)?\s*(?:act\s+as\s+(?:a|an)\b|you\s+are\s+(?:a|an)\b)/i.test(cleaned) &&
    cleaned.length >= 120;

  if (!askedForDeliverable && !hasEmailStructure && !hasLetterStructure && !hasLyricsStructure && !hasPromptStructure) {
    return null;
  }

  // Strip optional leading horizontal rule separator right after intro
  const lines = cleaned.split("\n");
  let startIdx = 0;
  let endIdx = lines.length - 1;

  // Peel off up to 2 short conversational intro lines
  while (startIdx < lines.length && lines[startIdx].trim() === "") startIdx++;
  for (let attempts = 0; attempts < 2 && startIdx < endIdx; attempts++) {
    const line = lines[startIdx].trim();
    if (!line) {
      startIdx++;
      continue;
    }
    // Stop immediately if line already looks like deliverable start
    if (
      /^(?:subject|to|from|cc|date|requirements?|prompt|instructions?|constraints?|goals?|overview|summary|note|notes|objective|title)\s*:/i.test(line) ||
      /^#{1,3}\s+/.test(line) ||
      /^(?:dear|respected)\s+/i.test(line) ||
      /^[\[(]?(?:verse|chorus|intro)\b/i.test(line) ||
      /^(?:act\s+as|you\s+are)\s+/i.test(line)
    ) {
      break;
    }
    const isIntro =
      CONVERSATIONAL_INTRO_RE.test(line) ||
      (attempts === 0 && line.endsWith(":") && line.length <= 160 && !/\*\*[^*]+:\*\*/.test(line));
    if (isIntro) {
      startIdx++;
      while (startIdx < lines.length && (lines[startIdx].trim() === "" || /^[-*_]{3,}$/.test(lines[startIdx].trim()))) {
        startIdx++;
      }
    } else {
      break;
    }
  }

  // Peel off trailing conversational outro lines (after a blank line or rule)
  while (endIdx > startIdx && lines[endIdx].trim() === "") endIdx--;
  const lastLine = lines[endIdx]?.trim() || "";
  if (endIdx > startIdx && CONVERSATIONAL_OUTRO_RE.test(lastLine)) {
    const prevNonEmpty = endIdx - 1;
    let candidateEnd = endIdx - 1;
    while (
      candidateEnd > startIdx &&
      (lines[candidateEnd].trim() === "" || /^[-*_]{3,}$/.test(lines[candidateEnd].trim()))
    ) {
      candidateEnd--;
    }
    // Only split outro if separated cleanly or clearly conversational
    if (prevNonEmpty !== candidateEnd || CONVERSATIONAL_OUTRO_RE.test(lastLine)) {
      endIdx = candidateEnd;
    }
  }

  const intro = lines.slice(0, startIdx).join("\n").replace(/\n?[-*_]{3,}\s*$/, "").trim();
  const deliverable = lines.slice(startIdx, endIdx + 1).join("\n").trim();
  const outro = lines.slice(endIdx + 1).join("\n").replace(/^[-*_]{3,}\n?/, "").trim();

  if (!deliverable || deliverable.length < 40) return null;

  const detected = detectContentType(deliverable, { userQuery: query });

  // Never turn genuine source code into a writing card
  if (detected.format === "code" || detected.format === "diagram") {
    return null;
  }

  // Avoid wrapping tiny ordinary chat snippets
  const minLength = SHORT_DELIVERABLE_TYPES.has(detected.contentType) ? 60 : 120;
  if (deliverable.length < minLength && !hasEmailStructure && !hasLetterStructure && !hasLyricsStructure) {
    return null;
  }

  // Ensure label matches explicit request nicely when generic fallback happened
  if (detected.contentType === "general_text" && askedForDeliverable) {
    if (/\bprompt\b/i.test(query)) {
      detected.contentType = "prompt";
      detected.label = "Prompt";
    } else if (/\bemail|e-mail\b/i.test(query)) {
      detected.contentType = "email";
      detected.label = "Email";
      detected.emailParts = parseEmailParts(deliverable);
    } else if (/\bletter|cover\s+letter|application|resignation\b/i.test(query)) {
      detected.contentType = "letter";
      detected.label = "Letter";
    } else if (/\blyrics?|song|poem|poetry\b/i.test(query)) {
      detected.contentType = "lyrics";
      detected.label = "Lyrics";
    } else if (/\bessay\b/i.test(query)) {
      detected.contentType = "essay";
      detected.label = "Essay";
    } else if (/\bpassage|paragraph|story|speech\b/i.test(query)) {
      detected.contentType = "passage";
      detected.label = "Passage";
    } else if (/\barticle|blog\b/i.test(query)) {
      detected.contentType = "article";
      detected.label = "Article";
    } else if (/\bplan|roadmap|itinerary|schedule\b/i.test(query)) {
      detected.contentType = "plan";
      detected.label = "Plan";
    } else {
      detected.label = "Writing";
    }
  }

  return {
    intro,
    deliverable,
    outro,
    detected,
  };
}
