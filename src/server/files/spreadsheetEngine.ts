import JSZip from 'jszip';

let excelJsLoader: Promise<any> | null = null;
function loadExcelJS() {
  if (!excelJsLoader) {
    excelJsLoader = import('exceljs').then((m: any) => m.default || m);
  }
  return excelJsLoader;
}

export interface SheetSpec {
  name?: string;
  headers: string[];
  rows: any[][];
  columnFormats?: Array<string | undefined>;
  includeTotalsRow?: boolean;
  autoFilter?: boolean;
  freezeHeader?: boolean;
}

export interface WorkbookBuildOptions {
  title?: string;
  creator?: string;
  sheets: SheetSpec[];
  includeSummarySheet?: boolean;
  accentHex?: string;
}

function escapeXml(str: string): string {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function colIndexToLetter(idx: number): string {
  let col = idx + 1;
  let letter = '';
  while (col > 0) {
    const rem = (col - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    col = Math.floor((col - 1) / 26);
  }
  return letter;
}

function coerceCellValue(val: any): any {
  if (val == null) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (typeof val === 'object' && typeof val.formula === 'string') return { formula: val.formula.replace(/^=/, '') };
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('=') && trimmed.length > 1) return { formula: trimmed.slice(1) };
    if (/^-?\d+(\.\d+)?$/.test(trimmed) && trimmed.length < 15) return Number(trimmed);
    return val;
  }
  return String(val);
}

function sanitizeSheetName(raw: string, used: Set<string>): string {
  const cleaned = String(raw || 'Sheet').replace(/[\\/?*\[\]:]/g, '_').trim().slice(0, 31) || 'Sheet';
  let candidate = cleaned;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = `_${n++}`;
    candidate = cleaned.slice(0, Math.max(1, 31 - suffix.length)) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function styleWorksheet(ws: any, spec: SheetSpec, accentHex: string) {
  const headers = Array.isArray(spec.headers) ? spec.headers : [];
  const rows = Array.isArray(spec.rows) ? spec.rows : [];
  const colCount = Math.max(headers.length, ...rows.map((r) => (Array.isArray(r) ? r.length : 1)), 1);

  if (headers.length > 0) {
    const hdr = ws.addRow(headers);
    hdr.height = 24;
    hdr.eachCell((cell: any) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 11 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${accentHex}` } };
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      cell.border = { top: { style: 'thin', color: { argb: `FF${accentHex}` } }, bottom: { style: 'medium', color: { argb: 'FF1E293B' } }, left: { style: 'thin', color: { argb: 'FFFFFFFF' } }, right: { style: 'thin', color: { argb: 'FFFFFFFF' } } };
    });
  }

  const numericCols = new Set<number>();
  const startDataRow = headers.length > 0 ? 2 : 1;

  rows.forEach((rawRow, rIdx) => {
    const rowArr = Array.isArray(rawRow) ? rawRow : [rawRow];
    const coerced = rowArr.map((v, cIdx) => {
      const c = coerceCellValue(v);
      // Include BOTH numbers and formula cells so computed columns get live SUM totals!
      if (typeof c === 'number' || (c && typeof c === 'object' && 'formula' in c)) {
        numericCols.add(cIdx);
      }
      return c;
    });
    const row = ws.addRow(coerced);
    row.eachCell({ includeEmpty: true }, (cell: any, colNum: number) => {
      const cIdx = colNum - 1;
      cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF1F2937' } };
      if (rIdx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } }, right: { style: 'thin', color: { argb: 'FFF1F5F9' } } };
      if (spec.columnFormats?.[cIdx]) cell.numFmt = spec.columnFormats[cIdx];
      cell.alignment = { vertical: 'middle', horizontal: typeof cell.value === 'number' || (cell.value && typeof cell.value === 'object' && 'formula' in cell.value) ? 'right' : 'left' };
    });
  });

  const lastDataRow = startDataRow + rows.length - 1;

  if (spec.includeTotalsRow && rows.length > 0 && numericCols.size > 0) {
    const totalValues = Array.from({ length: colCount }, (_, cIdx) => {
      if (cIdx === 0 && !numericCols.has(0)) return 'Total';
      if (numericCols.has(cIdx)) {
        const colLetter = colIndexToLetter(cIdx);
        return { formula: `SUM(${colLetter}${startDataRow}:${colLetter}${lastDataRow})` };
      }
      return '';
    });
    const totRow = ws.addRow(totalValues);
    totRow.height = 22;
    totRow.eachCell({ includeEmpty: true }, (cell: any, colNum: number) => {
      cell.font = { bold: true, name: 'Calibri', size: 10.5, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
      cell.border = { top: { style: 'thin', color: { argb: `FF${accentHex}` } }, bottom: { style: 'double', color: { argb: `FF${accentHex}` } } };
      if (spec.columnFormats?.[colNum - 1]) cell.numFmt = spec.columnFormats[colNum - 1];
    });
  }

  if (spec.autoFilter !== false && headers.length > 0 && rows.length > 0) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: lastDataRow, column: headers.length } };
  }
  if (spec.freezeHeader !== false && headers.length > 0) ws.views = [{ state: 'frozen', ySplit: 1 }];

  for (let c = 1; c <= colCount; c++) {
    let maxLen = String(headers[c - 1] || '').length;
    for (const r of rows) {
      const v = Array.isArray(r) ? r[c - 1] : r;
      const len = typeof v === 'object' && v?.formula ? 12 : String(v ?? '').length;
      if (len > maxLen) maxLen = len;
    }
    ws.getColumn(c).width = Math.min(48, Math.max(12, maxLen + 4));
  }
}

export async function renderStyledXlsxBuffer(options: WorkbookBuildOptions): Promise<Buffer> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = options.creator || 'Adi AI';
  wb.created = new Date();
  const accentHex = (options.accentHex || '312E81').replace(/^#/, '').toUpperCase();
  const usedNames = new Set<string>();
  const sheets = options.sheets.length > 0 ? options.sheets : [{ name: 'Sheet1', headers: ['Content'], rows: [['']] }];
  const sheetMeta: Array<{ name: string; rows: number; cols: number }> = [];

  for (const spec of sheets) {
    const safeName = sanitizeSheetName(spec.name || 'Sheet', usedNames);
    const ws = wb.addWorksheet(safeName);
    styleWorksheet(ws, spec, accentHex);
    sheetMeta.push({ name: safeName, rows: spec.rows?.length || 0, cols: spec.headers?.length || 0 });
  }

  if (options.includeSummarySheet && sheetMeta.length > 0) {
    const summaryName = sanitizeSheetName('Summary', usedNames);
    const sumWs = wb.addWorksheet(summaryName);
    styleWorksheet(sumWs, { name: summaryName, headers: ['Worksheet', 'Data Rows', 'Columns', 'Row Count Formula'], rows: sheetMeta.map((m) => [m.name, m.rows, m.cols, { formula: `COUNTA('${m.name.replace(/'/g, "''")}'!A2:A10000)` }]), includeTotalsRow: true, autoFilter: false }, accentHex);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function editExistingXlsxBuffer(
  existingBuf: Buffer,
  edits: { addSheets?: SheetSpec[]; appendRows?: Array<{ sheetName: string; rows: any[][] }>; updateCells?: Array<{ sheetName: string; cell: string; value: any }>; accentHex?: string }
): Promise<{ buffer: Buffer; summary: string }> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(existingBuf);
  const accentHex = (edits.accentHex || '312E81').replace(/^#/, '').toUpperCase();
  const usedNames = new Set<string>(wb.worksheets.map((w: any) => w.name.toLowerCase()));
  const actions: string[] = [];

  for (const s of edits.addSheets || []) {
    const safeName = sanitizeSheetName(s.name || 'NewSheet', usedNames);
    styleWorksheet(wb.addWorksheet(safeName), s, accentHex);
    actions.push(`Added sheet "${safeName}" (${s.rows?.length || 0} rows)`);
  }
  for (const app of edits.appendRows || []) {
    const ws = wb.getWorksheet(app.sheetName) || wb.worksheets[0];
    if (!ws) continue;
    for (const r of app.rows || []) ws.addRow(r.map(coerceCellValue));
    actions.push(`Appended ${app.rows.length} row(s) to "${ws.name}"`);
  }
  for (const upd of edits.updateCells || []) {
    const ws = wb.getWorksheet(upd.sheetName) || wb.worksheets[0];
    if (!ws) continue;
    ws.getCell(upd.cell).value = coerceCellValue(upd.value);
    actions.push(`Updated ${ws.name}!${upd.cell}`);
  }
  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), summary: actions.join('; ') || 'Preserved existing workbook without changes.' };
}

export async function renderOdsBuffer(sheets: SheetSpec[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { compression: 'STORE' });
  zip.file('META-INF/manifest.xml', `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`);
  const tablesXml = (sheets.length ? sheets : [{ name: 'Sheet1', headers: [], rows: [] }]).map((s) => {
    const allRows = [...(s.headers?.length ? [s.headers] : []), ...(s.rows || [])];
    return `<table:table table:name="${escapeXml(s.name || 'Sheet1')}">${allRows.map((r) => `<table:table-row>${(Array.isArray(r) ? r : [r]).map((c) => typeof c === 'number' ? `<table:table-cell office:value-type="float" office:value="${c}"><text:p>${c}</text:p></table:table-cell>` : `<table:table-cell office:value-type="string"><text:p>${escapeXml(String(c ?? ''))}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table>`;
  }).join('');
  zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.2"><office:body><office:spreadsheet>${tablesXml}</office:spreadsheet></office:body></office:document-content>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

export function summarizeSheetStatistics(sheet: SheetSpec) {
  return (sheet.headers || []).map((col, idx) => {
    const nonEmpty = (sheet.rows || []).map((r) => (Array.isArray(r) ? r[idx] : undefined)).filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
    const nums = nonEmpty.map((v) => Number(v)).filter((n) => Number.isFinite(n));
    if (nums.length === 0) return { column: col, count: nonEmpty.length, numericCount: 0 };
    const sum = nums.reduce((a, b) => a + b, 0);
    return { column: col, count: nonEmpty.length, numericCount: nums.length, sum: Math.round(sum * 100) / 100, average: Math.round((sum / nums.length) * 100) / 100, min: Math.min(...nums), max: Math.max(...nums) };
  });
}

export async function parseXlsxForPreview(absPath: string): Promise<Array<{ name: string; headers: string[]; rows: string[][]; formulas: number }>> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(absPath);
  const tables: Array<{ name: string; headers: string[]; rows: string[][]; formulas: number }> = [];
  wb.eachSheet((ws: any) => {
    const sheetRows: string[][] = [];
    let formulas = 0;
    ws.eachRow((row: any) => {
      sheetRows.push((row.values as any[]).slice(1).map((v) => {
        if (v == null) return '';
        if (typeof v === 'object' && 'formula' in v) { formulas++; return v.result != null ? String(v.result) : `=${v.formula}`; }
        if (typeof v === 'object' && 'text' in v) return String(v.text);
        if (typeof v === 'object' && 'richText' in v) return v.richText.map((rt: any) => rt.text).join('');
        return String(v);
      }));
    });
    if (sheetRows.length > 0) tables.push({ name: ws.name, headers: sheetRows[0], rows: sheetRows.slice(1, 201), formulas });
  });
  return tables;
}
