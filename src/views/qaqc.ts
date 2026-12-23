import { blankCheck, buildQc, crmCheck, DUP_LABEL, dupCheck, failedBatches, type Status } from '../core/qaqc';
import { demoQcCsv, DEMO_CRMS } from '../demo/synth';
import { parseFile, parseText } from '../io/parse';
import { state } from '../state';
import { ask, download, fluid, fmt, h, numInput, select, toast } from '../ui/dom';
import { icon } from '../ui/icons';

let element = '';
let sub: 'crm' | 'blank' | 'dup' | 'batches' = 'crm';

const SVGNS = 'http://www.w3.org/2000/svg';
function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

async function importQc(rerender: () => void) {
  const i = h('input', { type: 'file', accept: '.csv,.txt,.tsv,.xlsx' });
  i.addEventListener('change', async () => {
    const f = i.files?.[0];
    const p = state.project;
    if (!f || !p) return;
    try {
      const [t] = await parseFile(f);
      if (!t) throw new Error('No rows found');
      p.qc = buildQc(t, p.qc);
      element = '';
      state.touch();
      const n = (ty: string) => p.qc!.samples.filter((s) => s.type === ty).length;
      toast(`QC file loaded: ${n('crm')} CRMs, ${n('blank')} blanks, ${n('field-dup') + n('coarse-dup') + n('pulp-dup')} duplicates`, 'ok', 6000);
      rerender();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  });
  i.click();
}

function loadDemoQc(rerender: () => void) {
  const p = state.project;
  if (!p) return;
  const [t] = parseText('demo_qaqc.csv', demoQcCsv(p));
  p.qc = buildQc(t);
  for (const c of DEMO_CRMS) for (const e of ['Cu_pct', 'Au_ppm'] as const) {
    const cert = p.qc.certs.find((x) => x.name === c.name && x.element === e);
    if (cert) { cert.value = c[e][0]; cert.sd = c[e][1]; }
  }
  state.touch();
  rerender();
}

export function renderQaqc(rerender: () => void): HTMLElement {
  const p = state.project!;
  const wrap = h('div', { class: 'qaqc' });
  if (!p.qc) {
    const isDemo = p.tables.some((t) => t.id === 'assays') && p.collars.some((c) => c.holeId.startsWith('MZD'));
    wrap.append(h('div', { class: 'explain-box' },
      h('p', null, h('b', null, 'What this checks. '), 'Labs insert control samples among your drill samples. Load the lab results for them and Coreline Studio checks three things:'),
      h('ul', null,
        h('li', null, h('b', null, 'CRMs (standards): '), 'samples with a certified grade. Each result is compared with the certificate: within 2 SD passes, 2–3 SD is a warning, beyond 3 SD fails the batch.'),
        h('li', null, h('b', null, 'Blanks: '), 'barren material. A result above your limit (default 5× detection limit) points to contamination.'),
        h('li', null, h('b', null, 'Duplicates: '), 'the same sample assayed twice (field, coarse or pulp). Pairs should agree within ±30 %, ±20 % and ±10 % respectively for ≥ 90 % of pairs.'),
      ),
      h('p', null, 'File format: one row per sample with SampleID, Batch, a QC type column (e.g. STD / BLANK / FDUP / PULP DUP / Primary), the CRM name for standards, the Original sample ID for duplicates, and element columns. Include the primary (original) samples so duplicates can be paired.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', onclick: () => void importQc(rerender) }, icon('upload', 14), 'Load QC file…'),
        h('button', { class: 'btn', onclick: () => download('qaqc_template.csv', isDemo ? demoQcCsv(p) : 'SampleID,HoleID,Batch,QCType,CRM,Original,Cu_pct,Au_ppm\nRK001-0,RK001,JOB-001,Primary,,,0.45,0.12\nJOB-001-STD,RK001,JOB-001,STD,OREAS 501d,,0.27,0.24\nJOB-001-BLK,RK001,JOB-001,BLANK,,,0.002,0.003\nRK001-0-FD,RK001,JOB-001,FDUP,,RK001-0,0.41,0.11\n') }, icon('download', 14), 'Example file'),
        isDemo ? h('button', { class: 'btn', onclick: () => loadDemoQc(rerender) }, icon('play', 13), 'Load demo QC data') : null,
      ),
    ));
    return wrap;
  }
  const qc = p.qc;
  if (!qc.elements.includes(element)) element = qc.elements[0] ?? '';
  const crms = [...new Set(qc.samples.filter((s) => s.type === 'crm' && s.crm).map((s) => s.crm!))];
  // Summary
  let cp = 0, cn = 0;
  for (const c of crms) { const r = crmCheck(qc, c, element); if (r.checked) { cp += r.pass + r.warn; cn += r.checked; } }
  const bl = blankCheck(qc, element);
  const dupTypes = (['field-dup', 'coarse-dup', 'pulp-dup'] as const).filter((t) => qc.samples.some((s) => s.type === t));
  const dups = dupTypes.map((t) => ({ t, r: dupCheck(qc, element, t) }));
  const fb = failedBatches(qc, element);
  const card = (title: string, value: string, note: string, bad: boolean, go: typeof sub) => h('button', { class: `qc-card ${bad ? 'bad' : 'good'} ${sub === go ? 'active' : ''}`, onclick: () => { sub = go; rerender(); } }, h('div', { class: 'qc-card-title' }, title), h('div', { class: 'qc-card-value' }, value), h('div', { class: 'hint' }, note));
  const certMissing = qc.certs.some((c) => c.element === element && crms.includes(c.name) && !(c.sd > 0));
  wrap.append(
    h('div', { class: 'table-tools wrap' },
      h('span', null, h('b', null, 'QC file: '), qc.source, ` · ${qc.samples.length} rows`),
      h('label', { class: 'inline' }, 'Element', select(qc.elements.map((e) => ({ value: e, label: e })), element, (v) => { element = v; rerender(); })),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: () => void importQc(rerender) }, 'Replace file…'),
      h('button', { class: 'btn small danger', onclick: async () => { if (await ask('Remove the QC data?', 'The lab control samples go from this project.', 'Remove')) { p.qc = undefined; state.touch(); rerender(); } } }, 'Remove'),
    ),
    h('div', { class: 'qc-cards' },
      card('CRMs', cn ? `${((cp / cn) * 100).toFixed(0)}% OK` : 'n/a', certMissing ? 'enter certificate values' : `${cn} results · ${crms.length} CRMs`, cn > 0 && cp / cn < 0.95, 'crm'),
      card('Blanks', bl.points.length ? `${(((bl.points.length - bl.fails) / bl.points.length) * 100).toFixed(0)}% clean` : 'n/a', `${bl.points.length} blanks · limit ${bl.limit}`, bl.fails > 0, 'blank'),
      card('Duplicates', dups.length ? dups.map((d) => `${Number.isFinite(d.r.withinPct) ? d.r.withinPct.toFixed(0) : '–'}%`).join(' / ') : 'n/a', dups.map((d) => DUP_LABEL[d.t].split(' ')[0]).join(' / ') + ' within tolerance', dups.some((d) => d.r.withinPct < 90), 'dup'),
      card('Failed batches', String(fb.length), fb.length ? 'click to see which holes' : 'no batch failed', fb.length > 0, 'batches'),
    ),
  );
  if (sub === 'crm') {
    for (const c of crms) {
      const r = crmCheck(qc, c, element);
      let cert = qc.certs.find((x) => x.name === c && x.element === element);
      if (!cert) { cert = { name: c, element, value: NaN, sd: NaN }; qc.certs.push(cert); }
      const ct = cert;
      wrap.append(h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('b', null, c), h('span', { class: 'hint' }, `${r.points.length} results`),
          h('span', { class: 'spacer' }),
          h('label', { class: 'inline' }, 'Certified', numInput(Number.isFinite(ct.value) ? ct.value : 0, (v) => { ct.value = v; state.touch(); rerender(); }, { style: 'width:80px' })),
          h('label', { class: 'inline' }, '1 SD', numInput(Number.isFinite(ct.sd) ? ct.sd : 0, (v) => { ct.sd = v; state.touch(); rerender(); }, { style: 'width:70px' })),
        ),
        !(ct.sd > 0) ? h('div', { class: 'warn' }, 'Type the certified value and standard deviation from the CRM certificate to check these results.') :
          h('div', { class: 'hint' }, `Mean ${fmt(r.mean, 3)} · bias ${Number.isFinite(r.biasPct) ? r.biasPct.toFixed(1) : '–'}% · ${r.pass} pass · ${r.warn} warning · ${r.fail} fail`),
        fluid((w) => controlChart(w, r.points.map((pt) => ({ y: pt.value, status: pt.status, label: `${pt.sampleId}${pt.batch ? ' · ' + pt.batch : ''}: ${pt.value}` })), ct.sd > 0 ? ct.value : null, ct.sd > 0 ? ct.sd : null)),
      ));
    }
    if (!crms.length) wrap.append(h('div', { class: 'empty' }, 'No CRM (standard) rows found in the QC file.'));
  } else if (sub === 'blank') {
    wrap.append(h('div', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('b', null, `Blanks · ${element}`), h('span', { class: 'spacer' }),
        h('label', { class: 'inline' }, 'Fail above', numInput(bl.limit, (v) => { qc.blankLimit[element] = v; state.touch(); rerender(); }, { style: 'width:80px' }))),
      h('div', { class: 'hint' }, `${bl.fails} of ${bl.points.length} blanks above the limit. Default limit = 5 × the detection limit in your file (the smallest reported value when none is given).`),
      fluid((w) => controlChart(w, bl.points.map((pt) => ({ y: pt.value, status: (pt.fail ? 'fail' : 'pass') as Status, label: `${pt.sampleId}${pt.batch ? ' · ' + pt.batch : ''}: ${pt.value}` })), null, null, bl.limit)),
    ));
  } else if (sub === 'dup') {
    if (!dups.length) wrap.append(h('div', { class: 'empty' }, 'No duplicate rows found (or their original samples are missing from the file).'));
    for (const d of dups) {
      wrap.append(h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('b', null, `${DUP_LABEL[d.t]} · ${element}`)),
        h('div', { class: 'hint' }, `${d.r.pairs.length} pairs · ${Number.isFinite(d.r.withinPct) ? d.r.withinPct.toFixed(0) : '–'}% within ±${(d.r.tolerance * 100).toFixed(0)}% (target ≥ 90%)`),
        scatter(d.r.pairs.map((x) => ({ a: x.a, b: x.b, ok: x.ok, label: `${x.original} vs ${x.sampleId}: ${x.a} / ${x.b}` })), d.r.tolerance),
      ));
    }
  } else {
    wrap.append(fb.length
      ? h('div', { class: 'table-scroll short' }, h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', null, 'Batch'), h('th', null, 'Problems'), h('th', null, 'Holes in this batch'))),
        h('tbody', null, ...fb.map((b) => h('tr', null, h('td', null, b.batch), h('td', null, b.reasons.join('; ')), h('td', null, b.holes.join(', ') || 'None')))),
      ))
      : h('div', { class: 'empty' }, `No batch failed for ${element}.`));
  }
  return wrap;
}

function controlChart(W: number, points: { y: number; status: Status; label: string }[], center: number | null, sd: number | null, limit?: number): SVGSVGElement {
  const H = 220, pl = 64, pb = 18;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart qc' });
  if (!points.length) return svg;
  const ys = points.map((p) => p.y);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (center !== null && sd !== null) { lo = Math.min(lo, center - 3.5 * sd); hi = Math.max(hi, center + 3.5 * sd); }
  if (limit !== undefined) hi = Math.max(hi, limit * 1.3);
  if (hi === lo) hi = lo + 1;
  const X = (i: number) => pl + (points.length === 1 ? 0.5 : i / (points.length - 1)) * (W - pl - 10);
  const Y = (v: number) => H - pb - ((v - lo) / (hi - lo)) * (H - pb - 8);
  const hline = (v: number, cls: string, txt: string) => {
    svg.append(svgEl('line', { x1: pl, x2: W - 10, y1: Y(v), y2: Y(v), class: cls }));
    const t = svgEl('text', { x: pl - 4, y: Y(v) + 3, 'text-anchor': 'end', class: 'tick' });
    t.textContent = txt;
    svg.append(t);
  };
  if (center !== null && sd !== null) {
    hline(center, 'ref', fmt(center, 3));
    hline(center + 2 * sd, 'warnline', '+2SD'); hline(center - 2 * sd, 'warnline', '−2SD');
    hline(center + 3 * sd, 'failline', '+3SD'); hline(center - 3 * sd, 'failline', '−3SD');
  }
  if (limit !== undefined && limit > 0) hline(limit, 'failline', `limit ${limit}`);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  svg.append(svgEl('path', { d: path, class: 'series' }));
  points.forEach((p, i) => {
    const c = svgEl('circle', { cx: X(i), cy: Y(p.y), r: p.status === 'pass' ? 2.6 : 4, class: `pt ${p.status}` });
    const t = svgEl('title', {});
    t.textContent = p.label;
    c.append(t);
    svg.append(c);
  });
  const t = svgEl('text', { x: W - 10, y: H - 4, 'text-anchor': 'end', class: 'tick' });
  t.textContent = 'in lab order →';
  svg.append(t);
  return svg;
}

function scatter(pairs: { a: number; b: number; ok: boolean; label: string }[], tol: number): SVGSVGElement {
  const S = 300, pad = 34;
  const svg = svgEl('svg', { viewBox: `0 0 ${S} ${S}`, class: 'chart qc square' });
  const vals = pairs.flatMap((p) => [p.a, p.b]).filter((v) => v > 0);
  if (!vals.length) return svg;
  const lo = Math.log10(Math.min(...vals)) - 0.1, hi = Math.log10(Math.max(...vals)) + 0.1;
  const P = (v: number) => pad + ((Math.log10(Math.max(v, 1e-9)) - lo) / (hi - lo)) * (S - pad - 8);
  const Yp = (v: number) => S - P(v);
  const line = (k: number, cls: string) => {
    const a = Math.pow(10, lo), b = Math.pow(10, hi);
    svg.append(svgEl('line', { x1: P(a), y1: Yp(a * k), x2: P(b), y2: Yp(b * k), class: cls }));
  };
  line(1, 'ref');
  // ±tol on relative difference ≈ ratio (1+t/2)/(1-t/2)
  const r = (1 + tol / 2) / (1 - tol / 2);
  line(r, 'warnline'); line(1 / r, 'warnline');
  for (const p of pairs) {
    const c = svgEl('circle', { cx: P(p.a), cy: Yp(p.b), r: 3, class: `pt ${p.ok ? 'pass' : 'fail'}` });
    const t = svgEl('title', {});
    t.textContent = p.label;
    c.append(t);
    svg.append(c);
  }
  const ax = svgEl('text', { x: S / 2, y: S - 4, 'text-anchor': 'middle', class: 'tick' }); ax.textContent = 'original (log)'; svg.append(ax);
  const ay = svgEl('text', { x: 10, y: S / 2, 'text-anchor': 'middle', class: 'tick', transform: `rotate(-90 10 ${S / 2})` }); ay.textContent = 'duplicate (log)'; svg.append(ay);
  return svg;
}
