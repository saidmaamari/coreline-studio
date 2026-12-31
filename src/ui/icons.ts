// Own icon set, drawn as small shaded objects in greys: light comes from the top left. 32 px grid.
// Fills f1 (light) to f5 (deep) and the gradients are set per theme in styles.css.
type P2 = [number, number];
const n = (v: number) => +v.toFixed(2);
const poly = (pts: P2[], cls: string) => `<path class="${cls}" d="M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}z"/>`;
const line = (d: string, cls = 's') => `<path class="${cls}" d="${d}"/>`;

/** Box seen from the south-west corner. (cx, cy) is the front bottom corner, w to the right, d to the left, h up. */
function box(cx: number, cy: number, w: number, d: number, h: number, t = 'f1 o', l = 'f3 o', r = 'f4 o'): string {
  const k = 0.866, A: P2 = [cx, cy], B: P2 = [cx + w * k, cy - w / 2], D: P2 = [cx - d * k, cy - d / 2], C: P2 = [B[0] - d * k, B[1] - d / 2], up = ([x, y]: P2): P2 => [x, y - h];
  return poly([A, D, up(D), up(A)], l) + poly([A, B, up(B), up(A)], r) + poly([up(A), up(B), up(C), up(D)], t);
}
/** Stack of cubes; `at` returns null for a missing cube, or 0..2 for how dark it is. */
function cubes(cx: number, cy: number, s: number, m: number, at: (i: number, j: number, k: number) => number | null): string {
  let o = '';
  for (let k = 0; k < m; k++) for (let j = m - 1; j >= 0; j--) for (let i = m - 1; i >= 0; i--) {
    const v = at(i, j, k);
    if (v === null) continue;
    const q = [['f1', 'f3', 'f4'], ['f2', 'f4', 'f5'], ['f4', 'f5', 'f6']][v];
    o += box(cx + (i - j) * s * 0.866, cy - (i + j) * s / 2 - k * s, s, s, s, `${q[0]} o`, `${q[1]} o`, `${q[2]} o`);
  }
  return o;
}
const page = (inside: string, tag = '') => `<path class="ga o" d="M6 2.5h14l6 6v21H6z"/><path class="f3 o" d="M20 2.5v6h6z"/>${inside}${tag ? `<path class="f6" d="M3 19.5h23v8H3z"/><text class="tag" x="14.5" y="26" text-anchor="middle">${tag}</text>` : ''}`;
const rod = (x: number, y: number, len: number, w = 4, turn = 0, bands = '') => `<g transform="rotate(${turn} ${x} ${y})"><path class="gc o" d="M${x - w / 2} ${y}h${w}v${len}h${-w}z"/>${bands}<ellipse class="f1 o" cx="${x}" cy="${y}" rx="${w / 2}" ry="${w / 5}"/></g>`;
const gear = (cx: number, cy: number, r: number, teeth: number) => {
  let d = '';
  for (let i = 0; i < teeth; i++) for (const [a, q] of [[-0.3, 0.78], [-0.19, 1], [0.19, 1], [0.3, 0.78]]) { const t = ((i + a) / teeth) * Math.PI * 2; d += `${d ? 'L' : 'M'}${n(cx + Math.cos(t) * r * q)} ${n(cy + Math.sin(t) * r * q)}`; }
  return `<path class="gb o" fill-rule="evenodd" d="${d}zM${cx - r * 0.34} ${cy}a${r * 0.34} ${r * 0.34} 0 1 0 ${r * 0.68} 0a${r * 0.34} ${r * 0.34} 0 1 0 ${-r * 0.68} 0z"/><circle class="s thin" cx="${cx}" cy="${cy}" r="${r * 0.56}"/>`;
};
const arrow = (x: number, y: number, turn: number, s = 1) => `<path class="f6 h" transform="translate(${x} ${y}) rotate(${turn}) scale(${s})" d="M0 -6l5 5.5h-2.8v6h-4.4v-6h-2.8z"/>`;
const land = (y: number) => `<path class="f3" d="M3 ${y}l7-9 5 5 5-8 9 12v6H3z"/><path class="f5" d="M10 ${y - 9}l5 5 5-8v18l-8-4z" opacity=".55"/><path class="f1" d="M10 ${y - 9}l-2.6 3.4 2.4-.6 2.1 1.4zM20 ${y - 12}l-2.6 4.1 2.8-1 2.4 1.5z"/>`;

const P = {
  // Files
  fileCsv: page('<path class="s thin" d="M9 11.5h14M9 15h14M13.5 9v9M18.5 9v9"/>', 'CSV'),
  fileDxf: page('<path class="s" d="M9 16l3-6.5 5 4 4-3"/><g class="f6"><path d="M8 15h2v2H8zM11 8.5h2v2h-2zM16 12.5h2v2h-2zM20 9.5h2v2h-2z"/></g>', 'DXF'),
  fileObj: page('<path class="f3 o" d="M9 16l5-6.5 8 2 1 5.5-7 1.5z"/><path class="s thin" d="M9 16l8-1 5-3.5M14 9.5l3 5.5-1 3.5"/>', 'OBJ'),
  fileShp: page('<path class="f3 o" d="M9 10l5-2 4 3 4-1v6l-5 1.5-4-2-4 1z"/><path class="s thin" d="M14 8v7.5M18 11v6"/>', 'SHP'),
  fileKml: page('<circle class="f3 o" cx="15" cy="13" r="5"/><path class="s thin" d="M10 13h10M15 8c-3 3-3 7 0 10M15 8c3 3 3 7 0 10"/>', 'KML'),
  samples: `<path class="f3" d="M2 24l9-7 7 4 12-8v15H2z"/><path class="f5" d="M18 21l12-8v15H18z" opacity=".5"/>${[[7, 13], [14, 9], [22, 7], [13, 17], [21, 14], [27, 11]].map(([x, y], i) => `<circle class="${i % 3 === 1 ? 'f6' : 'ga'} o" cx="${x}" cy="${y}" r="2.9"/>`).join('')}`,
  gcholes: [5, 11, 17, 23, 29].map((x) => rod(x - 1, 4, 24, 3)).join(''),
  fileTif: page('<path class="f3" d="M8.5 17.5l4-6 3 3 3-4.5 5 7.5z"/><path class="f5" d="M12.5 11.5l3 3 3-4.5v7.5h-4z" opacity=".6"/>', 'TIF'),
  csv: `${page('<path class="f3" d="M9 9h8v3H9z"/><path class="s thin" d="M9 9h8v13H9zM9 12h8M9 15.3h8M9 18.6h8M13 9v13"/>')}${arrow(24, 23, 90, 1.05)}`,
  importData: `${page('<path class="s thin" d="M10 11h12M10 15h12M10 19h7"/>')}${arrow(24, 23, 180, 1.05)}`,
  pdf: page('<path class="s thin" d="M9 8h7M9 11h7M9 14h14M9 17h14"/>', 'PDF'),
  save: '<path class="gb o" d="M4 4h21l3 3v21H4z"/><path class="f1 o" d="M8 16h16v12H8z"/><path class="s thin" d="M10.5 19.5h11M10.5 22.5h11"/><path class="f2 o" d="M10 4h12v8H10z"/><path class="f6" d="M17.5 5.5h3v5h-3z"/>',
  folder: '<path class="f4 o" d="M3 7h9l2.5 3H27v5H3z"/><path class="f1 o" d="M7 9h17v9H7z"/><path class="ga o" d="M2 14h25.5l3-0L27 27H4z"/>',
  settings: gear(13, 13, 10.5, 9) + gear(23.5, 23.5, 7, 8),
  // Explore
  section: `${box(16, 29, 15, 15, 5, 'f3 o', 'f5 o', 'f6 o')}${box(16, 24, 15, 15, 4, 'f3 o', 'f3 o', 'f4 o')}${box(16, 20, 15, 15, 4, 'ga o', 'f1 o', 'f2 o')}<path class="gl h" d="M9.5 4.5l13 7.5v15.5l-13-7.5z"/><path class="s" d="M9.5 4.5l13 7.5v15.5"/>`,
  crosscut: '<path class="f1 o" d="M2.5 10c5-4 9 2 14-1s8-3 13-1v5c-5-1-9 1-14 2s-8-1-13 1z"/><path class="f3 o" d="M2.5 16c5-2 8 0 13-1s9-3 14-2v7c-5 0-9 3-14 3s-9-2-13 0z"/><path class="f5 o" d="M2.5 23c4-2 8 0 13 0s9-3 14-3v9h-27z"/><path class="gc o" d="M19 3l3 .8-7 23-3-.9z"/>',
  table: '<path class="f1 o" d="M3 5h26v22H3z"/><path class="gb" d="M3 5h26v6H3z"/><path class="f3" d="M3 11h7v16H3z"/><path class="s thin" d="M3 11h26M3 16.3h26M3 21.6h26M10 5v22M19.5 5v22"/><path class="o" d="M3 5h26v22H3z"/>',
  chart: `${box(8, 28, 5, 4, 8)}${box(17, 28, 5, 4, 15, 'f1 o', 'f4 o', 'f5 o')}${box(26, 28, 5, 4, 21, 'f1 o', 'f3 o', 'f4 o')}`,
  intercept: `${rod(11, 4, 25, 7, 0, '<path class="f6" d="M7.5 12h7v8h-7z"/><path class="hl" d="M9 12h1.6v8H9z"/>')}<path class="s x" d="M19 12h7M19 20h7M22.5 12v8"/><path class="xf" d="M22.5 11.8l2 3h-4zM22.5 20.2l2-3h-4z"/>`,
  stereonet: '<circle class="gr o" cx="16" cy="16" r="13"/><path class="s thin" d="M16 3v26M3 16h26M16 3c-8 8-8 18 0 26M16 3c8 8 8 18 0 26M4.6 10c7 4.5 16 4.5 22.8 0M4.6 22c7-4.5 16-4.5 22.8 0"/><g class="f6 h"><circle cx="21" cy="9.5" r="1.9"/><circle cx="23.5" cy="12.5" r="1.9"/><circle cx="19" cy="12.8" r="1.9"/><circle cx="10" cy="22" r="1.9"/></g>',
  forecast: '<path class="f3 o" d="M3 9h26v6H3z"/><path class="ga o" d="M3 15h26v7H3z"/><path class="f4 o" d="M3 22h26v7H3z"/><path class="f1 o" d="M13 2.500h6v24l-3 3-3-3z"/><path class="f6" d="M13 15h6v7h-6z"/><path class="s thin" d="M13 15h6M13 22h6"/>',
  pit: '<path class="f3 o" d="M2 9l6-4h16l6 4v3l-6 0H8l-6 0z"/><path class="ga o" d="M2 9h28l-4 7H6z"/><path class="f4 o" d="M6 16h20l-4 6H10z"/><path class="f5 o" d="M10 22h12l-3 5h-6z"/><path class="s thin" d="M6 16h20M10 22h12"/>',
  schedule: '<path class="ga o" d="M3 5h26v24H3z"/><path class="f4 o" d="M3 5h26v6H3z"/><path class="f6" d="M6 14h9v3H6zM11 18.500h9v3h-9zM17 23h9v3h-9z"/><path class="s x" d="M9 2.500v5M23 2.500v5"/>',
  between: '<path class="f3 o" d="M2.500 22c5 0 6-1 9 3s8 3 18 1v4h-27z"/><path class="ga o" d="M2.500 10c6-3 9 1 14-1s8-2 13 0v13c-6 3-14 4-18 1s-4-1-9-1z"/><path class="s x" d="M16 12.500v8"/><path class="xf" d="M16 23.500l3-4.500h-6z"/>',
  checks: '<path class="f1 o" d="M5 4h20v25H5z"/><path class="f3 o" d="M11 2h8v4.5h-8z"/><path class="s ctl" d="M8.5 12l1.8 1.8 3-3.4M8.5 19l1.8 1.8 3-3.4"/><path class="s thin" d="M16 12.5h6M16 19.5h3"/><path class="f6 o" d="M23.5 16.5l6.5 12H17z"/><path class="s" d="M23.5 21v3.4M23.5 26.4v.2"/>',
  months: '<path class="f1 o" d="M3 5h26v22H3z"/><path class="gb" d="M3 5h26v6H3z"/><path class="ga o" d="M7 15h4.500v9H7z"/><path class="f3 o" d="M13.700 17h4.500v7h-4.500z"/><path class="f4 o" d="M20.500 19h4.500v5h-4.500z"/><path class="s" d="M9 3v4M23 3v4"/><path class="o" d="M3 5h26v22H3z"/>',
  methods: '<path class="f1 o" d="M6 3h20v26H6z"/><path class="gb" d="M6 3h20v5H6z"/><path class="s thin" d="M14 13h9M14 18h9M14 23h9"/><path class="s ctl" d="M8.500 13l1.300 1.300 2.200-2.600M8.500 18l1.300 1.300 2.200-2.600M8.500 23l1.300 1.300 2.200-2.600"/><path class="o" d="M6 3h20v26H6z"/>',
  lessons: '<path class="f1 o" d="M3 7c5-2 9-1.500 13 1 4-2.500 8-3 13-1v19c-5-2-9-1.500-13 1-4-2.500-8-3-13-1z"/><path class="s" d="M16 8v19"/><path class="s thin" d="M6 12c2.500-.7 5-.5 7 .5M6 16.500c2.500-.7 5-.5 7 .5M19 12.500c2-1 4.500-1.200 7-.5M19 17c2-1 4.500-1.200 7-.5"/><path class="ga o" d="M22 5.500h4v7l-2-1.800-2 1.800z"/>',
  agree: '<path class="f1 o" d="M3 5h26v22H3z"/><path class="s thin" d="M7 20l5-6 5 3 8-8"/><path class="s" d="M7 23l5-7 5 3 8-7"/><path class="s ctl" d="M17 24l3 3 7-7"/>',
  qaqc: '<path class="ga o" d="M12.5 3h7v8.5l7 13.2c1 2-.2 4.3-2.4 4.3H7.9c-2.2 0-3.4-2.3-2.4-4.3l7-13.2z"/><path class="f4" d="M9.6 19h12.8l3.2 6c.7 1.5-.1 3.2-1.7 3.2H8.1c-1.6 0-2.4-1.7-1.7-3.2z"/><ellipse class="f2" cx="16" cy="19" rx="6.4" ry="1.3"/><path class="hl" d="M10 21.5l-2 4 1.5 1 2.3-5z"/><path class="f3 o" d="M11 2h10v2.6H11z"/>',
  formula: '<path class="gb o" d="M6 2.5h20v27H6z"/><path class="f1 o" d="M9 5.5h14v6H9z"/><path class="s thin" d="M18 8.5h3.5"/><g class="f1 o"><path d="M9 14.5h3.6v3.2H9zM14.2 14.5h3.6v3.2h-3.6zM19.4 14.5H23v3.2h-3.6zM9 19.3h3.6v3.2H9zM14.2 19.3h3.6v3.2h-3.6zM9 24.1h3.6v3.2H9zM14.2 24.1h3.6v3.2h-3.6z"/></g><path class="f6 o" d="M19.4 19.3H23v8h-3.6z"/>',
  log: rod(16, 4, 25, 11, 0, '<path class="f1" d="M10.5 8h11v4h-11z" opacity=".75"/><path class="f5" d="M10.5 12h11v5h-11z" opacity=".85"/><path class="f6" d="M10.5 20h11v3h-11z" opacity=".85"/><path class="hl" d="M13 5v24h2V5z"/>') + '<path class="s thin x" d="M5 6h3M6.5 10.5H8M5 15h3M6.5 19.5H8M5 24h3M6.5 28H8"/>',
  // Models
  blocks: cubes(16, 30.5, 4.8, 3, (i, j, k) => (k === 2 && i === 0 && j === 0 ? null : k === 2 && i + j === 1 ? (i ? 1 : null) : (i * 2 + j + k * 2) % 4 === 1 ? 1 : (i + j * 2 + k) % 5 === 2 ? 2 : 0)),
  model: '<path class="s thin x" d="M16 2l12 6.9v14L16 30 4 22.9v-14zM4 8.9l12 7 12-7M16 15.9V30" opacity=".6"/><path class="gr o" d="M8 20c-1.5-4 1.5-6.5 4.5-7.5 2.5-.9 3-4 6.5-4.5 4-.5 6.5 3 5 7-1.2 3.2-4 3.5-6 6-2.3 2.8-8.3 3.5-10-1z"/><path class="f5" d="M10.5 22.3c3 .5 5-.6 6.6-2.6 2-2.5 5-2.7 6.3-5.7.4 4.5-3.4 4.7-5.4 7.2-1.8 2.3-5.5 3.1-7.5 1.1z" opacity=".7"/>',
  reserve: `${cubes(13, 30, 4.6, 3, (i, j, k) => (k === 2 && i + j < 2 ? null : (i * 2 + j + k * 2) % 4 === 1 ? 1 : (i + j * 2 + k) % 5 === 2 ? 2 : 0))}${arrow(25, 8, 180, 1.2)}`,
  // Mine
  drill: '<path class="f5 o" d="M4 25.5h17a2.3 2.3 0 0 1 0 4.5H4a2.3 2.3 0 0 1 0-4.5z"/><g class="f2"><circle cx="5" cy="27.75" r="1.2"/><circle cx="10" cy="27.75" r="1.2"/><circle cx="15" cy="27.75" r="1.2"/><circle cx="20" cy="27.75" r="1.2"/></g><path class="gb o" d="M3 19h13v6.5H3z"/><path class="ga o" d="M9 13h7v8H9z"/><path class="f5" d="M10.5 14.5h4v3.5h-4z"/><path class="f2 o" d="M20 2h5v26h-5z"/><path class="s thin" d="M20 7l5-5M20 12l5-5M20 17l5-5M20 22l5-5M20 27l5-5"/><path class="gb o" d="M19 9h7v4h-7z"/><path class="xf" d="M21.7 13h1.6v17h-1.6z"/><path class="s x" d="M16 16l4-4"/>',
  pattern: (() => { const at = (i: number, j: number): P2 => [16 + (i - j) * 3.9, 21.7 - (i + j) * 2.25]; let o = box(16, 27, 16, 16, 4, 'ga o', 'f3 o', 'f4 o'); for (let j = 2; j >= 0; j--) for (let i = 2; i >= 0; i--) { const [x, y] = at(i, j); o += `<path class="f6" d="M${n(x - 0.9)} ${n(y - 5)}h1.8v5h-1.8z"/><ellipse class="f5" cx="${n(x)}" cy="${n(y)}" rx="1.9" ry="1"/><ellipse class="f1 o" cx="${n(x)}" cy="${n(y - 5)}" rx="1.5" ry=".8"/>`; } return o; })(),
  area: '<path class="f5 o" d="M4 15l9-7 14 3 1 8v4l-13 6-11-8z"/><path class="ga o" d="M4 15l9-7 14 3 1 8-13 6z"/><g class="f6 h"><path d="M2.3 13.3h3.4v3.4H2.3zM11.3 6.3h3.4v3.4h-3.4zM25.3 9.3h3.4v3.4h-3.4zM26.3 17.3h3.4v3.4h-3.4zM13.3 23.3h3.4v3.4h-3.4z"/></g>',
  // Share
  sheet: '<path class="f5" d="M4.5 7H30v21.5H4.5z" opacity=".45"/><path class="f1 o" d="M2.5 4.5h26v22h-26z"/><path class="f3 o" d="M5 7h14v12H5z"/><path class="f5" d="M7.5 16.5l3-6.5 5 1.5 1.5 4-5 2.5z"/><path class="s thin" d="M21.5 8h4.5M21.5 11h4.5M21.5 14h4.5M5 22h14M5 24.3h9"/><path class="f4 o" d="M20.5 19h6v5.5h-6z"/>',
  image: `<path class="f1 o" d="M2.5 5h27v22h-27z"/><g clip-path="url(#ic-im)"><path class="ga" d="M5 7.5h22v17H5z"/>${land(24)}</g><path class="o" d="M5 7.5h22v17H5z"/>`,
  camera: '<path class="gb o" d="M2.5 10h6l2.5-4h10l2.5 4h6v16.5h-27z"/><path class="f2" d="M3 10.5h26v3H3z"/><circle class="f1 o" cx="16" cy="18" r="7"/><circle class="gd o" cx="16" cy="18" r="5"/><path class="hl" d="M12.5 17a4 4 0 0 1 4-3.3v1.3a2.7 2.7 0 0 0-2.7 2z"/><path class="f1" d="M25 11.3h2.5v1.5H25z"/>',
  // View
  views: '<path class="f1 o" d="M2.5 6.5h27v20h-27z"/><path class="f3" d="M4.5 8.5h23v9h-23z"/><path class="f5" d="M4.5 24.5v-7l7-5 6 5 4-2.5 6 4v5.5z"/><path class="gd o" d="M19.5 3.5h7v13l-3.5-3-3.5 3z"/>',
  fit: `${box(16, 24, 9, 9, 8)}<path class="s bold" d="M3 9V3h6M29 9V3h-6M3 23v6h6M29 23v6h-6"/>`,
  iso: box(16, 30, 15, 15, 14.5),
  top: box(16, 30, 15, 15, 14.5, 'f6 o', 'f1 o', 'f2 o'),
  box3d: '<path class="s thin" d="M16 3v14.5M4 23.5l12-6 12 6"/><path class="s" d="M16 3l12 6v14.5l-12 6-12-6V9zM4 9l12 6 12-6M16 15v14.5"/>',
  north: box(16, 30, 15, 15, 14.5, 'f1 o', 'f6 o', 'f2 o'),
  east: box(16, 30, 15, 15, 14.5, 'f1 o', 'f2 o', 'f6 o'),
  along: `<path class="ga o" d="M3 9l12-6v20L3 29z"/><path class="f4" d="M3.5 17c4-3 7-2 11-6v5c-4 4-7 3-11 6z"/>${arrow(24, 16, -90, 1.4)}`,
  slice: `<g opacity=".45">${box(16, 31, 14, 14, 5, 'f2 o', 'f2 o', 'f3 o')}</g>${box(16, 23.5, 14, 14, 4, 'f3 o', 'f5 o', 'f6 o')}<g opacity=".45">${box(16, 17, 14, 14, 3, 'f1 o', 'f2 o', 'f3 o')}</g>`,
  corridor: `<g opacity=".5">${box(16, 30, 15, 15, 14, 'f1 o', 'f2 o', 'f3 o')}</g><path class="f6 o" d="M10.5 27l13-7.5v-14l-13 7.5z" opacity=".9"/><path class="f3 o" d="M7 25l3.5 2v-14L7 11zM7 11l13-7.5 3.5 2-13 7.5z"/>`,
  label: '<path class="f5" d="M4.5 9.5h15l10 8-10 8h-15z" opacity=".5"/><path class="ga o" d="M3 7.5h15.5l10 8-10 8H3z"/><circle class="f6" cx="22.5" cy="15.5" r="1.8"/><path class="s" d="M6.5 13h10M6.5 18h7"/>',
  basemap: '<circle class="gr o" cx="16" cy="16" r="13"/><path class="f5" d="M8 7.5c3-2.5 7-2 8.5-.5s-1 3-2.5 4 .5 3-1.5 4.5-3-1-5-1-2.5-4.5.5-7zM18.5 14c2.5-1.5 6.5-.5 7.5 1.5s-1.5 6-4 8-3-1-3-3.5-3-4.5-.5-6zM9.5 21c1.5-.5 3.5 1 3.5 3s-1 2-2 1.5-3-4-1.5-4.5z" opacity=".8"/><path class="s thin" d="M3 16h26M16 3c-7 7-7 19 0 26M16 3c7 7 7 19 0 26" opacity=".6"/>',
  stretch: `<path class="f3 o" d="M2.5 27l6-8 4 3.5 5-9.5 5 14z"/><path class="f5" d="M12.5 22.5l5-9.5v14h-7z" opacity=".6"/><path class="xf" d="M26 3l4 5h-2.7v16H30l-4 5-4-5h2.7V8H22z"/>`,
  // Views
  map: '<path class="f1 o" d="M2.5 7l9-3v21l-9 3z"/><path class="f3 o" d="M11.5 4l9 3.5v21l-9-3.5z"/><path class="f1 o" d="M20.5 7.5l9-3.5v21l-9 3.5z"/><path class="s" d="M4 20c4-1 4-7 8-7s5 6 8 5 4-6 8-7"/><path class="f6 h" d="M16 5.5a3.8 3.8 0 0 1 3.8 3.8c0 2.7-3.8 6.7-3.8 6.7s-3.8-4-3.8-6.7A3.8 3.8 0 0 1 16 5.5z"/><circle class="f1" cx="16" cy="9.3" r="1.4"/>',
  cube: box(16, 30, 15, 15, 14.5, 'f1 o', 'gb o', 'f5 o'),
  benches: '<path class="f3 o" d="M2 5h9v7h6v7h6v8H2z"/><path class="f4" d="M2 12h9v7H2zM2 19h15v8H2z" opacity=".55"/><path class="s thin" d="M2 12h9M2 19h15"/><path class="f6 o" d="M14 5h15v4H14z"/><path class="f5 o" d="M20 12h9v4h-9z"/><path class="f6 o" d="M26 19h3.500v4H26z"/>',
  level: `${box(16, 30.5, 16, 16, 4.5, 'f2 o', 'f3 o', 'f4 o')}${box(16, 23, 16, 16, 3.5, 'f6 o', 'f5 o', 'f6 o')}${box(16, 16.5, 11, 11, 3, 'f1 o', 'f3 o', 'f4 o')}`,
  // Layout
  text: '<path class="f5" d="M4 6h26v23H4z" opacity=".4"/><path class="ga o" d="M2.5 4h26v23h-26z"/><path class="f6" d="M9.5 8.5h12.5v4h-1.7l-.5-1.7h-2.6v10.7l2 .5v1.5h-6.9v-1.5l2-.5V10.8h-2.6l-.5 1.7H9.5z"/>',
  legend: '<path class="f5" d="M5 5h24v25H5z" opacity=".4"/><path class="f1 o" d="M3 3h24v25H3z"/><path class="f6 o" d="M6 6.5h5.5v4H6z"/><path class="f4 o" d="M6 13.5h5.5v4H6z"/><path class="f2 o" d="M6 20.5h5.5v4H6z"/><path class="s" d="M14.5 8.5h9M14.5 15.5h9M14.5 22.5h7"/>',
  ruler: '<path class="gb o" d="M2 11h28v11H2z"/><path class="f1" d="M2.5 11.5h27v3h-27z" opacity=".5"/><path class="s" d="M6 11.5v6M11 11.5v4M16 11.5v6M21 11.5v4M26 11.5v6"/><path class="f1" d="M3 19.5h26v1.5H3z" opacity=".35"/>',
  compass: '<circle class="gb o" cx="16" cy="17" r="12.5"/><circle class="f1 o" cx="16" cy="17" r="9.5"/><path class="f6 o" d="M16 8.5l3 8.5h-6z"/><path class="f3 o" d="M16 25.5l-3-8.5h6z"/><circle class="f1 o" cx="16" cy="17" r="1.5"/><path class="f4 o" d="M13.5 1.5h5v3.5h-5z"/>',
  frame: '<path class="gb o" fill-rule="evenodd" d="M3 5h26v22H3zM7.5 9.5v13h17v-13z"/><path class="s thin" d="M3 5l4.5 4.5M29 5l-4.5 4.5M3 27l4.5-4.5M29 27l-4.5-4.5"/>',
  fileBlank: page(''),
  copy: '<path class="f3 o" d="M4 3h15v20H4z"/><path class="ga o" d="M11 9h11l5 5v15.5H11z"/><path class="f3 o" d="M22 9v5h5z"/>',
  // Everyday tools
  paste: '<path class="gb o" d="M4 5h19v24H4z"/><path class="f5 o" d="M9 2.5h9v5H9z"/><path class="f1 o" d="M12 11h11l5 5v14H12z"/><path class="f3 o" d="M23 11v5h5z"/><path class="s thin" d="M15 20h10M15 23h10M15 26h7"/>',
  cut: '<path class="ga o" d="M8 2.5l10.5 18-2.6 1.5L7 5.5z"/><path class="f3 o" d="M24 2.5l-10.5 18 2.6 1.5L25 5.5z"/><path class="f5" fill-rule="evenodd" d="M10 19a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2.6a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8zM22 19a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2.6a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8z"/>',
  duplicate: `${box(11, 22, 9, 9, 9, 'f2 o', 'f3 o', 'f4 o')}${box(20, 30, 9, 9, 9, 'ga o', 'f4 o', 'f5 o')}`,
  erase: '<path class="ga o" d="M13 5l14 8-7 12.5-14-8z"/><path class="f5 o" d="M6 17.500l14 8-1.800 3H11L4.600 24.500c-1-.6-1.300-1.700-.8-2.700z"/><path class="s x" d="M4 29.500h24"/>',
  redoBig: '<path class="s bold" d="M21 5l6.500 6.500L21 18"/><path class="s bold" d="M27 11.500H14a8 8 0 0 0 0 16h7"/>',
  undoBig: '<path class="s bold" d="M11 5L4.500 11.500 11 18"/><path class="s bold" d="M5 11.500h13a8 8 0 0 1 0 16h-7"/>',
  selectAll: `${box(16, 23, 8, 8, 7)}<path class="s x" stroke-dasharray="3 2.500" d="M3 3h26v26H3z"/>`,
  deselect: '<path class="s" stroke-dasharray="3 2.500" d="M3 3h26v26H3z"/><path class="s bold" d="M11 11l10 10M21 11L11 21"/>',
  move: `<path class="gb o" d="M12 12h8v8h-8z"/>${arrow(16, 6.5, 0)}${arrow(25.5, 16, 90)}${arrow(16, 25.5, 180)}${arrow(6.5, 16, -90)}`,
  measure: '<path class="s x" d="M6 25L26 7"/><g class="ga o"><circle cx="6" cy="25" r="3.600"/><circle cx="26" cy="7" r="3.600"/></g><path class="s thin" d="M10.500 17.500l3 3.300M14.500 14l3 3.300M18.500 10.400l3 3.300"/>',
  properties: '<path class="f1 o" d="M4 3h24v26H4z"/><path class="gb" d="M4 3h24v5.500H4z"/><path class="s thin" d="M8 13h6M18 13h6M8 17.500h6M18 17.500h6M8 22h6M18 22h6"/><path class="o" d="M4 3h24v26H4z"/>',
  query: `${box(12, 29, 11, 11, 9, 'f1 o', 'f3 o', 'f4 o')}<path class="f6 h" d="M20 2.500h9.500v15H20z"/><path class="ga o" d="M19 1.500h11v16H19z"/><path class="s thin" d="M21.500 5h6M21.500 8.200h6M21.500 11.400h6M21.500 14.600h4"/>`,
  // Showing
  hide: '<path class="ga o" d="M2.500 16c4-6.500 8.500-9 13.500-9s9.500 2.500 13.500 9c-4 6.500-8.500 9-13.500 9S6.500 22.500 2.500 16z"/><circle class="f5 o" cx="16" cy="16" r="5.200"/><path class="s bold" d="M6 27L26 5"/>',
  showAll: '<path class="ga o" d="M2.500 16c4-6.500 8.500-9 13.500-9s9.500 2.500 13.500 9c-4 6.500-8.500 9-13.500 9S6.500 22.500 2.500 16z"/><circle class="f5 o" cx="16" cy="16" r="5.200"/><path class="hl" d="M13 15a3.200 3.200 0 0 1 3-2.500v1.400a2 2 0 0 0-1.700 1.400z"/>',
  isolate: `<g opacity=".3">${box(7, 20, 6, 6, 6)}${box(25, 20, 6, 6, 6)}</g>${box(16, 29, 9, 9, 9, 'ga o', 'f4 o', 'f6 o')}`,
  fitSel: `${box(14, 21, 7, 7, 6.500)}<circle class="s x" cx="14" cy="14" r="11"/><path class="s bold" d="M22.500 22.500l6.500 6.500"/>`,
  sides: `${box(14, 28, 11, 11, 10.500, 'f1 o', 'f5 o', 'f3 o')}<path class="s x" d="M21 5a12 12 0 0 1 8 9"/><path class="xf" d="M30.500 11l-.8 6-4.500-3.500z"/>`,
  ghost: `<g opacity=".4">${box(16, 30, 15, 15, 14.500, 'f1 o', 'f2 o', 'f3 o')}</g>${box(16, 23, 6.500, 6.500, 6.500, 'f4 o', 'f5 o', 'f6 o')}`,
  // Solids
  solid: '<path class="f1 o" d="M9 5l12-2 8 9-13 4z"/><path class="f3 o" d="M9 5l7 11-5 13-8-14z"/><path class="f5 o" d="M16 16l13-4-5 14-13 3z"/><path class="s thin" d="M16 16l8 10"/>',
  raise: `<path class="s thin" stroke-dasharray="2 1.500" d="M3 24l11-6 11 4"/>${box(14, 30, 11, 11, 11, 'ga o', 'f4 o', 'f5 o')}${arrow(26, 9, 0, 1.2)}`,
  drawLines: '<path class="f1 o" d="M2.5 9c7-3 12 3 27-1v5c-13 5-19-1-27 1z"/><path class="f3 o" d="M2.5 14c8-2 14 4 27-1v15h-27z"/><path class="s x" d="M4 25l7-5 6 2"/><circle class="f6 h" cx="4.5" cy="25" r="2"/><circle class="f6 h" cx="11" cy="20" r="2"/><path class="ga o" d="M17 23l2-6L28 6l4 3.500-9 11z"/><path class="f6" d="M17 23l2-6 4 3.500z"/>',
  events: '<path class="f1 o" d="M2.500 8c9-3 18-1 27 0v6c-9 0-18 3-27 0z"/><path class="f3 o" d="M2.500 14c9 3 18 0 27 0v7c-9 1-18 3-27 0z"/><path class="f5 o" d="M2.500 21c9 3 18 1 27 0v8h-27z"/><path class="ga o" d="M17 29c-1-6 0-14 5-15s6 9 4 15z"/><path class="s x" d="M6 4l8 26"/>',
  sideBySide: '<path class="ga o" d="M2.500 4h13v12h-13z"/><path class="f3 o" d="M16.500 4h13v12h-13z"/><path class="f1 o" d="M2.500 17h27v11h-27z"/><path class="f5" d="M4 26c6-7 10-1 15-4s7-1 9-1v5.500H4z"/><path class="s thin" d="M5 13l3-5 3 3 2-4"/>',
  link: '<path class="f3" d="M3 24l7-15 12 1 7 14-13 6z" opacity=".75"/><path class="f5" d="M16 30l-2-17 8-3 7 14z" opacity=".6"/><path class="f4 o" d="M3 24l12-5 14 5-13 6z"/><path class="ga o" d="M10 9l7-4 5 5-8 3z"/><path class="s thin" d="M3 24l7-15M16 30l-2-17M29 24l-7-14"/>',
  shell: `<g opacity=".55">${cubes(16, 31, 4.8, 3, () => 0)}</g><path class="f6 o" d="M9 17c0-5 4-7 8-6s8 3 6 8-7 6-10 4-4-3-4-6z"/><path class="hl" d="M12 15c1-2 3-2.500 5-2l-.5 1.500c-1.500-.3-2.800.2-3.400 1.300z"/>`,
  dig: `${box(16, 30, 15, 15, 5, 'f1 o', 'f3 o', 'f4 o')}<path class="ga o" d="M8 17l6-4.500 6 2 5 3.500-6 4.500-8-1.500z"/><path class="f5 o" d="M8 17l6-4.500 3 8.500-6-1z"/><path class="s x" d="M21 13L28 3"/><path class="f6 h" d="M28 2.500l1.500 4-5-1z"/>`,
  surface: '<path class="f3 o" d="M2.500 19l9-10 7 4 11-3-6 13-9 3z"/><path class="f1 o" d="M11.500 9l7 4-4.500 13z"/><path class="f5 o" d="M18.500 13l11-3-6 13z"/><g class="f6 h"><circle cx="2.800" cy="19" r="2"/><circle cx="11.500" cy="9" r="2"/><circle cx="18.500" cy="13" r="2"/><circle cx="29" cy="10" r="2"/><circle cx="23.500" cy="23" r="2"/><circle cx="14" cy="26" r="2"/></g>',
  contours: '<path class="f1 o" d="M2.500 4h27v24h-27z"/><path class="s" d="M6 20c-2-7 4-12 11-12s11 4 9 10-6 7-11 7-8-1-9-5z"/><path class="s x" d="M10 18.500c-1-4 3-6.500 7-6.500s6.500 2.500 5.500 5.500S19 21.500 16 21.500s-5.300-.8-6-3z"/><path class="f6" d="M14.500 17c0-1 1-1.700 2.500-1.700s2 .7 1.700 1.500-1.200 1.200-2.200 1.200-2-.2-2-1z"/>',
  trim: '<path class="ga o" d="M2.500 10c8-4 14 3 27-1v5c-13 4-19-3-27 1z"/><path class="f3 o" stroke-dasharray="2 1.500" d="M2.500 23c8-3 14 2 27-1v5c-13 3-19-2-27 1z" opacity=".55"/><path class="f6 o" d="M14 3l4 2v24l-4-2z"/>',
  join: `<g opacity=".5">${box(20, 21, 9, 9, 10, 'f1 o', 'f2 o', 'f3 o')}</g>${box(12, 30, 9, 9, 10, 'ga o', 'f4 o', 'f5 o')}<path class="f6 h" d="M14 17l5.500-3 4 2.200-5.500 3.200z"/>`,
  pitDesign: '<path class="f1 o" d="M1.500 13c0-6 6-9 14.500-9s14.500 3 14.500 9-6 15-14.500 15S1.500 19 1.500 13z"/><path class="f3 o" d="M5 14c0-4.500 4.500-7 11-7s11 2.500 11 7-4.500 11-11 11S5 19 5 14z"/><path class="f4 o" d="M8.500 15c0-3 3-5 7.500-5s7.500 2 7.500 5-3 7.500-7.500 7.500S8.500 18 8.500 15z"/><path class="f5 o" d="M12 16c0-1.700 1.500-3 4-3s4 1.300 4 3-1.500 4-4 4-4-2.300-4-4z"/><path class="f6" d="M27 8l3 3c1 7-6 13-14 12.500l-1-3c6 .5 13-4 12-12.500z" opacity=".85"/>',
  blast: `${box(16, 30, 15, 15, 7, 'f1 o', 'f3 o', 'f4 o')}<g class="f5 o"><ellipse cx="9" cy="16" rx="2.400" ry="1.300"/><ellipse cx="16" cy="19.500" rx="2.400" ry="1.300"/><ellipse cx="23" cy="16" rx="2.400" ry="1.300"/></g><path class="f6 h" d="M16 1.500l1.800 4.300L22 3.500l-1.600 4.300 4.600.9-4.300 2 2.300 3.800-4.700-1.500L16 17l-2.300-4L9 14.500l2.300-3.800-4.300-2 4.600-.9L10 3.500l4.200 2.300z"/>`,
  // Layers
  holes: rod(6.5, 4, 24, 4.5) + rod(15, 4, 26, 4.5, -8, '<path class="f6" d="M12.75 14h4.5v7h-4.5z"/>') + rod(23, 4, 25, 4.5, -14, '<path class="f5" d="M20.75 9h4.5v5h-4.5z"/>'),
  disc: `${rod(16, 2.5, 27, 6)}<g transform="rotate(-24 16 16)"><ellipse class="f6" cx="16" cy="17.5" rx="13" ry="4.6"/><ellipse class="ga o" cx="16" cy="16" rx="13" ry="4.6"/><path class="gc" d="M13.5 8h5.5v7.5h-5.5z" opacity="0"/></g><path class="gc o" d="M13 3h6v11.8c-1.6.9-4 1.6-6 1.9z"/><ellipse class="f1 o" cx="16" cy="3" rx="3" ry="1.2"/>`,
  values: `${rod(8, 3.5, 25, 8, 0, '<path class="f6" d="M4 10h8v6H4zM4 21h8v4H4z" opacity=".8"/>')}<path class="s" d="M16.5 8h12M16.5 13h8M16.5 19h12M16.5 24h6"/>`,
  strip: `${rod(11, 3.5, 25, 8, 0, '<path class="f6" d="M7 10h8v6H7z" opacity=".8"/>')}${rod(22, 3.5, 25, 4, 0, '<path class="f5" d="M20 7h4v5h-4zM20 18h4v7h-4z"/>')}`,
  dem: '<path class="f5 o" d="M2 20l14 8.5 14-8.5v3L16 31 2 23z"/><path class="ga o" d="M2 20c3-1 4-8 7-9s3 3 5.5 1S18 5 20.5 6 26 18 30 20l-14 8.5z"/><path class="f4" d="M20.5 6C23 7 26 18 30 20l-9 5.5c0-6-3-10-.5-19.5z" opacity=".75"/><path class="s thin" d="M6.5 22.7c3-1.5 4-7 7-7.5s4-6 7-5M11.3 25.6c3-1.5 5-6 7.5-6.5s4-3 6-2.5M7 17l14 8.5M11 12.5l14 10" opacity=".7"/>',
  photo: `<path class="f5" d="M5 6h25v23H5z" opacity=".45"/><g clip-path="url(#ic-ph)"><path class="f3" d="M2.5 3h25v23h-25z"/><path class="f1" d="M2 3h10l-3 9-7 4zM17 26l3-10 8-3v13z"/><path class="f5" d="M12 3h8l-2 8-6 7-4 8H2.5V17l7-4z" opacity=".7"/><path class="s" d="M27 5c-5 1-8 5-10 9s-5 7-7 12"/></g><path class="o" d="M2.5 3h25v23h-25z"/>`,
  lines: '<path class="f4 o" d="M2 13c0-5 6-8 14-8s14 3 14 8c0 7-7 14-14 14S2 20 2 13z"/><path class="f3 o" d="M5.5 14c0-3.5 4.5-6 10.5-6s10.5 2.5 10.5 6c0 5-5 10-10.5 10S5.5 19 5.5 14z"/><path class="f2 o" d="M9 15c0-2.3 3-4 7-4s7 1.7 7 4-3.5 6-7 6-7-3.7-7-6z"/><path class="f1 o" d="M12.5 15.8c0-1 1.5-1.8 3.5-1.8s3.5.8 3.5 1.8-1.7 2.7-3.5 2.7-3.5-1.7-3.5-2.7z"/>',
  // Small controls stay plain strokes
  up: '<path class="s ctl" d="M8 20l8-8 8 8"/>', down: '<path class="s ctl" d="M8 12l8 8 8-8"/>', right: '<path class="s ctl" d="M12 8l8 8-8 8"/>',
  left: '<path class="s ctl" d="M20 8l-8 8 8 8"/>', download: '<path class="s ctl" d="M16 5v15M9.5 14l6.5 6.5 6.5-6.5M6 26.5h20"/>', upload: '<path class="s ctl" d="M16 21V6M9.5 12L16 5.5l6.5 6.5M6 26.5h20"/>', turn: '<path class="s ctl" d="M25.5 16a9.5 9.5 0 1 1-3-6.9M23.5 4v5.5H18"/>', undo: '<path class="s ctl" d="M6.5 16a9.5 9.5 0 1 0 3-6.9M8.5 4v5.5H14"/>', play: '<path class="s ctl" d="M10.5 7l14 9-14 9z"/>', check: '<path class="s ctl" d="M7 17l6 6L25.5 9.5"/>',
  search: '<circle class="s ctl" cx="14" cy="14" r="8.5"/><path class="s ctl" d="M20.5 20.5L27 27"/>',
  plus: '<path class="s ctl" d="M16 7v18M7 16h18"/>', minus: '<path class="s ctl" d="M7 16h18"/>', close: '<path class="s ctl" d="M8 8l16 16M24 8L8 24"/>', pen: '<path class="s ctl" d="M7 25l1.3-5L21 7.3l3.7 3.7L12 23.7z"/>', trash: '<path class="s ctl" d="M7 9.5h18M12 9V6h8v3M9.5 9.5L11 26h10l1.5-16.5"/>', panel: '<path class="f1 o" d="M3 5h26v22H3z"/><path class="f4 o" d="M3 5h8v22H3z"/>',
} as const;
export type IconName = keyof typeof P;

/** Shared gradients, once per page. */
function defs() {
  if (document.getElementById('ico-defs')) return;
  const g = (id: string, stops: [number, string][], attr: string, kind = 'linear') => `<${kind}Gradient id="${id}" ${attr}>${stops.map(([o, v]) => `<stop offset="${o}" style="stop-color:var(--${v})"/>`).join('')}</${kind}Gradient>`;
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.id = 'ico-defs'; s.setAttribute('width', '0'); s.setAttribute('height', '0'); s.setAttribute('aria-hidden', 'true');
  s.style.position = 'absolute';
  s.innerHTML = `<defs><clipPath id="ic-im"><path d="M5 7.5h22v17H5z"/></clipPath><clipPath id="ic-ph"><path d="M2.5 3h25v23h-25z"/></clipPath>${g('ic-a', [[0, 'i1'], [1, 'i3']], 'x1="0" y1="0" x2="0.6" y2="1"')}${g('ic-b', [[0, 'i2'], [1, 'i5']], 'x1="0" y1="0" x2="0.5" y2="1"')}${g('ic-c', [[0, 'i4'], [0.35, 'i1'], [1, 'i5']], 'x1="0" y1="0" x2="1" y2="0"')}${g('ic-d', [[0, 'i4'], [1, 'i6']], 'x1="0" y1="0" x2="1" y2="1"')}${g('ic-r', [[0, 'i1'], [0.55, 'i3'], [1, 'i5']], 'cx="0.35" cy="0.3" r="0.8"', 'radial')}</defs>`;
  document.body.prepend(s);
}

export function icon(name: IconName, size = 20): SVGSVGElement {
  defs();
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 32 32');
  s.setAttribute('width', String(size)); s.setAttribute('height', String(size));
  s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = P[name];
  return s;
}
