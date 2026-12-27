// Reads a block model in the background, so the page keeps working. Without background workers it is read in the page.
import { readBlockFile } from './blockFile';
import type { BlockFile, BlockMap, Combine, ReadBlocks } from './blockModel';
import type { FromReader, ToReader } from './blocks.worker';
import BlocksWorker from './blocks.worker?worker&inline';

export interface Reading { /** Null when stopped, or when the blocks were not to be combined. */ done: Promise<ReadBlocks | null>; stop: () => void }

const plain = (name: string, message: string) => (name === 'RangeError' || /allocation|out of memory/i.test(message) ? 'This computer does not have enough free memory for all of that. Untick some columns, or close other tabs, and try again.'
  : name === 'NotReadableError' || name === 'NotFoundError' ? 'The file could not be read. It may have been moved or changed since you chose it. Choose it again.' : message);

export function readInBackground(file: Blob, f: BlockFile, map: BlockMap, side: string, progress: (part: number) => void, ask: (c: Combine, message: string) => Promise<boolean>): Reading {
  let stopped = false, end: () => void = () => {};
  const here = () => readBlockFile(file, f, map, side, progress, ask, () => stopped).catch((e: unknown) => { throw new Error(e instanceof Error ? plain(e.name, e.message) : String(e)); });
  let w: Worker;
  try { w = new BlocksWorker(); } catch { return { done: here(), stop: () => { stopped = true; } }; }
  const done = new Promise<ReadBlocks | null>((resolve, reject) => {
    end = () => { w.terminate(); resolve(null); };
    let heard = false;
    w.onmessage = async (e: MessageEvent<FromReader>) => {
      const m = e.data;
      heard = true;
      if (m.type === 'progress') progress(m.part);
      else if (m.type === 'ask') w.postMessage(await ask(m.combine, m.message));
      else { w.terminate(); if (m.type === 'done') resolve(m.blocks); else reject(new Error(plain(m.name, m.message))); }
    };
    // It never started: the browser blocks workers. When it fails later on, the page would fail too.
    w.onerror = (e) => { e.preventDefault(); w.terminate(); if (heard) reject(new Error(plain('RangeError', ''))); else resolve(here()); };
    w.postMessage({ file, f, map, side } satisfies ToReader);
  });
  return { done, stop: () => { stopped = true; end(); } };
}
