import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';

export type DocumentColorTheme = 'indigo' | 'slate' | 'emerald' | 'crimson' | 'amber' | 'classic';
export type DocumentTemplateKind = 'report' | 'study_notes' | 'proposal' | 'letter' | 'article' | 'documentation' | 'resume' | 'invoice' | 'general';

export interface StructuredDocumentInput {
  title?: string;
  subtitle?: string;
  author?: string;
  content?: string;
  template?: DocumentTemplateKind;
  theme?: DocumentColorTheme;
  includeCoverPage?: boolean;
  includeToc?: boolean;
  includePageNumbers?: boolean;
  headerText?: string;
  footerText?: string;
  bibliography?: string[];
  pageSize?: 'a4' | 'letter';
}

interface ParsedBlock {
  type: 'h1' | 'h2' | 'h3' | 'paragraph' | 'bullet' | 'numbered' | 'quote' | 'code' | 'table' | 'hr' | 'pagebreak' | 'callout';
  text?: string;
  lang?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
}

const THEME_HEX: Record<DocumentColorTheme, { primary: string; accent: string; softBg: string; border: string; rgb: [number, number, number] }> = {
  indigo: { primary: '312E81', accent: '4F46E5', softBg: 'EEF2FF', border: 'C7D2FE', rgb: [79, 70, 229] },
  slate: { primary: '0F172A', accent: '334155', softBg: 'F1F5F9', border: 'CBD5E1', rgb: [51, 65, 85] },
  emerald: { primary: '064E3B', accent: '059669', softBg: 'ECFDF5', border: 'A7F3D0', rgb: [5, 150, 105] },
  crimson: { primary: '7F1D1D', accent: 'DC2626', softBg: 'FEF2F2', border: 'FECACA', rgb: [220, 38, 38] },
  amber: { primary: '78350F', accent: 'D97706', softBg: 'FFFBEB', border: 'FDE68A', rgb: [217, 119, 6] },
  classic: { primary: '111827', accent: '1F2937', softBg: 'F9FAFB', border: 'D1D5DB', rgb: [31, 41, 55] },
};

function escapeXml(str: string): string {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function escapeHtml(str: string): string {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escapeRtf(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const code = str.charCodeAt(i);
    if (ch === '\\' || ch === '{' || ch === '}') out += `\\${ch}`;
    else if (code > 127) out += `\\u${code > 32767 ? code - 65536 : code}?`;
    else out += ch;
  }
  return out;
}

function stripInlineMarkdown(s: string): string {
  return String(s || '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/_(.*?)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
}

function parseMarkdownBlocks(raw: string): ParsedBlock[] {
  const lines = String(raw || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) { i++; continue; }
    if (/^\\pagebreak$|^<!--\s*pagebreak\s*-->$|^\[pagebreak\]$/i.test(trimmed)) { blocks.push({ type: 'pagebreak' }); i++; continue; }
    if (/^([-*_])\1{2,}$/.test(trimmed)) { blocks.push({ type: 'hr' }); i++; continue; }

    const fenceMatch = trimmed.match(/^```([\w+-]*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || 'text';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) { codeLines.push(lines[i]); i++; }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang, text: codeLines.join('\n') });
      continue;
    }

    if (trimmed.includes('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim())) {
      const splitRow = (r: string) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => stripInlineMarkdown(c.trim()));
      const headers = splitRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 0) { rows.push(splitRow(lines[i])); i++; }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      blocks.push({ type: hMatch[1].length === 1 ? 'h1' : hMatch[1].length === 2 ? 'h2' : 'h3', text: stripInlineMarkdown(hMatch[2].trim()) });
      i++;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) { quoteLines.push(lines[i].trim().replace(/^>\s?/, '')); i++; }
      const joined = quoteLines.join('\n');
      blocks.push({ type: /^(?:NOTE|TIP|IMPORTANT|KEY POINT|DEFINITION|SUMMARY|WARNING)[:\s]/i.test(joined) ? 'callout' : 'quote', text: stripInlineMarkdown(joined) });
      continue;
    }

    if (/^[-*+•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+•]\s+/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^[-*+•]\s+/, '')); i++; }
      blocks.push({ type: 'bullet', items });
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^\d+[.)]\s+/, '')); i++; }
      blocks.push({ type: 'numbered', items });
      continue;
    }

    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length && lines[i].trim().length > 0 && !/^(#{1,4}\s|```|>|[-*+•]\s|\d+[.)]\s|([-*_])\1{2,}$)/.test(lines[i].trim())) {
      if (lines[i].includes('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|/.test(lines[i + 1].trim())) break;
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }
  return blocks;
}

function buildDocxInlineRuns(text: string, baseColor = '1F2937', baseSize = 22): TextRun[] {
  const runs: TextRun[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) runs.push(new TextRun({ text: text.slice(last, match.index), color: baseColor, size: baseSize, font: 'Calibri' }));
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) runs.push(new TextRun({ text: token.slice(2, -2), bold: true, color: baseColor, size: baseSize, font: 'Calibri' }));
    else if (token.startsWith('*') && token.endsWith('*')) runs.push(new TextRun({ text: token.slice(1, -1), italics: true, color: baseColor, size: baseSize, font: 'Calibri' }));
    else if (token.startsWith('`') && token.endsWith('`')) runs.push(new TextRun({ text: token.slice(1, -1), font: 'Consolas', size: Math.max(18, baseSize - 2), color: '111827', shading: { type: ShadingType.SOLID, color: 'F3F4F6' } }));
    last = pattern.lastIndex;
  }
  if (last < text.length) runs.push(new TextRun({ text: text.slice(last), color: baseColor, size: baseSize, font: 'Calibri' }));
  return runs.length > 0 ? runs : [new TextRun({ text, color: baseColor, size: baseSize, font: 'Calibri' })];
}

export async function renderStyledDocxBuffer(input: StructuredDocumentInput): Promise<Buffer> {
  const theme = THEME_HEX[input.theme || 'indigo'];
  const title = input.title || 'Untitled Document';
  const blocks = parseMarkdownBlocks(input.content || '');
  const children: Array<Paragraph | Table> = [];

  if (input.includeCoverPage) {
    children.push(
      new Paragraph({ spacing: { before: 1400, after: 180 }, children: [] }),
      new Paragraph({ spacing: { after: 200 }, border: { bottom: { color: theme.accent, size: 18, style: BorderStyle.SINGLE, space: 8 } }, children: [new TextRun({ text: title, bold: true, size: 56, color: theme.primary, font: 'Calibri' })] })
    );
    if (input.subtitle) children.push(new Paragraph({ spacing: { before: 140, after: 280 }, children: [new TextRun({ text: input.subtitle, size: 28, color: '4B5563', font: 'Calibri' })] }));
    children.push(
      new Paragraph({ spacing: { before: 600, after: 80 }, children: [new TextRun({ text: `Prepared by: ${input.author || 'Adi AI'}`, size: 22, color: '6B7280', font: 'Calibri' })] }),
      new Paragraph({ children: [new PageBreak()] })
    );
  } else {
    children.push(new Paragraph({ spacing: { before: 60, after: input.subtitle ? 80 : 200 }, border: { bottom: { color: theme.border, size: 8, style: BorderStyle.SINGLE, space: 6 } }, children: [new TextRun({ text: title, bold: true, size: 42, color: theme.primary, font: 'Calibri' })] }));
    if (input.subtitle) children.push(new Paragraph({ spacing: { after: 220 }, children: [new TextRun({ text: input.subtitle, italics: true, size: 22, color: '6B7280', font: 'Calibri' })] }));
  }

  if (input.includeToc) {
    const headings = blocks.filter((b) => b.type === 'h1' || b.type === 'h2');
    if (headings.length >= 2) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 120, after: 120 }, children: [new TextRun({ text: 'Table of Contents', bold: true, size: 28, color: theme.primary, font: 'Calibri' })] }));
      headings.forEach((h, idx) => children.push(new Paragraph({ spacing: { after: 60 }, indent: { left: h.type === 'h2' ? 360 : 0 }, children: [new TextRun({ text: `${idx + 1}. ${h.text || ''}`, size: 21, color: '374151', font: 'Calibri' })] })));
    }
  }

  for (const b of blocks) {
    if (b.type === 'pagebreak') children.push(new Paragraph({ children: [new PageBreak()] }));
    else if (b.type === 'hr') children.push(new Paragraph({ spacing: { before: 160, after: 160 }, border: { bottom: { color: theme.border, size: 6, style: BorderStyle.SINGLE, space: 4 } }, children: [] }));
    else if (b.type === 'h1') children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 280, after: 120 }, children: [new TextRun({ text: b.text || '', bold: true, size: 32, color: theme.primary, font: 'Calibri' })] }));
    else if (b.type === 'h2') children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 220, after: 100 }, children: [new TextRun({ text: b.text || '', bold: true, size: 26, color: theme.accent, font: 'Calibri' })] }));
    else if (b.type === 'h3') children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, spacing: { before: 160, after: 80 }, children: [new TextRun({ text: b.text || '', bold: true, size: 23, color: '1F2937', font: 'Calibri' })] }));
    else if (b.type === 'bullet') (b.items || []).forEach((item) => children.push(new Paragraph({ bullet: { level: 0 }, spacing: { after: 70, line: 276 }, children: buildDocxInlineRuns(item) })));
    else if (b.type === 'numbered') (b.items || []).forEach((item, idx) => children.push(new Paragraph({ indent: { left: 360, hanging: 240 }, spacing: { after: 70, line: 276 }, children: [new TextRun({ text: `${idx + 1}. `, bold: true, color: theme.accent, size: 22, font: 'Calibri' }), ...buildDocxInlineRuns(item)] })));
    else if (b.type === 'callout' || b.type === 'quote') children.push(new Paragraph({ indent: { left: 260, right: 160 }, spacing: { before: 120, after: 120, line: 276 }, shading: { type: ShadingType.SOLID, color: theme.softBg }, border: { left: { color: theme.accent, size: 18, style: BorderStyle.SINGLE, space: 10 } }, children: [new TextRun({ text: b.text || '', italics: b.type === 'quote', size: 21, color: '1F2937', font: 'Calibri' })] }));
    else if (b.type === 'code') {
      String(b.text || '').split('\n').forEach((cl) => children.push(new Paragraph({ spacing: { after: 20 }, indent: { left: 180, right: 180 }, shading: { type: ShadingType.SOLID, color: 'F3F4F6' }, children: [new TextRun({ text: cl || ' ', font: 'Consolas', size: 18, color: '111827' })] })));
      children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
    } else if (b.type === 'table' && b.headers?.length) {
      const colCount = b.headers.length;
      const colWidth = Math.floor(100 / colCount);
      const headerRow = new TableRow({ tableHeader: true, children: b.headers.map((h) => new TableCell({ width: { size: colWidth, type: WidthType.PERCENTAGE }, shading: { type: ShadingType.SOLID, color: theme.primary }, children: [new Paragraph({ spacing: { before: 80, after: 80 }, children: [new TextRun({ text: h, bold: true, color: 'FFFFFF', size: 20, font: 'Calibri' })] })] })) });
      const dataRows = (b.rows || []).map((r, rIdx) => new TableRow({ children: Array.from({ length: colCount }, (_, cIdx) => new TableCell({ width: { size: colWidth, type: WidthType.PERCENTAGE }, shading: rIdx % 2 === 1 ? { type: ShadingType.SOLID, color: theme.softBg } : undefined, children: [new Paragraph({ spacing: { before: 60, after: 60 }, children: [new TextRun({ text: r[cIdx] ?? '', color: '1F2937', size: 19, font: 'Calibri' })] })] })) }));
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [headerRow, ...dataRows] }), new Paragraph({ spacing: { after: 160 }, children: [] }));
    } else if (b.type === 'paragraph') {
      children.push(new Paragraph({ spacing: { after: 130, line: 288 }, children: buildDocxInlineRuns(b.text || '') }));
    }
  }

  if (input.bibliography?.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 260, after: 100 }, children: [new TextRun({ text: 'References', bold: true, size: 26, color: theme.primary, font: 'Calibri' })] }));
    input.bibliography.forEach((ref, idx) => children.push(new Paragraph({ indent: { left: 360, hanging: 240 }, spacing: { after: 60 }, children: [new TextRun({ text: `[${idx + 1}] ${ref}`, size: 20, color: '374151', font: 'Calibri' })] })));
  }

  const doc = new Document({
    creator: input.author || 'Adi AI',
    title,
    sections: [{
      properties: { page: { margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 }, size: input.pageSize === 'a4' ? { width: 11906, height: 16838 } : { width: 12240, height: 15840 } } },
      headers: input.headerText ? { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: input.headerText, size: 17, color: '9CA3AF', font: 'Calibri' })] })] }) } : undefined,
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [...(input.footerText ? [new TextRun({ text: `${input.footerText}  ·  `, size: 17, color: '9CA3AF', font: 'Calibri' })] : []), ...(input.includePageNumbers !== false ? [new TextRun({ text: 'Page ', size: 17, color: '9CA3AF', font: 'Calibri' }), new TextRun({ children: [PageNumber.CURRENT], size: 17, color: '9CA3AF', font: 'Calibri' }), new TextRun({ text: ' of ', size: 17, color: '9CA3AF', font: 'Calibri' }), new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 17, color: '9CA3AF', font: 'Calibri' })] : [])] })] }) },
      children,
    }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

export function renderStyledPdfBuffer(input: StructuredDocumentInput): Buffer {
  const theme = THEME_HEX[input.theme || 'indigo'];
  const doc = new jsPDF({ unit: 'pt', format: input.pageSize === 'a4' ? 'a4' : 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 50;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 54;
  let y = 56;

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomLimit) { doc.addPage(); y = 56; }
  };

  const title = input.title || 'Untitled Document';
  const blocks = parseMarkdownBlocks(input.content || '');

  if (input.includeCoverPage) {
    doc.setFillColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]);
    doc.rect(0, 0, pageWidth, 14, 'F');
    y = pageHeight * 0.32;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(30); doc.setTextColor(17, 24, 39);
    const tLines = doc.splitTextToSize(title, contentWidth);
    doc.text(tLines, marginX, y); y += tLines.length * 36 + 12;
    if (input.subtitle) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(14); doc.setTextColor(75, 85, 99);
      const sLines = doc.splitTextToSize(input.subtitle, contentWidth);
      doc.text(sLines, marginX, y); y += sLines.length * 20 + 24;
    }
    doc.setDrawColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]); doc.setLineWidth(2); doc.line(marginX, y, marginX + 120, y);
    y += 32; doc.setFontSize(11); doc.setTextColor(107, 114, 128);
    doc.text(`Prepared by ${input.author || 'Adi AI'}  ·  ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`, marginX, y);
    doc.addPage(); y = 56;
  } else {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(22); doc.setTextColor(17, 24, 39);
    const tLines = doc.splitTextToSize(title, contentWidth);
    doc.text(tLines, marginX, y); y += tLines.length * 27;
    if (input.subtitle) { doc.setFont('helvetica', 'italic'); doc.setFontSize(11); doc.setTextColor(107, 114, 128); doc.text(doc.splitTextToSize(input.subtitle, contentWidth), marginX, y + 4); y += 20; }
    doc.setDrawColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]); doc.setLineWidth(1.5); doc.line(marginX, y + 2, pageWidth - marginX, y + 2);
    y += 22;
  }

  if (input.includeToc) {
    const headings = blocks.filter((b) => b.type === 'h1' || b.type === 'h2');
    if (headings.length >= 2) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]);
      doc.text('Contents', marginX, y); y += 18;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(55, 65, 81);
      headings.forEach((h, idx) => { ensureSpace(16); doc.text(`${idx + 1}. ${h.text || ''}`, marginX + (h.type === 'h2' ? 14 : 0), y); y += 15; });
      y += 14;
    }
  }

  for (const b of blocks) {
    if (b.type === 'pagebreak') { doc.addPage(); y = 56; }
    else if (b.type === 'hr') { ensureSpace(18); doc.setDrawColor(209, 213, 219); doc.setLineWidth(0.75); doc.line(marginX, y + 6, pageWidth - marginX, y + 6); y += 18; }
    else if (b.type === 'h1') { ensureSpace(34); y += 8; doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 24, 39); const l = doc.splitTextToSize(b.text || '', contentWidth); doc.text(l, marginX, y); y += l.length * 20 + 6; }
    else if (b.type === 'h2') { ensureSpace(28); y += 6; doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]); const l = doc.splitTextToSize(b.text || '', contentWidth); doc.text(l, marginX, y); y += l.length * 17 + 4; }
    else if (b.type === 'h3') { ensureSpace(24); doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.setTextColor(31, 41, 55); const l = doc.splitTextToSize(b.text || '', contentWidth); doc.text(l, marginX, y); y += l.length * 15 + 3; }
    else if (b.type === 'paragraph') {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(31, 41, 55);
      for (const ln of doc.splitTextToSize(stripInlineMarkdown(b.text || ''), contentWidth)) { ensureSpace(15); doc.text(String(ln), marginX, y); y += 14.5; }
      y += 7;
    } else if (b.type === 'bullet' || b.type === 'numbered') {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(31, 41, 55);
      (b.items || []).forEach((item, idx) => {
        const prefix = b.type === 'bullet' ? '•' : `${idx + 1}.`;
        const wrapped = doc.splitTextToSize(stripInlineMarkdown(item), contentWidth - 18);
        ensureSpace(wrapped.length * 14.5 + 4); doc.text(prefix, marginX + 2, y);
        wrapped.forEach((ln: string) => { doc.text(ln, marginX + 16, y); y += 14.5; });
        y += 2;
      });
      y += 6;
    } else if (b.type === 'quote' || b.type === 'callout') {
      const wrapped = doc.splitTextToSize(stripInlineMarkdown(b.text || ''), contentWidth - 24);
      const boxH = wrapped.length * 14.5 + 16;
      ensureSpace(boxH + 8);
      doc.setFillColor(243, 244, 246); doc.rect(marginX, y - 10, contentWidth, boxH, 'F');
      doc.setFillColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]); doc.rect(marginX, y - 10, 3, boxH, 'F');
      doc.setFont('helvetica', b.type === 'quote' ? 'italic' : 'normal'); doc.setFontSize(10); doc.setTextColor(31, 41, 55);
      wrapped.forEach((ln: string) => { doc.text(ln, marginX + 12, y + 3); y += 14.5; });
      y += 14;
    } else if (b.type === 'code') {
      doc.setFont('courier', 'normal'); doc.setFontSize(8.5);
      const maxCols = Math.floor((contentWidth - 18) / 5.1);
      for (const rl of String(b.text || '').split('\n')) {
        const chunks = rl.length <= maxCols ? [rl] : (rl.match(new RegExp(`.{1,${maxCols}}`, 'g')) || [rl]);
        for (const cl of chunks) { ensureSpace(13); doc.setFillColor(243, 244, 246); doc.rect(marginX, y - 9, contentWidth, 12.5, 'F'); doc.setTextColor(17, 24, 39); doc.text(cl, marginX + 8, y); y += 12; }
      }
      y += 10;
    } else if (b.type === 'table' && b.headers?.length) {
      const colCount = b.headers.length;
      const colW = contentWidth / colCount;
      ensureSpace(38);
      doc.setFillColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]); doc.rect(marginX, y - 10, contentWidth, 20, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(255, 255, 255);
      b.headers.forEach((h, cIdx) => doc.text(String(h).slice(0, 28), marginX + cIdx * colW + 6, y + 3));
      y += 16;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
      (b.rows || []).forEach((r, rIdx) => {
        const cellWraps = Array.from({ length: colCount }, (_, cIdx) => doc.splitTextToSize(String(r[cIdx] ?? ''), colW - 10));
        const rowH = Math.max(1, ...cellWraps.map((cw) => cw.length)) * 12 + 8;
        ensureSpace(rowH);
        if (rIdx % 2 === 1) { doc.setFillColor(248, 250, 252); doc.rect(marginX, y - 6, contentWidth, rowH, 'F'); }
        doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.5); doc.line(marginX, y + rowH - 6, pageWidth - marginX, y + rowH - 6);
        doc.setTextColor(31, 41, 55);
        cellWraps.forEach((cw, cIdx) => cw.forEach((ln: string, lIdx: number) => doc.text(ln, marginX + cIdx * colW + 6, y + 5 + lIdx * 12)));
        y += rowH;
      });
      y += 12;
    }
  }

  if (input.bibliography?.length) {
    ensureSpace(32); doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(theme.rgb[0], theme.rgb[1], theme.rgb[2]);
    doc.text('References', marginX, y); y += 18;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(55, 65, 81);
    input.bibliography.forEach((ref, idx) => { const w = doc.splitTextToSize(`[${idx + 1}] ${ref}`, contentWidth); ensureSpace(w.length * 13); doc.text(w, marginX, y); y += w.length * 13 + 3; });
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (input.includeCoverPage && p === 1) continue;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(148, 163, 184);
    if (input.headerText) doc.text(input.headerText, marginX, 28);
    if (input.includePageNumbers !== false || input.footerText) {
      const parts = [input.footerText, input.includePageNumbers !== false ? `Page ${p} of ${totalPages}` : ''].filter(Boolean);
      doc.text(parts.join('  ·  '), pageWidth / 2, pageHeight - 24, { align: 'center' });
    }
  }
  return Buffer.from(doc.output('arraybuffer'));
}

export function renderStyledHtml(input: StructuredDocumentInput): string {
  const theme = THEME_HEX[input.theme || 'indigo'];
  const title = input.title || 'Document';
  const blocks = parseMarkdownBlocks(input.content || '');
  const inlineHtml = (s: string) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const body: string[] = [];
  if (input.title) body.push(`<h1>${escapeHtml(title)}</h1>`);
  if (input.subtitle) body.push(`<p class="subtitle">${escapeHtml(input.subtitle)}</p>`);
  for (const b of blocks) {
    if (b.type === 'h1') body.push(`<h1>${inlineHtml(b.text || '')}</h1>`);
    else if (b.type === 'h2') body.push(`<h2>${inlineHtml(b.text || '')}</h2>`);
    else if (b.type === 'h3') body.push(`<h3>${inlineHtml(b.text || '')}</h3>`);
    else if (b.type === 'paragraph') body.push(`<p>${inlineHtml(b.text || '')}</p>`);
    else if (b.type === 'bullet') body.push(`<ul>${(b.items || []).map((i) => `<li>${inlineHtml(i)}</li>`).join('')}</ul>`);
    else if (b.type === 'numbered') body.push(`<ol>${(b.items || []).map((i) => `<li>${inlineHtml(i)}</li>`).join('')}</ol>`);
    else if (b.type === 'quote' || b.type === 'callout') body.push(`<blockquote>${inlineHtml(b.text || '')}</blockquote>`);
    else if (b.type === 'hr') body.push('<hr />');
    else if (b.type === 'code') body.push(`<pre><code>${escapeHtml(b.text || '')}</code></pre>`);
    else if (b.type === 'table' && b.headers?.length) {
      body.push(`<table><thead><tr>${b.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${(b.rows || []).map((r) => `<tr>${b.headers!.map((_, idx) => `<td>${escapeHtml(r[idx] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    }
  }
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(title)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f2937;line-height:1.68;max-width:820px;margin:40px auto;padding:0 24px}h1{font-size:2rem;color:#${theme.primary};border-bottom:2px solid #${theme.border};padding-bottom:10px}h2{font-size:1.4rem;color:#${theme.accent};margin-top:28px}.subtitle{color:#6b7280;font-style:italic}blockquote{background:#${theme.softBg};border-left:4px solid #${theme.accent};margin:18px 0;padding:12px 16px}code{background:#f3f4f6;padding:2px 6px;border-radius:4px;font-family:monospace}pre{background:#0f172a;color:#f8fafc;padding:16px;border-radius:10px;overflow-x:auto}pre code{background:transparent;color:inherit;padding:0}table{border-collapse:collapse;width:100%;margin:20px 0}th{background:#${theme.primary};color:#fff;text-align:left;padding:10px 12px}td{border-bottom:1px solid #e5e7eb;padding:9px 12px}</style></head><body>${body.join('\n')}</body></html>`;
}

export function renderRtfContent(input: StructuredDocumentInput): string {
  const blocks = parseMarkdownBlocks(input.content || '');
  const parts: string[] = ['{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Calibri;}{\\f1 Consolas;}}', '\\viewkind4\\uc1\\pard\\sa180\\sl276\\slmult1\\f0\\fs22'];
  if (input.title) parts.push(`\\pard\\sa200\\b\\fs36 ${escapeRtf(input.title)}\\b0\\fs22\\par`);
  for (const b of blocks) {
    if (b.type === 'h1') parts.push(`\\pard\\sb240\\sa120\\b\\fs30 ${escapeRtf(b.text || '')}\\b0\\fs22\\par`);
    else if (b.type === 'h2') parts.push(`\\pard\\sb180\\sa90\\b\\fs26 ${escapeRtf(b.text || '')}\\b0\\fs22\\par`);
    else if (b.type === 'bullet') (b.items || []).forEach((item) => parts.push(`\\pard\\li360\\sa60 \\bullet  ${escapeRtf(stripInlineMarkdown(item))}\\par`));
    else if (b.type === 'numbered') (b.items || []).forEach((item, idx) => parts.push(`\\pard\\li360\\sa60 ${idx + 1}. ${escapeRtf(stripInlineMarkdown(item))}\\par`));
    else if (b.type === 'code') parts.push(`\\pard\\li240\\sa120\\f1\\fs18 ${escapeRtf(b.text || '').replace(/\n/g, '\\line ')}\\f0\\fs22\\par`);
    else if (b.text) parts.push(`\\pard\\sa140 ${escapeRtf(stripInlineMarkdown(b.text))}\\par`);
  }
  parts.push('}');
  return parts.join('\n');
}

export async function renderOdtBuffer(input: StructuredDocumentInput): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  zip.file('META-INF/manifest.xml', `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`);
  const blocks = parseMarkdownBlocks(input.content || '');
  const xmlBody: string[] = [];
  if (input.title) xmlBody.push(`<text:h text:outline-level="1">${escapeXml(input.title)}</text:h>`);
  for (const b of blocks) {
    if (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') xmlBody.push(`<text:h text:outline-level="${b.type === 'h1' ? 1 : b.type === 'h2' ? 2 : 3}">${escapeXml(b.text || '')}</text:h>`);
    else if (b.type === 'bullet' || b.type === 'numbered') xmlBody.push(`<text:list>${(b.items || []).map((it) => `<text:list-item><text:p>${escapeXml(stripInlineMarkdown(it))}</text:p></text:list-item>`).join('')}</text:list>`);
    else if (b.text) xmlBody.push(`<text:p>${escapeXml(stripInlineMarkdown(b.text))}</text:p>`);
  }
  zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body><office:text>${xmlBody.join('')}</office:text></office:body></office:document-content>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

export async function renderEpubBuffer(input: StructuredDocumentInput): Promise<Buffer> {
  const zip = new JSZip();
  const title = input.title || 'Adi AI Book';
  const htmlDoc = renderStyledHtml({ ...input, title });
  const bodyMatch = htmlDoc.match(/<body>([\s\S]*?)<\/body>/i);
  const innerBody = bodyMatch ? bodyMatch[1] : `<p>${escapeHtml(input.content || '')}</p>`;
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="BookId">urn:uuid:${Date.now().toString(16)}-adiaiastra</dc:identifier><dc:title>${escapeXml(title)}</dc:title><dc:creator>${escapeXml(input.author || 'Adi AI')}</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="chap1" href="chapter1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chap1"/></spine></package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="chapter1.xhtml">${escapeXml(title)}</a></li></ol></nav></body></html>`);
  zip.file('OEBPS/chapter1.xhtml', `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeXml(title)}</title></head><body>${innerBody}</body></html>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

export function renderSubtitles(content: string, format: 'srt' | 'vtt'): string {
  const raw = String(content || '').trim();
  if (format === 'vtt' && /^WEBVTT/i.test(raw)) return raw;
  if (format === 'srt' && /\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/.test(raw)) return raw;
  if (format === 'vtt' && /\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(raw)) return `WEBVTT\n\n${raw.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
  if (format === 'srt' && /^WEBVTT/i.test(raw)) return raw.replace(/^WEBVTT[^\n]*\n+/i, '').replace(/(\d{2}:\d{2}:\d{2})\.(\d{3})/g, '$1,$2').trim();
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const sep = format === 'vtt' ? '.' : ',';
  const fmtTime = (sec: number) => `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}${sep}000`;
  const cues = lines.map((line, idx) => `${idx + 1}\n${fmtTime(idx * 3)} --> ${fmtTime((idx + 1) * 3)}\n${line}`);
  return format === 'vtt' ? `WEBVTT\n\n${cues.join('\n\n')}\n` : `${cues.join('\n\n')}\n`;
}
