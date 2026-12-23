import Papa from 'papaparse';
import type { CellValue } from '../core/types';

export interface RawTable {
  source: string; // file name (+ sheet)
  headers: string[];
  rows: CellValue[][];
}

function cleanCell(v: unknown): CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  if (s === '' || /^(na|n\/a|null|nan|-|--|-9999|-999|-99)$/i.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  if (Number.isFinite(n) && /^[-+]?[0-9.,]+(e[-+]?\d+)?$/i.test(s)) return n;
  return s;
}

function fromMatrix(source: string, matrix: unknown[][]): RawTable | null {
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
    const cells = headers.map((_, j) => cleanCell(r[j]));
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
  const text = await file.text();
  return parseText(name, text);
}

export function parseText(source: string, text: string): RawTable[] {
  const res = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter: '' });
  const t = fromMatrix(source, res.data as unknown[][]);
  return t ? [t] : [];
}

/** Text that a spreadsheet would run as a formula when the CSV is opened. Plain negative numbers are left alone. */
const RUNS = /^(?:[=@\t\r]|[+-](?![\d.]*(?:e[+-]?\d+)?$))/i;
/** One text cell of a CSV, quoted when needed. */
export const csvText = (s: string): string => Papa.unparse([[s]], { escapeFormulae: RUNS });

export function toCsv(headers: string[], rows: CellValue[][]): string {
  return Papa.unparse({ fields: headers, data: rows.map((r) => r.map((c) => (c === null ? '' : c))) }, { escapeFormulae: RUNS });
}
