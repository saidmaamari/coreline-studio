// QA/QC checks for lab data: certified reference materials (CRMs), blanks and duplicates.
import { toNumber } from './intervals';
import type { CrmCert, QcData, QcSample, QcType } from './types';
import type { RawTable } from '../io/parse';

const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');

export function classifyType(raw: string | null | undefined): QcType {
  const s = (raw ?? '').toLowerCase();
  if (!s.trim()) return 'other';
  if (/(crm|std|stand|refer|cert|oreas|geostat)/.test(s)) return 'crm';
  if (/(blank|blk)/.test(s)) return 'blank';
  if (/(coarse|crush|prep|cdup|cd\b|reject)/.test(s)) return 'coarse-dup';
  if (/(pulp|pdup|pd\b|lab ?dup|repeat|rep\b|re-?assay)/.test(s)) return 'pulp-dup';
  if (/(field|fdup|fd\b|dup|twin|quarter)/.test(s)) return 'field-dup';
  return 'other';
}

/** Relative-difference tolerance per duplicate type (|a-b| / mean). Common industry targets. */
export const DUP_TOLERANCE: Record<string, number> = { 'field-dup': 0.3, 'coarse-dup': 0.2, 'pulp-dup': 0.1 };
export const DUP_LABEL: Record<string, string> = { 'field-dup': 'Field duplicates', 'coarse-dup': 'Coarse (crush) duplicates', 'pulp-dup': 'Pulp duplicates' };

function find(headers: string[], re: RegExp, used: Set<number>): number | undefined {
  const hs = headers.map(norm);
  for (let i = 0; i < hs.length; i++) if (!used.has(i) && re.test(hs[i])) { used.add(i); return i; }
  return undefined;
}

/** Build QC data from an imported table (one row per sample). */
export function buildQc(t: RawTable, existing?: QcData): QcData {
  const used = new Set<number>();
  const type = find(t.headers, /^(qc|qctype|qccode|type|sampletype|controltype|qaqc|category|class)$/, used) ?? find(t.headers, /(qc|type|control)/, used);
  const crm = find(t.headers, /^(crm|crmid|crmname|std|stdid|standard|standardid|standardname|reference|refmaterial|stdcode)$/, used) ?? find(t.headers, /(crm|standard|stdid)/, used);
  const original = find(t.headers, /^(original|originalid|originalsample|parent|parentid|parentsample|orig|origid|dupof|primary|primarysample)$/, used) ?? find(t.headers, /(original|parent|dupof)/, used);
  const sample = find(t.headers, /^(sampleid|sample|sampleno|samplenumber|sampid|id|labid)$/, used) ?? find(t.headers, /sample/, used);
  const batch = find(t.headers, /^(batch|batchid|batchno|job|jobno|jobnumber|workorder|labjob|certificate|lab batch|dispatch)$/, used) ?? find(t.headers, /(batch|job|certif|dispatch)/, used);
  const hole = find(t.headers, /^(holeid|hole|bhid|dhid)$/, used);
  // remaining mostly-numeric columns are elements
  const elements: number[] = [];
  t.headers.forEach((_, j) => {
    if (used.has(j)) return;
    let n = 0, num = 0;
    for (const r of t.rows) { const v = r[j]; if (v === null) continue; n++; if (toNumber(v) !== null) num++; }
    if (n > 0 && num / n >= 0.7) elements.push(j);
  });
  const str = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
  const samples: QcSample[] = [];
  const originals: Record<string, Record<string, number | null>> = {};
  t.rows.forEach((r, i) => {
    const values: Record<string, number | null> = {};
    for (const j of elements) values[t.headers[j]] = toNumber(r[j]);
    const sid = str(sample !== undefined ? r[sample] : null) ?? `row${i + 1}`;
    const crmName = str(crm !== undefined ? r[crm] : null);
    let ty = classifyType(type !== undefined ? str(r[type]) : null);
    if (ty === 'other' && crmName) ty = 'crm';
    const orig = str(original !== undefined ? r[original] : null);
    if (ty === 'other' && orig) ty = 'field-dup';
    originals[sid] = values;
    samples.push({ sampleId: sid, batch: str(batch !== undefined ? r[batch] : null), holeId: str(hole !== undefined ? r[hole] : null), type: ty, crm: ty === 'crm' ? crmName ?? 'CRM' : null, original: orig, values });
  });
  const elementNames = elements.map((j) => t.headers[j]);
  // Keep certificates the user already typed in
  const certs: CrmCert[] = existing?.certs.slice() ?? [];
  for (const s of samples) if (s.type === 'crm' && s.crm) for (const e of elementNames) {
    if (!certs.some((c) => c.name === s.crm && c.element === e)) certs.push({ name: s.crm, element: e, value: NaN, sd: NaN });
  }
  const blankLimit: Record<string, number> = { ...(existing?.blankLimit ?? {}) };
  for (const e of elementNames) if (!(e in blankLimit)) {
    // default: 5 × the detection limit: the smallest "<x" in the file, else the smallest reported positive value
    let dl = Infinity, least = Infinity;
    const j = t.headers.indexOf(e);
    for (const r of t.rows) { const v = toNumber(r[j]); if (v === null || v <= 0) continue; if (/^\s*</.test(String(r[j]))) dl = Math.min(dl, v * 2); else least = Math.min(least, v); }
    if (!Number.isFinite(dl)) dl = least;
    blankLimit[e] = Number.isFinite(dl) ? +(dl * 5).toPrecision(3) : 0;
  }
  return { source: t.source, elements: elementNames, samples, originals, certs, blankLimit };
}

export type Status = 'pass' | 'warn' | 'fail';

export interface CrmPoint { seq: number; sampleId: string; batch: string | null; value: number; z: number; status: Status }

export function crmCheck(qc: QcData, name: string, element: string): { cert: CrmCert | null; points: CrmPoint[]; mean: number; biasPct: number; /** Results that a certificate could be held against. */ checked: number; pass: number; warn: number; fail: number } {
  const cert = qc.certs.find((c) => c.name === name && c.element === element) ?? null;
  const points: CrmPoint[] = [];
  qc.samples.forEach((s, seq) => {
    if (s.type !== 'crm' || s.crm !== name) return;
    const v = s.values[element];
    if (v === null || v === undefined) return;
    const ok = cert && Number.isFinite(cert.value) && Number.isFinite(cert.sd) && cert.sd > 0;
    const z = ok ? (v - cert!.value) / cert!.sd : NaN;
    const status: Status = !ok ? 'pass' : Math.abs(z) > 3 ? 'fail' : Math.abs(z) > 2 ? 'warn' : 'pass';
    points.push({ seq, sampleId: s.sampleId, batch: s.batch, value: v, z, status });
  });
  const mean = points.length ? points.reduce((a, p) => a + p.value, 0) / points.length : NaN;
  const biasPct = cert && Number.isFinite(cert.value) && cert.value !== 0 ? ((mean - cert.value) / cert.value) * 100 : NaN;
  const checked = points.filter((p) => Number.isFinite(p.z)).length;
  return { cert, points, mean, biasPct, checked, pass: points.filter((p) => p.status === 'pass').length, warn: points.filter((p) => p.status === 'warn').length, fail: points.filter((p) => p.status === 'fail').length };
}

export function blankCheck(qc: QcData, element: string): { limit: number; points: { seq: number; sampleId: string; batch: string | null; value: number; fail: boolean }[]; fails: number } {
  const limit = qc.blankLimit[element] ?? 0;
  const points: { seq: number; sampleId: string; batch: string | null; value: number; fail: boolean }[] = [];
  qc.samples.forEach((s, seq) => {
    if (s.type !== 'blank') return;
    const v = s.values[element];
    if (v === null || v === undefined) return;
    points.push({ seq, sampleId: s.sampleId, batch: s.batch, value: v, fail: limit > 0 && v > limit });
  });
  return { limit, points, fails: points.filter((p) => p.fail).length };
}

export interface DupPair { sampleId: string; original: string; batch: string | null; a: number; b: number; relDiff: number; ok: boolean }

export function dupCheck(qc: QcData, element: string, type: string): { pairs: DupPair[]; withinPct: number; tolerance: number } {
  const tol = DUP_TOLERANCE[type] ?? 0.3;
  const pairs: DupPair[] = [];
  for (const s of qc.samples) {
    if (s.type !== type || !s.original) continue;
    const b = s.values[element];
    const a = qc.originals[s.original]?.[element];
    if (a === null || a === undefined || b === null || b === undefined) continue;
    const mean = (a + b) / 2;
    const rel = mean > 0 ? Math.abs(a - b) / mean : 0;
    pairs.push({ sampleId: s.sampleId, original: s.original, batch: s.batch, a, b, relDiff: rel, ok: rel <= tol });
  }
  const within = pairs.filter((p) => p.ok).length;
  return { pairs, withinPct: pairs.length ? (within / pairs.length) * 100 : NaN, tolerance: tol };
}

export interface BatchIssue { batch: string; reasons: string[]; holes: string[] }

export function failedBatches(qc: QcData, element: string): BatchIssue[] {
  const issues = new Map<string, Set<string>>();
  const add = (b: string | null, why: string) => { const k = b ?? '(no batch)'; let s = issues.get(k); if (!s) issues.set(k, (s = new Set())); s.add(why); };
  const crms = [...new Set(qc.samples.filter((s) => s.type === 'crm' && s.crm).map((s) => s.crm!))];
  for (const c of crms) for (const p of crmCheck(qc, c, element).points) if (p.status === 'fail') add(p.batch, `${c} outside 3 SD (${p.sampleId})`);
  for (const p of blankCheck(qc, element).points) if (p.fail) add(p.batch, `Blank above limit (${p.sampleId})`);
  const out: BatchIssue[] = [];
  for (const [batch, why] of issues) {
    const holes = [...new Set(qc.samples.filter((s) => (s.batch ?? '(no batch)') === batch && s.holeId).map((s) => s.holeId!))];
    out.push({ batch, reasons: [...why], holes });
  }
  return out.sort((a, b) => b.reasons.length - a.reasons.length);
}
