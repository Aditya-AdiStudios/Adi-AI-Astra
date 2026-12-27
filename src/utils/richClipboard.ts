import { parseEmailParts, safeMarkdownUrlTransform, type EmailParts } from "./contentTypeDetector";

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unwrapBasicLatex(expr: string): string {
  return String(expr || "")
    .replace(/\\(?:text|textbf|textit|mathrm)\{([^{}]*)\}/g, "$1")
    .trim();
}

function cleanMathDelimiters(text: string): string {
  return String(text || "")
    .replace(/\$\$([\s\S]*?)\$\$/g, (_m, expr) => unwrapBasicLatex(expr))
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr) => unwrapBasicLatex(expr))
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, expr) => unwrapBasicLatex(expr))
    .replace(/(^|[\s(])\$(?!\s)([^$\n]*?)(?<!\s)\$(?=$|[\s.,;:!?)\]])/g, (full, lead, expr) => {
      // Preserve currency prose like "$5 and $10" or "$20.00 - $30.00"
      if (/^\d+(?:[.,]\d+)?(?:\s|$)/.test(expr)) return full;
      const looksLikeMath =
        /^[a-zA-Z]$/.test(expr) ||
        /[\\^_=+\-*/<>{}|]/.test(expr) ||
        /^[a-zA-Z0-9]+(?:\s*[+\-*/=<>]\s*[a-zA-Z0-9]+)+$/.test(expr);
      if (!looksLikeMath) return full;
      return `${lead}${unwrapBasicLatex(expr)}`;
    });
}

function inlineMarkdownToHtml(raw: string): string {
  const withCleanMath = cleanMathDelimiters(raw);
  // Protect inline code spans first
  const codeSlots: string[] = [];
  let s = withCleanMath.replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeSlots.length;
    codeSlots.push(
      `<code style="font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; background: #f1f5f9; padding: 1px 4px; border-radius: 4px;">${escapeHtml(code)}</code>`
    );
    return `\u0000CODE${idx}\u0000`;
  });

  // Escape remaining text before applying safe Markdown tags
  s = escapeHtml(s);

  // Links [text](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) => {
    const safeUrl = safeMarkdownUrlTransform(url);
    if (!safeUrl) return label;
    return `<a href="${escapeHtml(safeUrl)}" style="color: #2563eb; text-decoration: underline;">${label}</a>`;
  });

  // Bold + italic, bold, italic, strikethrough
  s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  s = s.replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s.,;:!?)\]])/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");

  // Restore inline code
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => codeSlots[Number(i)] || "");
  return s;
}

function inlineMarkdownToPlain(raw: string): string {
  return cleanMathDelimiters(raw)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) =>
      url && url !== label ? `${label} (${url})` : label
    )
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s.,;:!?)\]])/g, "$1$2")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/^#+\s+/gm, "")
    .replace(/\\([\\`*{}\[\]()#+\-.!_|$])/g, "$1");
}

function isTableSeparatorLine(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

/**
 * Converts Markdown into clean, semantic HTML suitable for `text/html` clipboard
 * (preserves headings, bold, italics, bullets, numbered lists, checklists, tables,
 * blockquotes, links, inline code, and code blocks when pasted into Word / Docs / Gmail).
 */
export function markdownToCleanHtml(markdown: string): string {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([\w-]*)\s*$/);
    if (fenceMatch) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(
        `<pre style="font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; white-space: pre-wrap;"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`
      );
      continue;
    }

    // Horizontal rule
    if (/^(\s*[-*_]\s*){3,}$/.test(trimmed)) {
      out.push(`<hr style="border: none; border-top: 1px solid #e2e8f0; margin: 14px 0;" />`);
      i++;
      continue;
    }

    // Headings
    const headingMatch = rawLine.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 4);
      const sizes = { 1: "22px", 2: "18px", 3: "16px", 4: "15px" } as const;
      const margins = { 1: "0 0 10px 0", 2: "16px 0 8px 0", 3: "14px 0 6px 0", 4: "12px 0 4px 0" } as const;
      out.push(
        `<h${level} style="font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: ${sizes[level as 1 | 2 | 3 | 4]}; font-weight: ${level === 1 ? "700" : "600"}; color: #0f172a; margin: ${margins[level as 1 | 2 | 3 | 4]}; line-height: 1.3;">${inlineMarkdownToHtml(headingMatch[2])}</h${level}>`
      );
      i++;
      continue;
    }

    // Table
    if (rawLine.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = splitTableRow(rawLine);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers
        .map(
          (h) =>
            `<th style="border: 1px solid #cbd5e1; background: #f8fafc; padding: 6px 10px; text-align: left; font-weight: 600;">${inlineMarkdownToHtml(h)}</th>`
        )
        .join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_h, cIdx) =>
                  `<td style="border: 1px solid #e2e8f0; padding: 6px 10px; vertical-align: top;">${inlineMarkdownToHtml(row[cIdx] || "")}</td>`
              )
              .join("")}</tr>`
        )
        .join("")}</tbody>`;
      out.push(`<table style="border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 14px;">${thead}${tbody}</table>`);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(rawLine)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(
        `<blockquote style="border-left: 3px solid #cbd5e1; padding: 4px 12px; margin: 10px 0; color: #334155; font-style: italic;">${quoteLines.map(inlineMarkdownToHtml).join("<br/>")}</blockquote>`
      );
      continue;
    }

    // Unordered / Checklist list (supports basic nesting via indentation)
    if (/^\s*[-*•+]\s+/.test(rawLine)) {
      const listHtml = parseListBlockToHtml(lines, i, "ul");
      out.push(listHtml.html);
      i = listHtml.nextIndex;
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(rawLine)) {
      const listHtml = parseListBlockToHtml(lines, i, "ol");
      out.push(listHtml.html);
      i = listHtml.nextIndex;
      continue;
    }

    // Regular paragraph (preserve intentional single line breaks for emails/letters/prompts)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^\s{0,3}#{1,6}\s+/.test(lines[i]) &&
      !/^```/.test(lines[i].trim()) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•+]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^(\s*[-*_]\s*){3,}$/.test(lines[i].trim())
    ) {
      if (lines[i].includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      out.push(
        `<p style="margin: 0 0 12px 0; line-height: 1.65; color: #18181b;">${paraLines
          .map(inlineMarkdownToHtml)
          .join("<br/>")}</p>`
      );
    }
  }

  return `<div style="font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 15px; line-height: 1.65; color: #18181b;">${out.join("\n")}</div>`;
}

function parseListBlockToHtml(
  lines: string[],
  startIndex: number,
  tag: "ul" | "ol"
): { html: string; nextIndex: number } {
  const itemRe = tag === "ul" ? /^(\s*)[-*•+]\s+(.*)$/ : /^(\s*)\d+[.)]\s+(.*)$/;
  const baseIndent = (lines[startIndex].match(/^(\s*)/)?.[1] || "").length;
  const items: string[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) break;
    const indent = (line.match(/^(\s*)/)?.[1] || "").length;
    if (indent < baseIndent) break;

    const match = line.match(itemRe);
    if (indent === baseIndent && match) {
      let bodyText = match[2];
      let nestedHtml = "";
      // Checkbox task list support
      const checkMatch = bodyText.match(/^\[([ xX])\]\s+(.*)$/);
      if (tag === "ul" && checkMatch) {
        const checked = checkMatch[1].toLowerCase() === "x";
        bodyText = `${checked ? "☑" : "☐"} ${checkMatch[2]}`;
      }
      i++;
      // Check for nested sub-list lines
      if (i < lines.length) {
        const nextLine = lines[i];
        const nextIndent = (nextLine.match(/^(\s*)/)?.[1] || "").length;
        if (nextIndent > baseIndent) {
          if (/^\s*[-*•+]\s+/.test(nextLine)) {
            const sub = parseListBlockToHtml(lines, i, "ul");
            nestedHtml = sub.html;
            i = sub.nextIndex;
          } else if (/^\s*\d+[.)]\s+/.test(nextLine)) {
            const sub = parseListBlockToHtml(lines, i, "ol");
            nestedHtml = sub.html;
            i = sub.nextIndex;
          }
        }
      }
      items.push(`<li style="margin: 0 0 6px 0; line-height: 1.6;">${inlineMarkdownToHtml(bodyText)}${nestedHtml}</li>`);
      continue;
    }

    // Different list type at same indent terminates this list
    break;
  }

  return {
    html: `<${tag} style="margin: 0 0 12px 0; padding-left: 22px;">${items.join("")}</${tag}>`,
    nextIndex: i,
  };
}

/**
 * Converts Markdown into clean, well-structured plain text with ZERO raw Markdown
 * artifacts (`##`, `**`, `__`, `$`, `|`, etc.), preserving bullets, numbering,
 * headings spacing, tables, checklists, and email structure.
 */
export function markdownToStructuredPlainText(
  markdown: string,
  options?: { emailMode?: boolean }
): string {
  if (options?.emailMode) {
    const parts: EmailParts = parseEmailParts(markdown);
    const segments: string[] = [];
    if (parts.headers.length > 0) {
      segments.push(parts.headers.map((h) => `${h.label}: ${inlineMarkdownToPlain(h.value)}`).join("\n"));
    }
    if (parts.greeting) segments.push(inlineMarkdownToPlain(parts.greeting));
    if (parts.body) segments.push(markdownToStructuredPlainText(parts.body));
    const signOff = [parts.closing, parts.signature].filter(Boolean).join("\n");
    if (signOff) segments.push(inlineMarkdownToPlain(signOff));
    return segments.join("\n\n").trim();
  }

  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      i++;
      continue;
    }

    // Fenced code block — keep body clean without ``` fences
    if (/^```[\w-]*\s*$/.test(trimmed)) {
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        out.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      continue;
    }

    // Horizontal rule
    if (/^(\s*[-*_]\s*){3,}$/.test(trimmed)) {
      out.push("────────────────────────");
      i++;
      continue;
    }

    // Heading — strip #, keep clean blank line above
    const headingMatch = rawLine.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      out.push(inlineMarkdownToPlain(headingMatch[1]).trim());
      out.push("");
      i++;
      continue;
    }

    // Table — format cleanly as readable rows without Markdown pipes
    if (rawLine.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = splitTableRow(rawLine).map((c) => inlineMarkdownToPlain(c));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]).map((c) => inlineMarkdownToPlain(c)));
        i++;
      }
      const widths = headers.map((h, col) =>
        Math.max(h.length, ...rows.map((r) => (r[col] || "").length))
      );
      const formatRow = (cols: string[]) =>
        cols
          .map((cell, col) => (col < cols.length - 1 ? cell.padEnd(widths[col] + 2) : cell))
          .join("  ")
          .trimEnd();
      out.push(formatRow(headers));
      for (const row of rows) {
        out.push(formatRow(headers.map((_h, col) => row[col] || "")));
      }
      out.push("");
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(rawLine)) {
      out.push(`  "${inlineMarkdownToPlain(rawLine.replace(/^\s*>\s?/, "")).trim()}"`);
      i++;
      continue;
    }

    // Unordered / checklist item — convert to clean indented `• ` / `☑ ` / `☐ `
    const ulMatch = rawLine.match(/^(\s*)[-*•+]\s+(.*)$/);
    if (ulMatch) {
      const level = Math.floor(ulMatch[1].length / 2);
      const indent = "  ".repeat(level);
      let body = ulMatch[2];
      const checkMatch = body.match(/^\[([ xX])\]\s+(.*)$/);
      if (checkMatch) {
        const mark = checkMatch[1].toLowerCase() === "x" ? "☑" : "☐";
        out.push(`${indent}${mark} ${inlineMarkdownToPlain(checkMatch[2]).trim()}`);
      } else {
        out.push(`${indent}• ${inlineMarkdownToPlain(body).trim()}`);
      }
      i++;
      continue;
    }

    // Ordered list item — preserve clean numbering
    const olMatch = rawLine.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
    if (olMatch) {
      const level = Math.floor(olMatch[1].length / 2);
      const indent = "  ".repeat(level);
      out.push(`${indent}${olMatch[2]}. ${inlineMarkdownToPlain(olMatch[3]).trim()}`);
      i++;
      continue;
    }

    // Normal text line
    out.push(inlineMarkdownToPlain(rawLine).trimEnd());
    i++;
  }

  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Copies rich formatted content (`text/html` + structured `text/plain`) to the
 * clipboard so pasting into Google Docs, Word, Gmail, Notion, or Notes keeps
 * real headings, bold, italics, bullets, numbering, and tables — while plain-text
 * targets receive clean structured text with zero raw Markdown symbols.
 */
export async function copyRichDocument(
  markdown: string,
  options?: { emailMode?: boolean }
): Promise<boolean> {
  const plain = markdownToStructuredPlainText(markdown, options);
  let html: string;
  if (options?.emailMode) {
    const parts = parseEmailParts(markdown);
    const segments: string[] = [];
    if (parts.headers.length > 0) {
      const headerHtml = parts.headers
        .map(
          (h) =>
            `<p style="margin: 0 0 4px 0; line-height: 1.5; color: #18181b;"><strong>${escapeHtml(h.label)}:</strong> ${inlineMarkdownToHtml(h.value)}</p>`
        )
        .join("");
      segments.push(`<div style="margin: 0 0 12px 0; padding-bottom: 10px; border-bottom: 1px solid #e2e8f0;">${headerHtml}</div>`);
    }
    if (parts.greeting) {
      segments.push(`<p style="margin: 0 0 12px 0; line-height: 1.6; color: #0f172a;">${inlineMarkdownToHtml(parts.greeting)}</p>`);
    }
    if (parts.body) {
      segments.push(markdownToCleanHtml(parts.body));
    }
    const signOffLines = [parts.closing, parts.signature].filter(Boolean);
    if (signOffLines.length > 0) {
      segments.push(
        `<p style="margin: 12px 0 0 0; line-height: 1.6; color: #18181b;">${signOffLines
          .map((line) => inlineMarkdownToHtml(line!).replace(/\n/g, "<br/>"))
          .join("<br/>")}</p>`
      );
    }
    html = `<div style="font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 15px; line-height: 1.65; color: #18181b;">${segments.join("\n")}</div>`;
  } else {
    html = markdownToCleanHtml(markdown);
  }

  // 1. Modern ClipboardItem API (writes BOTH text/html and text/plain)
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    try {
      const item = new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([plain], { type: "text/plain" }),
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch {
      // Continue to rich DOM selection fallback
    }
  }

  // 2. Off-screen contenteditable selection copy (works great on Android Chrome / Safari / WebViews)
  if (typeof document !== "undefined" && typeof window !== "undefined") {
    try {
      const container = document.createElement("div");
      container.setAttribute("contenteditable", "true");
      container.style.position = "fixed";
      container.style.left = "-9999px";
      container.style.top = "0";
      container.style.opacity = "0";
      container.style.pointerEvents = "none";
      container.innerHTML = html;
      document.body.appendChild(container);

      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(container);
      selection?.removeAllRanges();
      selection?.addRange(range);

      const onCopy = (e: ClipboardEvent) => {
        e.preventDefault();
        e.clipboardData?.setData("text/html", html);
        e.clipboardData?.setData("text/plain", plain);
      };
      document.addEventListener("copy", onCopy, { once: true });
      const ok = document.execCommand("copy");
      selection?.removeAllRanges();
      document.body.removeChild(container);
      if (ok) return true;
    } catch {
      // Continue to plain clipboard fallback
    }
  }

  // 3. Clean plain-text clipboard fallback (still zero raw Markdown!)
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(plain);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
