export type WritingDocumentKind =
  | "email"
  | "prompt"
  | "passage"
  | "article"
  | "letter"
  | "plan"
  | "diagram"
  | "code"
  | "none";

export interface WritingIntentResult {
  isDocument: boolean;
  kind: WritingDocumentKind;
  title: string;
}

const WRITE_INTENT_KEYWORDS = [
  "write",
  "draft",
  "compose",
  "email",
  "letter",
  "essay",
  "passage",
  "article",
  "blog",
  "story",
  "prompt",
  "script",
  "plan",
  "report",
  "summary",
  "translate",
  "rewrite",
];

const WRITE_INTENT_REGEX = new RegExp(`\\b(${WRITE_INTENT_KEYWORDS.join("|")})\\b`, "i");

const EXPLICIT_KIND_PATTERNS: Array<{ kind: WritingDocumentKind; regex: RegExp }> = [
  { kind: "email", regex: /\b(e-?mail|mail\s+to)\b/i },
  { kind: "letter", regex: /\b(letter|application\s+for|cover\s+letter)\b/i },
  { kind: "prompt", regex: /\b(prompt|system\s+prompt|image\s+prompt)\b/i },
  { kind: "diagram", regex: /\b(diagram|flowchart|sequence\s+diagram|mermaid|mind\s*map|er\s+diagram)\b/i },
  { kind: "article", regex: /\b(article|blog\s*post|blog|essay)\b/i },
  { kind: "passage", regex: /\b(passage|paragraph\s+on|story|speech|script)\b/i },
  { kind: "plan", regex: /\b(plan|roadmap|schedule|itinerary|report|proposal)\b/i },
];

export function getWritingKindLabel(kind?: WritingDocumentKind): string {
  switch (kind) {
    case "email":
      return "Email";
    case "letter":
      return "Letter";
    case "prompt":
      return "Prompt";
    case "passage":
      return "Passage";
    case "article":
      return "Article";
    case "plan":
      return "Plan";
    case "diagram":
      return "Diagram";
    case "code":
      return "Code";
    default:
      return "Writing";
  }
}

function hasMermaidFence(text: string): boolean {
  return /```mermaid\b[\s\S]*?```/i.test(text);
}

function getLongCodeFenceInfo(text: string): { found: boolean; lang: string; lineCount: number } {
  const regex = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const lang = (match[1] || "").toLowerCase();
    if (lang === "mermaid" || lang === "canvas" || lang === "file-manifest" || lang === "json:manifest") {
      continue;
    }
    const body = match[2] || "";
    const lines = body.replace(/\r?\n$/, "").split(/\r?\n/);
    if (lines.length > 15) {
      return { found: true, lang, lineCount: lines.length };
    }
  }
  return { found: false, lang: "", lineCount: 0 };
}

function hasLargeMarkdownTable(text: string): boolean {
  const lines = text.split(/\r?\n/);
  let consecutiveRows = 0;
  let sawSeparator = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const isTableLine = /^\|.*\|$/.test(line) || (line.includes("|") && line.split("|").length >= 3);
    if (!isTableLine) {
      if (sawSeparator && consecutiveRows >= 6) return true;
      consecutiveRows = 0;
      sawSeparator = false;
      continue;
    }
    if (/^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line)) {
      sawSeparator = true;
      continue;
    }
    consecutiveRows += 1;
    if (sawSeparator && consecutiveRows >= 6) {
      return true;
    }
  }
  return sawSeparator && consecutiveRows >= 6;
}

function inferKindFromUser(userText: string): WritingDocumentKind | null {
  for (const entry of EXPLICIT_KIND_PATTERNS) {
    if (entry.regex.test(userText)) return entry.kind;
  }
  return null;
}

function cleanTitleText(raw: string): string {
  return raw
    .replace(/^#+\s*/, "")
    .replace(/\*\*|__|\*|`|~~/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
}

function deriveTitle(kind: WritingDocumentKind, userText: string, assistantText: string): string {
  // 1. Prefer explicit email Subject line
  if (kind === "email") {
    const subjectMatch = assistantText.match(/^(?:\*\*)?Subject(?:\*\*)?:\s*(.+)$/im);
    if (subjectMatch?.[1]) {
      return cleanTitleText(subjectMatch[1]);
    }
  }

  // 2. Prefer first Markdown heading (# / ## / ###)
  const headingMatch = assistantText.match(/^#{1,3}\s+(.+)$/m);
  if (headingMatch?.[1]) {
    const t = cleanTitleText(headingMatch[1]);
    if (t.length >= 3) return t;
  }

  // 3. For long code blocks, use language label
  if (kind === "code") {
    const fence = getLongCodeFenceInfo(assistantText);
    const cleanedUser = cleanTitleText(userText);
    if (cleanedUser && cleanedUser.length <= 52) return cleanedUser;
    return fence.lang ? `${fence.lang.toUpperCase()} Code` : "Code Snippet";
  }

  // 4. For diagrams, use short user prompt or default label
  if (kind === "diagram") {
    const cleanedUser = cleanTitleText(userText.replace(/^(create|draw|make|generate|show|build)\s+(a|an|me\s+a|me\s+an)?\s*/i, ""));
    if (cleanedUser && cleanedUser.length >= 3 && cleanedUser.length <= 56) {
      return cleanedUser.charAt(0).toUpperCase() + cleanedUser.slice(1);
    }
    return "Architecture Diagram";
  }

  // 5. Fallback to a clean phrasing of user prompt or kind label
  const stripped = cleanTitleText(
    userText.replace(/^(please\s+)?(can you\s+)?(write|draft|compose|create|generate|make|give me)\s+(me\s+)?(a|an|the)?\s*/i, "")
  );
  if (stripped && stripped.length >= 4) {
    return stripped.charAt(0).toUpperCase() + stripped.slice(1);
  }
  return getWritingKindLabel(kind);
}

/**
 * Pure classifier determining whether an assistant reply should render in the
 * white ChatGPT-Canvas-style WritingCanvas panel instead of a normal chat bubble.
 */
export function classifyWritingIntent(userText: string, assistantText: string): WritingIntentResult {
  const safeUser = (userText || "").trim();
  const safeAssistant = (assistantText || "").trim();

  if (!safeAssistant) {
    return { isDocument: false, kind: "none", title: "" };
  }

  // Hard guard: never open canvas for a one-line answer
  const nonEmptyLines = safeAssistant.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length <= 1 && safeAssistant.length < 240) {
    return { isDocument: false, kind: "none", title: "" };
  }

  // 1. Mermaid diagram fence
  if (hasMermaidFence(safeAssistant)) {
    const kind: WritingDocumentKind = "diagram";
    return { isDocument: true, kind, title: deriveTitle(kind, safeUser, safeAssistant) };
  }

  // 2. Fenced code block longer than 15 lines
  const longCode = getLongCodeFenceInfo(safeAssistant);
  if (longCode.found) {
    const kind: WritingDocumentKind = "code";
    return { isDocument: true, kind, title: deriveTitle(kind, safeUser, safeAssistant) };
  }

  // 3. Markdown table with 6+ rows
  if (hasLargeMarkdownTable(safeAssistant)) {
    const inferred = inferKindFromUser(safeUser);
    const kind: WritingDocumentKind = inferred && inferred !== "diagram" ? inferred : "plan";
    return { isDocument: true, kind, title: deriveTitle(kind, safeUser, safeAssistant) };
  }

  // 4. Explicit request for email, letter, prompt, passage, article, or diagram
  const explicitMatch = inferKindFromUser(safeUser);
  if (
    explicitMatch &&
    ["email", "letter", "prompt", "passage", "article", "diagram"].includes(explicitMatch) &&
    nonEmptyLines.length >= 2 &&
    safeAssistant.length >= 80
  ) {
    return {
      isDocument: true,
      kind: explicitMatch,
      title: deriveTitle(explicitMatch, safeUser, safeAssistant),
    };
  }

  // 5. Long-form reply (> ~600 chars) combined with writing intent keywords
  if (safeAssistant.length > 600 && WRITE_INTENT_REGEX.test(safeUser)) {
    const kind: WritingDocumentKind = explicitMatch || "passage";
    return {
      isDocument: true,
      kind,
      title: deriveTitle(kind, safeUser, safeAssistant),
    };
  }

  return { isDocument: false, kind: "none", title: "" };
}

/**
 * Strips markdown syntax for plain-text clipboard copy and compact chat preview cards.
 */
export function stripMarkdownToPlainText(markdown: string): string {
  return (markdown || "")
    .replace(/```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)```/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/_(.*?)_/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/<adi-[^>]*>[\s\S]*?<\/adi-[^>]*>/gi, "")
    .replace(/<adi-[^>]*\/?>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
