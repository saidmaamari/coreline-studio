/// <reference lib="webworker" />
import { runModel, type ModelRequest } from './engine';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<{ id: number; req: ModelRequest }>) => {
  const { id, req } = e.data;
  try {
    const res = runModel(req, (pct, msg) => ctx.postMessage({ id, type: 'progress', pct, msg }));
    const transfer: Transferable[] = [res.values.buffer];
    for (const m of res.meshes) transfer.push(m.positions.buffer, m.indices.buffer);
    ctx.postMessage({ id, type: 'result', res }, transfer);
  } catch (err) {
    ctx.postMessage({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
