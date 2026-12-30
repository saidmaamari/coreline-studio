// Core photos: read, made smaller, placed by hole and depth. They stay in the project, on this computer.
import { isPhoto, PHOTO_ROOM, photoBytes, photosOf, placeOf } from '../core/photos';
import { fmtDepth } from '../views/logDraw';
import type { CorePhoto } from '../core/types';
import { newId } from '../store/db';
import { state } from '../state';
import { ask, h, modal, pickFiles, toast } from './dom';
import { keepUndo } from './undo';

const LONG = 1600;
async function shrink(f: File): Promise<{ data: Uint8Array; w: number; h: number }> {
  const im = await createImageBitmap(f, { imageOrientation: 'from-image' }), s = Math.min(1, LONG / Math.max(im.width, im.height)), cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(im.width * s)); cv.height = Math.max(1, Math.round(im.height * s));
  const c = cv.getContext('2d')!;
  c.imageSmoothingQuality = 'high'; c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(im, 0, 0, cv.width, cv.height);
  im.close();
  const b = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/jpeg', 0.8));
  if (!b) throw new Error('picture');
  return { data: new Uint8Array(await b.arrayBuffer()), w: cv.width, h: cv.height };
}

export async function pickPhotos(hole: string | null) { const f = await pickFiles('.jpg,.jpeg,.png,.webp', true); if (f.length) await addPhotos(f, hole); }

/** `hole`: used where the file name does not say. */
export async function addPhotos(files: File[], hole: string | null = state.selectedHole): Promise<void> {
  const p = state.project;
  if (!p?.collars.length) { toast('Add the drill holes first. Then the photos find their hole by its name.', 'info', 8000); return; }
  const ids = p.collars.map((c) => c.holeId), rows = files.filter((f) => isPhoto(f.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })).map((file) => { const q = placeOf(file.name, ids); return { file, holeId: q.holeId ?? hole ?? '', from: q.from, to: q.to, el: null as HTMLElement | null }; });
  const list = h('datalist', { id: 'photo-holes' }, ...ids.slice(0, 3000).map((id) => h('option', { value: id }))), known = new Set(ids), left = h('div', { class: 'hint' });
  const good = (r: (typeof rows)[number]) => known.has(r.holeId) && r.from !== null && r.to !== null && r.to > r.from && r.from >= 0;
  const count = () => { const n = rows.filter(good).length; left.textContent = n === rows.length ? 'Every photo has its place.' : `${rows.length - n} of ${rows.length} still need a hole and depths. Those without are left out.`; for (const r of rows) r.el?.classList.toggle('need', !good(r)); };
  const num = (v: number | null, set: (v: number | null) => void, name: string) => { const i = h('input', { type: 'number', step: 'any', min: 0, value: v === null ? '' : String(v), 'aria-label': name }) as HTMLInputElement; i.addEventListener('input', () => { set(i.value === '' ? null : parseFloat(i.value)); count(); }); return i; };
  const body = h('div', { class: 'photo-add' }, h('p', null, 'The hole and depths come from the file names. Check them, or fill in what is missing.'), list, h('div', { class: 'table-scroll' }, h('table', { class: 'grid' },
    h('thead', null, h('tr', null, ...['File', 'Hole', 'From (m)', 'To (m)'].map((x) => h('th', null, x)))),
    h('tbody', null, ...rows.map((r) => {
      const id = h('input', { type: 'text', value: r.holeId, list: 'photo-holes', 'aria-label': `Hole of ${r.file.name}` }) as HTMLInputElement;
      id.addEventListener('input', () => { r.holeId = id.value.trim(); count(); });
      return (r.el = h('tr', null, h('td', { class: 'file', title: r.file.name }, r.file.name), h('td', null, id), h('td', null, num(r.from, (v) => { r.from = v; }, 'From')), h('td', null, num(r.to, (v) => { r.to = v; }, 'To'))));
    })))), left);
  count();
  modal(rows.length === 1 ? 'Add a core photo' : `Add ${rows.length} core photos`, body, [{ label: 'Cancel', onClick: () => {} }, { label: 'Add', primary: true, onClick: async () => {
    const use = rows.filter(good);
    if (!use.length) { toast('Fill in the hole and depths of at least one photo.', 'error'); return false; }
    toast(`Reading ${use.length === 1 ? 'the photo' : `${use.length} photos`}…`, 'info', 1500);
    const made: CorePhoto[] = [], bad: string[] = [];
    let room = PHOTO_ROOM - photoBytes(p.photos), full = 0;
    for (const r of use) {
      if (room <= 0) { full++; continue; }
      try { const s = await shrink(r.file); room -= s.data.byteLength; made.push({ id: newId(), holeId: r.holeId, from: r.from!, to: r.to!, name: r.file.name, ...s }); } catch { bad.push(r.file.name); }
    }
    if (state.project !== p) return true;
    // The same stretch again replaces the old picture.
    const same = (a: CorePhoto, b: CorePhoto) => a.holeId === b.holeId && a.from === b.from && a.to === b.to && a.name === b.name;
    if (made.length) {
      p.photos = [...(p.photos ?? []).filter((q) => !made.some((m) => same(m, q))), ...made];
      changed(`${made.length === 1 ? 'Core photo' : `${made.length} core photos`}`);
      if (!made.some((m) => m.holeId === state.selectedHole)) state.select(made[0].holeId);
      toast(`${made.length === 1 ? 'The photo is' : `${made.length} photos are`} on the hole log.`, 'ok', 5000);
    }
    if (bad.length) toast(`${bad[0]}${bad.length > 1 ? ` and ${bad.length - 1} more` : ''} could not be read as a picture.`, 'error', 8000);
    if (full) toast(`${full} photos were left out. One project has room for about 400 photos.`, 'error', 9000);
    return true;
  } }], true);
}

function changed(label: string) { state.touch(); state.emit('photos'); keepUndo(label); }

export async function removePhotos(list: CorePhoto[], what: string) {
  const p = state.project;
  if (!p?.photos || !(await ask(`Remove ${what}?`, 'Your files are not touched.', 'Remove'))) return false;
  const gone = new Set(list);
  p.photos = p.photos.filter((q) => !gone.has(q));
  if (!p.photos.length) delete p.photos;
  changed('Removed core photos');
  return true;
}

/** One photo, large. The arrows go up and down the hole. */
export function showPhoto(ph: CorePhoto) {
  const all = photosOf(state.project?.photos, ph.holeId);
  let i = Math.max(0, all.indexOf(ph)), url = '';
  const img = h('img', { alt: '' }) as HTMLImageElement, cap = h('b'), at = (n: number) => {
    i = (n + all.length) % all.length;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([all[i].data as BlobPart], { type: 'image/jpeg' }));
    img.src = url; img.alt = `${all[i].holeId}, ${fmtDepth(all[i])}`; cap.textContent = fmtDepth(all[i]);
  };
  const close = modal(ph.holeId, h('div', { class: 'photo-big' }, img, h('div', { class: 'row-actions' }, h('button', { class: 'btn', onclick: () => at(i - 1) }, 'Up the hole'), h('button', { class: 'btn', onclick: () => at(i + 1) }, 'Down the hole'), cap, h('span', { class: 'spacer' }),
    h('button', { class: 'btn danger', onclick: async () => { if (await removePhotos([all[i]], 'this photo')) { close(); } } }, 'Remove'))), [{ label: 'Close', primary: true, onClick: () => URL.revokeObjectURL(url) }], true, () => URL.revokeObjectURL(url));
  at(i);
}
