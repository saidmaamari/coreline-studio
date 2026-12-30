/// <reference lib="webworker" />
import { checkModel, runModel, type ModelRequest } from './engine';
import type { CheckRequest } from './grade';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<{ id: number; req: ModelRequest; check?: undefined } | { id: number; check: CheckRequest }>) => {
  const { id } = e.data, tell = (pct: number, msg: string) => ctx.postMessage({ id, type: 'progress', pct, msg });
  try {
    if (e.data.check) { ctx.postMessage({ id, type: 'result', res: checkModel(e.data.check, tell) }); return; }
    const res = runModel(e.data.req, tell);
    const transfer: Transferable[] = [res.values.buffer];
    for (const m of res.meshes) transfer.push(m.positions.buffer, m.indices.buffer);
    ctx.postMessage({ id, type: 'result', res }, transfer);
  } catch (err) {
    ctx.postMessage({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
