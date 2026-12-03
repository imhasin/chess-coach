import { UciEngine } from '../core/uciEngine';
import type { Engine, EngineLine, HumanModel } from '../core/types';

/**
 * Two tiers of engines:
 * - strongest: full Stockfish 19 (99 MB, large NNUE network) and the largest
 *   Maia-3 model the device can run (79M on WebGPU, else 23M). Used for play,
 *   puzzles, opening lines and comments.
 * - fast: Stockfish 19 lite and Maia-3 5M, bundled with the site. Used to screen
 *   hundreds of games quickly, and as the fallback everywhere.
 */
export type EngineChoice = 'auto' | 'full' | 'lite';
export type HumanChoice = 'auto' | '79m' | '23m' | '5m';
export interface EngineSettings { engine: EngineChoice; human: HumanChoice }

let settings: EngineSettings = { engine: 'auto', human: 'auto' };
export function configureEngines(s: Partial<EngineSettings>) {
  const next = { ...settings, ...s };
  if (next.engine !== settings.engine) { strong = undefined; strongInfo.engine = undefined; }
  if (next.human !== settings.human) { bigHuman = undefined; strongInfo.human = undefined; }
  settings = next;
}

/** What is loaded right now, for the status line. */
export const strongInfo: { engine?: string; human?: string; progress?: string; fraction?: number } = {};
const listeners = new Set<() => void>();
export const onEngineStatus = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const notify = () => listeners.forEach((cb) => cb());

const isPhone = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || ((navigator as any).deviceMemory ?? 8) < 4;
export const wantsFullEngine = () => settings.engine === 'full' || (settings.engine === 'auto' && !isPhone());

function worker(script: string, kind: string, options: Record<string, string | number> = {}, readyTimeoutMs?: number) {
  const w = new Worker(script);
  const engine = new UciEngine({ send: (c) => w.postMessage(c), onLine: (cb) => { w.onmessage = (e) => String(e.data).split('\n').forEach(cb); } }, { kind, options, readyTimeoutMs });
  return Object.assign(engine, { worker: w });
}
const liteWorker = () => worker('engine/stockfish-19-lite-single.js', 'lite');

// ---------- Full Stockfish ----------

const FULL = 'engine/stockfish-19-single';
const CACHE = 'chess-coach-engines-v1';

/** Downloads the 99 MB engine file once (with progress) and keeps it in browser storage. */
async function fullWasmUrl(onProgress: (fraction: number) => void): Promise<string> {
  const url = new URL(`${FULL}.wasm`, location.href).href;
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE).catch(() => undefined) : undefined;
  let response = await cache?.match(url);
  if (!response) {
    const r = await fetch(url, { priority: 'low' } as RequestInit);
    if (!r.ok || !r.body) throw new Error(`engine download failed (HTTP ${r.status})`);
    const total = Number(r.headers.get('content-length')) || 99_169_054;
    const reader = r.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); loaded += value.length;
      onProgress(Math.min(1, loaded / total));
    }
    response = new Response(new Blob(parts as BlobPart[], { type: 'application/wasm' }), { headers: { 'Content-Type': 'application/wasm' } });
    await cache?.put(url, response.clone()).catch(() => {});
  }
  return URL.createObjectURL(await response.blob());
}

let strong: Promise<UciEngine> | undefined;
let lite: UciEngine | undefined;

/** The strongest engine available, loading it on first use. Falls back to lite. */
export function playEngine(): UciEngine {
  return lazyEngine;
}
async function loadStrong(): Promise<UciEngine> {
  if (!wantsFullEngine()) { strongInfo.engine = 'Stockfish 19 lite'; notify(); return (lite ??= liteWorker()); }
  try {
    strongInfo.progress = 'Downloading full Stockfish (99 MB, once)…'; strongInfo.fraction = 0; notify();
    const wasm = await fullWasmUrl((f) => { strongInfo.progress = `Downloading full Stockfish: ${Math.round(f * 100)}%`; strongInfo.fraction = f; notify(); });
    strongInfo.progress = 'Starting full Stockfish…'; strongInfo.fraction = undefined; notify();
    const e = worker(`${FULL}.js#${encodeURIComponent(wasm)}`, 'full', { Hash: 64 }, 180000);
    await e.analyse('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { depth: 1 });
    strongInfo.engine = 'Stockfish 19 (full NNUE)'; strongInfo.progress = undefined; notify();
    return e;
  } catch (err) {
    console.warn('Full Stockfish unavailable, using lite', err);
    strongInfo.engine = 'Stockfish 19 lite (full engine failed to load)'; strongInfo.progress = undefined; notify();
    return (lite ??= liteWorker());
  }
}
/** Same interface as an engine; the first search waits for the strong engine to load. */
const lazyEngine = {
  analyse: (...args: Parameters<UciEngine['analyse']>) => (strong ??= loadStrong()).then((e) => e.analyse(...args)),
} as unknown as UciEngine;
export const preloadStrongEngine = () => { strong ??= loadStrong(); return strong; };

let pool: UciEngine[] | undefined;
/** Lite workers for screening many games at once, leaving a core free for the page. */
export const analysisPool = () => (pool ??= Array.from({ length: Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1)) }, liteWorker));
export const backgroundEngine = () => analysisPool()[0];
let side: UciEngine | undefined;
/** One extra lite worker, so the opening map builds while games are analysed. */
export const sideEngine = () => (side ??= liteWorker());
let evalWorker: UciEngine | undefined;
/** A dedicated small engine for the evaluation bar, so the bar never waits behind analysis. */
export const evalEngine = () => (evalWorker ??= liteWorker());

// ---------- Maia-3 (runs in its own worker) ----------

interface WorkerModel extends HumanModel { ready: Promise<void>; info: { gpu?: boolean } }

/** A Maia-3 model hosted in a worker. Calls made in the same tick go over as one batch. */
function workerHuman(variant: '5m' | '23m' | '79m', onProgress?: (fraction: number) => void): WorkerModel {
  const w = new Worker(new URL('./maia.worker.ts', import.meta.url), { type: 'module', name: `maia-${variant}` });
  const cache = new Map<string, Map<string, number>>();
  const waiting = new Map<number, { resolve: (m: Map<string, number>[]) => void; reject: (e: Error) => void }>();
  let nextId = 1;
  let pending: { fen: string; elo: number; key: string; resolve: (m: Map<string, number>) => void; reject: (e: unknown) => void }[] = [];
  let scheduled = false;
  const info: { gpu?: boolean } = {};
  let settle!: { ok: () => void; fail: (e: Error) => void };
  const ready = new Promise<void>((ok, fail) => { settle = { ok, fail }; });
  w.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') onProgress?.(m.total ? m.loaded / m.total : 0);
    else if (m.type === 'device') info.gpu = m.gpu;
    else if (m.type === 'loaded') settle.ok();
    else if (m.type === 'failed') settle.fail(new Error(m.message));
    else if (m.type === 'result') {
      const job = waiting.get(m.id); waiting.delete(m.id);
      if (m.error) job?.reject(new Error(m.error)); else job?.resolve(m.moves);
    }
  };
  w.onerror = (e) => settle.fail(new Error(e.message || 'the model worker failed to start'));
  w.postMessage({ type: 'load', variant });
  const flush = () => {
    scheduled = false;
    const batch = pending; pending = [];
    const id = nextId++;
    waiting.set(id, {
      resolve: (moves) => batch.forEach((b, i) => { cache.set(b.key, moves[i]); if (cache.size > 8000) cache.delete(cache.keys().next().value!); b.resolve(moves[i]); }),
      reject: (err) => batch.forEach((b) => b.reject(err)),
    });
    ready.then(() => w.postMessage({ type: 'predict', id, items: batch.map((b) => ({ fen: b.fen, elo: b.elo })) }), (err) => waiting.get(id)?.reject(err));
  };
  return {
    ready, info,
    predict(fen: string, elo: number) {
      const key = `${fen}|${elo}`;
      const hit = cache.get(key);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        pending.push({ fen, elo, key, resolve, reject });
        if (!scheduled) { scheduled = true; queueMicrotask(flush); }
      });
    },
  };
}

let fast: Promise<HumanModel> | undefined;
/** Maia-3 5M, bundled with the site. Fast enough for bulk work. */
export function human(): Promise<HumanModel> {
  return (fast ??= (async () => { const m = workerHuman('5m'); await m.ready; return m; })().catch((e) => { fast = undefined; throw e; }));
}

async function hasGpu() {
  try { return !!(await (navigator as any).gpu?.requestAdapter()); } catch { return false; }
}
export async function chosenHumanVariant(): Promise<'79m' | '23m' | '5m'> {
  if (settings.human !== 'auto') return settings.human;
  if (isPhone()) return '5m';
  return (await hasGpu()) ? '79m' : '23m';
}

let bigHuman: Promise<HumanModel> | undefined;
/** The largest Maia-3 model this device can run, downloaded once from Hugging Face. Falls back to 5M. */
export function bestHuman(): Promise<HumanModel> {
  return (bigHuman ??= (async () => {
    const variant = await chosenHumanVariant();
    if (variant === '5m') { strongInfo.human = 'Maia-3 5M'; notify(); return human(); }
    try {
      const name = `Maia-3 ${variant.toUpperCase()}`;
      const m = workerHuman(variant, (f) => { strongInfo.progress = `Downloading ${name}: ${Math.round(f * 100)}%`; strongInfo.fraction = f; notify(); });
      await m.ready;
      await m.predict('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 1500);
      strongInfo.human = `${name}${m.info.gpu ? ' (GPU)' : ''}`; strongInfo.progress = undefined; notify();
      return m;
    } catch (err) {
      console.warn('Large Maia-3 unavailable, using 5M', err);
      strongInfo.human = 'Maia-3 5M (larger model failed to load)'; strongInfo.progress = undefined; notify();
      return human();
    }
  })());
}

// ---------- Getting ready in the background ----------

/** True when downloading a few hundred MB unasked would be unkind: data saver, mobile data or a slow link. */
function constrainedNetwork() {
  const c = (navigator as any).connection;
  return !!c && (c.saveData || c.type === 'cellular' || /(^|-)2g|3g/.test(c.effectiveType ?? ''));
}

/**
 * Called once the page has painted. Fast engines start straight away (they are
 * needed for any import). The strongest ones follow on computers with a normal
 * connection, unless turned off in Settings. All loading happens in workers.
 */
export function warmUp(o: { strongest: boolean }) {
  const idle = (fn: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 300));
  idle(() => {
    analysisPool();
    human().catch(() => {});
    if (o.strongest && !isPhone() && !constrainedNetwork()) {
      // One after the other, so the two big downloads do not compete.
      preloadStrongEngine().then(() => bestHuman()).catch(() => {});
    }
  });
}

/**
 * Stockfish's best move per position, remembered for the session: used to pick your
 * moves when the lines of an opening are worked out, so reopening it is instant.
 */
const bestCache = new Map<string, Promise<EngineLine[]>>();
export function bestMoveEngine(): Engine {
  return {
    analyse(fen, opts) {
      const key = `${fen}|${opts?.depth ?? ''}|${opts?.multipv ?? 1}|${opts?.searchMoves?.join(',') ?? ''}`;
      let r = bestCache.get(key);
      if (!r) { r = analysisPool()[0].analyse(fen, opts); r.catch(() => bestCache.delete(key)); bestCache.set(key, r); }
      return r;
    },
  };
}
