// Reads block model files of any size: the top and a few rows first, then all of it piece by piece.
import { BlockReader, cells, openBlockCsv, TooBig, type BlockFile, type BlockMap, type Combine, type ReadBlocks } from './blockModel';

const TOP = 1 << 20, PIECE = 8 << 20, ROW = 16_384;

/** What a block model file holds, without reading all of it. `start` counts bytes. Null when it has no X, Y, Z columns. */
export async function openBlockFile(file: Blob): Promise<BlockFile | null> {
  const top = new Uint8Array(await file.slice(0, TOP).arrayBuffer()), csv = openBlockCsv(new TextDecoder().decode(top));
  if (!csv) return null;
  const { text, ...f } = csv;
  let lines = 0;
  for (let p = text.indexOf('\n'); p >= 0 && p < f.start; p = text.indexOf('\n', p + 1)) lines++;
  f.start = 0;
  for (; lines > 0; lines--) f.start = top.indexOf(10, f.start) + 1; // counted by lines: letters can take several bytes
  f.size = file.size - f.start;
  if (file.size <= TOP) return f;
  // Whole rows at even steps through the file.
  f.spread = (await Promise.all(Array.from({ length: 400 }, async (_, k) => {
    const at = f.start + Math.floor((f.size * k) / 400), t = await file.slice(at, at + ROW).text(), a = k ? t.indexOf('\n') + 1 : 0, e = t.indexOf('\n', a);
    return e > a && (a || !k) ? cells(t.slice(a, e), f.delimiter) : [];
  }))).filter((r) => r.length > 3);
  return f;
}

/** Read all rows. `ask`: called when the model does not fit; true puts its blocks together, false gives up with null. */
export async function readBlockFile(file: Blob, f: BlockFile, m: BlockMap, side: string, progress: (part: number) => void, ask: (c: Combine, message: string) => Promise<boolean>, stopped: () => boolean = () => false): Promise<ReadBlocks | null> {
  const r = new BlockReader(f, m, side), piece = (p: number) => file.slice(p, p + PIECE).arrayBuffer();
  let next = piece(f.start);
  for (let p = f.start; p < file.size; p += PIECE) {
    const now = await next;
    if (stopped()) return null;
    next = piece(p + PIECE); // read ahead while this one is worked through
    next.catch(() => {}); // it is looked at in the next round
    r.push(new Uint8Array(now));
    progress(Math.min(1, (p + PIECE - f.start) / f.size));
  }
  try {
    return r.finish();
  } catch (e) {
    if (!(e instanceof TooBig)) throw e;
    return (await ask(e.combine, e.message)) ? r.finish(true) : null;
  }
}
