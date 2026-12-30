import Papa from 'papaparse';
import { parseNumber } from '../core/intervals';
import type { CellValue } from '../core/types';

export interface RawTable {
  source: string; // file name (+ sheet)
  headers: string[];
  rows: CellValue[][];
  /** Came with one depth per row: geophysics curves. */
  curve?: boolean;
}

const MISSING = new Set([-99, -999, -9999]);

function cleanCell(v: unknown, decimalComma = false): CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) && !MISSING.has(v) ? v : null;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  if (s === '' || /^(na|n\/a|null|nan|-|--)$/i.test(s)) return null;
  if (/^(0\d+|\d+e\d+)$/i.test(s)) return s; // names like 001 or 1E5 keep their spelling; read as numbers where a number is asked for
  const n = parseNumber(s, decimalComma);
  if (n !== null) return MISSING.has(n) ? null : n;
  return decimalComma && /^[<>]\s*\d*,\d+$/.test(s) ? s.replace(',', '.') : s;
}

function fromMatrix(source: string, matrix: unknown[][], decimalComma = false): RawTable | null {
  // Find header row: first row with >= 2 non-empty text cells
  let h = 0;
  while (h < Math.min(matrix.length, 20)) {
    const row = matrix[h] ?? [];
    const txt = row.filter((c) => typeof c === 'string' && c.trim() !== '').length;
    if (txt >= 2) break;
    h++;
  }
  if (h >= matrix.length) return null;
  const headers = (matrix[h] ?? []).map((c, i) => (c === null || c === undefined || String(c).trim() === '' ? `col${i + 1}` : String(c).trim()));
  const rows: CellValue[][] = [];
  for (let i = h + 1; i < matrix.length; i++) {
    const r = matrix[i] ?? [];
    const cells = headers.map((_, j) => cleanCell(r[j], decimalComma));
    if (cells.every((c) => c === null)) continue;
    rows.push(cells);
  }
  return { source, headers, rows };
}

export async function parseFile(file: File): Promise<RawTable[]> {
  const name = file.name;
  const lower = name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    const { default: readXlsxFile } = await import('read-excel-file/browser');
    const sheets = await readXlsxFile(file);
    const out: RawTable[] = [];
    for (const s of sheets) {
      const t = fromMatrix(`${name} › ${s.sheet}`, s.data as unknown[][]);
      if (t && t.rows.length) out.push(t);
    }
    return out;
  }
  if (lower.endsWith('.xls')) {
    throw new Error(`${name}: legacy .xls is not supported, please save as .xlsx or .csv`);
  }
  if (file.size > 500e6) throw new Error(`${name} is ${Math.round(file.size / 1e6)} MB, too large to read as a table. Block models can be this large: they need X, Y and Z columns. Split drill hole tables into smaller files.`);
  const text = await file.text();
  return parseText(name, text);
}

export function parseText(source: string, text: string): RawTable[] {
  const res = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter: '' });
  // Files split by semicolons or tabs come from places that write 0,45. Not when the same file also writes 0.45.
  const cells = (res.data as unknown[][]).flat().map((c) => String(c).trim().replace(/^[<>]\s*/, ''));
  const comma = res.meta.delimiter !== ',' && !cells.some((c) => /^[-+]?\d*\.\d+$/.test(c)) && cells.some((c) => /^[-+]?\d+,\d+$/.test(c)) && (res.meta.delimiter === ';' || cells.some((c) => /^[-+]?\d+,(\d{1,2}|\d{4,})$/.test(c)));
  const t = fromMatrix(source, res.data as unknown[][], comma);
  return t ? [t] : [];
}

/** Text that a spreadsheet would run as a formula when the CSV is opened. Plain negative numbers are left alone. */
const RUNS = /^(?:[=@\t\r]|[+-](?![\d.]*(?:e[+-]?\d+)?$))/i;
/** One text cell of a CSV, quoted when needed. */
export const csvText = (s: string): string => Papa.unparse([[s]], { escapeFormulae: RUNS });

export function toCsv(headers: string[], rows: CellValue[][]): string {
  return Papa.unparse({ fields: headers, data: rows.map((r) => r.map((c) => (c === null ? '' : c))) }, { escapeFormulae: RUNS });
}
