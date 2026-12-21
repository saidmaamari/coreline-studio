import { runModel, type ModelRequest, type ModelResult } from './engine';
import ModelWorker from './model.worker?worker&inline';

type Msg =
  | { id: number; type: 'progress'; pct: number; msg: string }
  | { id: number; type: 'result'; res: ModelResult }
  | { id: number; type: 'error'; message: string };

let worker: Worker | null = null;
let workerFailed = false;
let seq = 0;

function getWorker(): Worker | null {
  if (workerFailed) return null;
  if (!worker) {
    try {
      worker = new ModelWorker();
    } catch {
      workerFailed = true;
      return null;
    }
  }
  return worker;
}

/** Runs a model in a background worker (or on the main thread if workers are blocked). */
export function runModelAsync(req: ModelRequest, onProgress: (pct: number, msg: string) => void): { promise: Promise<ModelResult>; cancel: () => void } {
  const w = getWorker();
  if (!w) {
    return {
      promise: new Promise((resolve, reject) => {
        setTimeout(() => {
          try { resolve(runModel(req, onProgress)); } catch (e) { reject(e); }
        }, 30);
      }),
      cancel: () => {},
    };
  }
  const id = ++seq;
  let cancelled = false;
  const promise = new Promise<ModelResult>((resolve, reject) => {
    const handler = (e: MessageEvent<Msg>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress(m.pct, m.msg);
      else {
        w.removeEventListener('message', handler);
        if (m.type === 'result') resolve(m.res);
        else reject(new Error(m.message));
      }
    };
    w.addEventListener('message', handler);
    w.onerror = (ev) => {
      ev.preventDefault();
      workerFailed = true;
      worker = null;
      w.removeEventListener('message', handler);
      if (cancelled) return;
      // Retry on main thread
      try { resolve(runModel(req, onProgress)); } catch (e) { reject(e); }
    };
    w.postMessage({ id, req });
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      w.terminate();
      worker = null;
    },
  };
}
