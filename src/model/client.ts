import { checkModel, runModel, type ModelRequest, type ModelResult } from './engine';
import type { CheckRequest, CheckResult } from './grade';
import { bestPits, type PitRequest, type PitResult } from '../core/pitLimit';
import ModelWorker from './model.worker?worker&inline';

type Msg =
  | { id: number; type: 'progress'; pct: number; msg: string }
  | { id: number; type: 'result'; res: unknown }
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
export const runModelAsync = (req: ModelRequest, onProgress: Report): Job<ModelResult> => send<ModelResult>({ req }, () => runModel(req, onProgress), onProgress);
/** Compares a model with its samples, the same way. */
export const checkModelAsync = (check: CheckRequest, onProgress: Report): Job<CheckResult> => send<CheckResult>({ check }, () => checkModel(check, onProgress), onProgress);
/** Works out the best pits, the same way. */
export const bestPitsAsync = (pits: PitRequest, onProgress: Report): Job<PitResult> => send<PitResult>({ pits }, () => bestPits(pits, onProgress), onProgress);

type Report = (pct: number, msg: string) => void;
export interface Job<T> { promise: Promise<T>; cancel: () => void }
function send<T>(work: { req: ModelRequest } | { check: CheckRequest } | { pits: PitRequest }, here: () => T, onProgress: Report): Job<T> {
  const w = getWorker();
  if (!w) {
    return {
      promise: new Promise((resolve, reject) => {
        setTimeout(() => {
          try { resolve(here()); } catch (e) { reject(e); }
        }, 30);
      }),
      cancel: () => {},
    };
  }
  const id = ++seq;
  let cancelled = false;
  const promise = new Promise<T>((resolve, reject) => {
    const handler = (e: MessageEvent<Msg>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress(m.pct, m.msg);
      else {
        w.removeEventListener('message', handler);
        if (m.type === 'result') resolve(m.res as T);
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
      try { resolve(here()); } catch (e) { reject(e); }
    };
    w.postMessage({ id, ...work });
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
