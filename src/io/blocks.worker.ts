/// <reference lib="webworker" />
import { readBlockFile } from './blockFile';
import type { BlockFile, BlockMap, Combine, ReadBlocks } from './blockModel';

export interface ToReader { file: Blob; f: BlockFile; map: BlockMap; side: string }
export type FromReader = { type: 'progress'; part: number } | { type: 'ask'; combine: Combine; message: string } | { type: 'done'; blocks: ReadBlocks | null } | { type: 'error'; message: string; /** The file itself could not be read, or memory ran out. */ name: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope, send = (m: FromReader, give: Transferable[] = []) => ctx.postMessage(m, give);
let answer: (yes: boolean) => void = () => {};

ctx.onmessage = async (e: MessageEvent<ToReader | boolean>) => {
  if (typeof e.data === 'boolean') { answer(e.data); return; }
  const { file, f, map, side } = e.data;
  try {
    const blocks = await readBlockFile(file, f, map, side, (part) => send({ type: 'progress', part }), (combine, message) => new Promise((ok) => { answer = ok; send({ type: 'ask', combine, message }); }));
    send({ type: 'done', blocks }, blocks ? [...blocks.attrs.map((a) => a.values.buffer), ...(blocks.density ? [blocks.density.buffer] : [])] : []);
  } catch (err) {
    send({ type: 'error', message: err instanceof Error ? err.message : String(err), name: err instanceof Error ? err.name : '' });
  }
};
