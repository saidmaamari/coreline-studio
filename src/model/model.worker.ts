/// <reference lib="webworker" />
import { checkModel, runModel, type ModelRequest } from './engine';
import type { CheckRequest } from './grade';
import { bestPits, type PitRequest } from '../core/pitLimit';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<{ id: number; req: ModelRequest; check?: undefined; pits?: undefined } | { id: number; check: CheckRequest; pits?: undefined } | { id: number; pits: PitRequest }>) => {
  const { id } = e.data, tell = (pct: number, msg: string) => ctx.postMessage({ id, type: 'progress', pct, msg });
  try {
    if (e.data.pits) { const r = bestPits(e.data.pits, tell); ctx.postMessage({ id, type: 'result', res: r }, [r.pit.buffer, r.top.buffer, r.cells.tonnes.buffer, ...r.cells.metal.map((m) => m.buffer)] as Transferable[]); return; }
    if (e.data.check) { ctx.postMessage({ id, type: 'result', res: checkModel(e.data.check, tell) }); return; }
    const res = runModel(e.data.req, tell);
    const transfer: Transferable[] = [res.values.buffer];
    for (const m of res.meshes) transfer.push(m.positions.buffer, m.indices.buffer);
    ctx.postMessage({ id, type: 'result', res }, transfer);
  } catch (err) {
    ctx.postMessage({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
