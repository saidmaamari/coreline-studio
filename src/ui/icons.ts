// Own icon set: 24 px, one stroke weight, in two greys: the shape, and a softer part (class "a") that gives depth.
const P = {
  // Project
  importData: '<path d="M4 15v4h16v-4"/><path class="a" d="M12 4v10M8 10.5l4 4 4-4"/>',
  blocks: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/><path class="af" d="M12 3l8 4.5-8 4.5-8-4.5z"/>',
  design: '<path d="M3 6h18l-2.4 4H5.4z"/><path d="M5.4 10l2 4h9.2l2-4"/><path class="a" d="M7.4 14l1.8 4h5.6l1.8-4"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4"/><path class="a" d="M8 20v-6h8v6"/>',
  folder: '<path d="M3 19V6h6l2 2.5h10V19z"/><path class="a" d="M3 12h18"/>',
  settings: '<path d="M4 7h9M19 7h1M4 12h2M12 12h8M4 17h7M17 17h3"/><circle class="a" cx="16" cy="7" r="2.4"/><circle class="a" cx="9" cy="12" r="2.4"/><circle class="a" cx="14" cy="17" r="2.4"/>',
  // Explore
  section: '<path d="M4 20L20 4" class="a"/><path d="M4 9V4h5M20 15v5h-5" /><circle cx="8.5" cy="8.5" r="1.3"/><circle cx="16" cy="16" r="1.3"/>',
  table: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M3.5 9.5h17M9.5 9.5V19M3.5 14h17"/><path class="af" d="M3.5 5h17v4.5h-17z"/>',
  chart: '<path d="M4 4v16h16"/><path class="a" d="M8 16v-4M12 16V8M16 16v-6"/>',
  intercept: '<path d="M12 3v18"/><path class="af" d="M9.5 9h5v6h-5z"/><path d="M17 9h3M17 15h3M18.5 9v6"/>',
  stereonet: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M3.5 12h17"/><path class="a" d="M6 6c5 2 8 6 8.5 14"/>',
  qaqc: '<path d="M9 3h6M10 3v6l-5 9.5A1.8 1.8 0 0 0 6.6 21h10.8a1.8 1.8 0 0 0 1.6-2.5L14 9V3"/><path class="a" d="M8.5 16l2.4 2.2 4.6-4.4"/>',
  formula: '<path d="M14 4.5c-3-1.4-4 .4-4.4 3L8 19c-.4 1.8-1.6 2-3 1.2M6.5 11h6"/><path class="a" d="M14 13l5 6M19 13l-5 6"/>',
  log: '<path d="M8 3v18M16 3v18M8 5h8M8 19h8"/><path class="af" d="M8 8h8v4H8z"/><path d="M8 12h8M8 15.5h8"/>',
  // Model
  model: '<path d="M4 15c2-6 5-9 8.5-9S19 9 20 14c.6 3-2 5-7 5s-9.8-1-9-4z"/><path class="a" d="M8 14.5c1-3 2.6-4.5 4.4-4.5S15.6 11.5 16 13.7c.3 1.5-1 2.3-3.5 2.3S7.6 16 8 14.5z"/>',
  compare: '<rect x="3" y="5" width="7.5" height="14" rx="1"/><rect class="a" x="13.5" y="5" width="7.5" height="14" rx="1"/><path d="M3 14h7.5"/><path class="a" d="M13.5 10h7.5"/>',
  // Mine
  drill: '<path d="M7 21L12 4l5 17M8.5 16h7M10 11h4"/><path class="a" d="M12 4v17"/>',
  pattern: '<path d="M4 7l13-3 4 13-14 3z" stroke-dasharray="2.5 2.5"/><g class="ad"><circle cx="9" cy="9.5" r="1.4"/><circle cx="14.5" cy="8.3" r="1.4"/><circle cx="10.5" cy="15" r="1.4"/><circle cx="16" cy="13.8" r="1.4"/></g>',
  csv: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path class="a" d="M9 12h6M9 15.5h6"/>',
  area: '<path class="af" d="M5 8l9-4 6 8-5 8-9-2z"/><path d="M5 8l9-4 6 8-5 8-9-2z"/><g class="dot"><circle cx="5" cy="8" r="1.5"/><circle cx="14" cy="4" r="1.5"/><circle cx="20" cy="12" r="1.5"/><circle cx="15" cy="20" r="1.5"/><circle cx="6" cy="18" r="1.5"/></g>',
  digplan: '<path d="M4 20V6h7v7h9v7z"/><path class="a" d="M11 13H4M11 13v7"/><path d="M15 4h5v5M20 4l-6 6"/>',
  // Share
  sheet: '<rect x="3" y="5" width="18" height="14" rx="1"/><path class="af" d="M5.5 7.5h6v6h-6z"/><path d="M13.5 7.5h5M13.5 10.5h5M5.5 16.5h13"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path class="a" d="M4 17l5-5 4 4 3-3 4.5 4"/><circle cx="15.5" cy="9" r="1.5"/>',
  pdf: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path class="a" d="M8.5 17.5c4-1 6-4.5 3.5-7.5-1.5 3 1 6.5 4 6.5"/>',
  camera: '<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle class="a" cx="12" cy="13" r="3.5"/>',
  // View
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect class="af" x="8.5" y="8.5" width="7" height="7"/>',
  iso: '<path d="M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7z"/><path class="a" d="M4.5 7.7L12 12l7.5-4.3M12 12v8.5"/>',
  top: '<path d="M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7z"/><path class="af" d="M12 3.5l7.5 4.2L12 12 4.5 7.7z"/><path d="M4.5 7.7L12 12l7.5-4.3"/>',
  north: '<path d="M12 21V8"/><path class="af" d="M12 3l4 7H8z"/><path d="M12 3l4 7H8z"/>',
  east: '<path d="M3 12h13"/><path class="af" d="M21 12l-7-4v8z"/><path d="M21 12l-7-4v8z"/>',
  along: '<path d="M4 6l12-2v14L4 20z"/><path class="a" d="M22 12h-9M16 9l-3 3 3 3"/>',
  slice: '<path d="M4 8l8-4 8 4-8 4z"/><path class="af" d="M4 12.5l8-4 8 4-8 4z"/><path d="M4 12.5l8 4 8-4M4 16.5l8 4 8-4"/>',
  corridor: '<path d="M8 3v18M16 3v18" class="a"/><path d="M3 12h3M18 12h3M8 8h8M8 16h8"/>',
  label: '<path d="M4 6h9l7 6-7 6H4z"/><path class="a" d="M7.5 12h5"/>',
  basemap: '<circle cx="12" cy="12" r="8.5"/><path class="a" d="M3.5 12h17M12 3.5c5 5 5 12 0 17M12 3.5c-5 5-5 12 0 17"/>',
  stretch: '<path d="M5 20h14M5 14h14"/><path class="a" d="M12 11V3M9 6l3-3 3 3"/>',
  // Views
  map: '<path d="M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path class="a" d="M9 4.5v13M15 6.5v13"/>',
  cube: '<path d="M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7z"/><path class="a" d="M4.5 7.7L12 12l7.5-4.3M12 12v8.5"/>',
  crosscut: '<path d="M3 8c3-2 5 1 9 0s6-2 9 0"/><path class="a" d="M3 13c4-2 6 2 10 1s5-2 8-1"/><path d="M3 4v16h18V4"/>',
  level: '<path d="M4 9l8-4 8 4-8 4z"/><path class="a" d="M4 14l8 4 8-4"/>',
  // Layers and rows
  holes: '<path d="M7 4l-2 16M13 4v16M19 4l1.5 16"/><path class="a" d="M6.5 9l-.6 5M13 8v5M19.5 10l.5 5"/>',
  disc: '<path d="M12 3v18"/><ellipse class="af" cx="12" cy="12" rx="8" ry="3.2" transform="rotate(-28 12 12)"/><ellipse cx="12" cy="12" rx="8" ry="3.2" transform="rotate(-28 12 12)"/>',
  strip: '<path d="M9 3v18"/><path class="a" d="M14 5v4M14 11v3M14 16v3"/>',
  dem: '<path d="M3 19l6-10 4 6 3-4 5 8z"/><path class="a" d="M7 12.5l2-3.5 2.3 3.5"/>',
  photo: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path class="af" d="M4 14l5-4 5 5 3-2 3 2.5V20H4z"/>',
  lines: '<path d="M4 18l4-10 6 4 6-7"/><g class="dot"><circle cx="4" cy="18" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="14" cy="12" r="1.5"/><circle cx="20" cy="5" r="1.5"/></g>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', right: '<path d="M9 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', pen: '<path d="M5 19l1-4L16 5l3 3L9 18z"/>', trash: '<path d="M5 7h14M9 7V4.5h6V7M7 7l1 13h8l1-13"/>', panel: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M9.5 5v14"/>',
} as const;
export type IconName = keyof typeof P;

export function icon(name: IconName, size = 20): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size)); s.setAttribute('height', String(size));
  s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = P[name];
  return s;
}
