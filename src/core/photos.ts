// Core photos: which hole and depths a picture shows, read from its file name.
import { holeIn, holeShape } from '../io/curves';
import type { CorePhoto } from './types';

export const isPhoto = (name: string) => /\.(jpe?g|png|webp)$/i.test(name);
/** More than this in one project makes saving slow, and some browsers refuse it. */
export const PHOTO_ROOM = 90e6;
export const photoBytes = (l: CorePhoto[] | undefined) => (l ?? []).reduce((n, p) => n + p.data.byteLength, 0);

const N = '(\\d+(?:[.,]\\d+)?)', num = (s: string) => parseFloat(s.replace(',', '.'));
/** `DH001_12.0-15.0.jpg` is DH001 from 12 to 15 m. What the name does not say stays empty. */
export function placeOf(file: string, holes: string[]): { holeId: string | null; from: number | null; to: number | null } {
  const name = file.replace(/\.[a-z]+$/i, ''), holeId = holeIn(name, holes);
  let rest = name;
  if (holeId) rest = name.replace(holeShape(holeId), ' '); // its number is not a depth
  rest = rest.replace(/(?<![a-z])(box|tray|photo|img|bx|core)[ _-]*(no\.?[ _-]*)?\d+/gi, ' ');
  const m = new RegExp(`${N}\\s*m?\\s*(?:-|–|_|to|\\s)+\\s*${N}`, 'i').exec(rest);
  const from = m ? num(m[1]) : null, to = m ? num(m[2]) : null;
  return from !== null && to !== null && to > from ? { holeId, from, to } : { holeId, from: null, to: null };
}
export const photosOf = (l: CorePhoto[] | undefined, holeId: string) => (l ?? []).filter((p) => p.holeId === holeId).sort((a, b) => a.from - b.from || a.to - b.to);
