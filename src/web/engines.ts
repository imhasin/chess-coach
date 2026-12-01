import { Maia3 } from 'maia3-js/web';
import { UciEngine } from '../core/uciEngine';
import type { HumanModel } from '../core/types';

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
export const strongInfo: { engine?: string; human?: string; progress?: string } = {};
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
    const r = await fetch(url);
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
    strongInfo.progress = 'Downloading full Stockfish (99 MB, once)…'; notify();
    const wasm = await fullWasmUrl((f) => { strongInfo.progress = `Downloading full Stockfish: ${Math.round(f * 100)}%`; notify(); });
    strongInfo.progress = 'Starting full Stockfish…'; notify();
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

// ---------- Maia-3 ----------

async function bundledModelBytes(): Promise<Uint8Array> {
  const parts = await Promise.all([1, 2].map(async (n) => {
    const r = await fetch(`models/maia3_5m.part${n}.b64.txt`);
    if (!r.ok) throw new Error(`Could not download the human model (HTTP ${r.status})`);
    const text = atob((await r.text()).trim());
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
    return out;
  }));
  const bytes = new Uint8Array(parts[0].length + parts[1].length);
  bytes.set(parts[0]); bytes.set(parts[1], parts[0].length);
  return bytes;
}

function wrap(maia: Maia3): HumanModel {
  const cache = new Map<string, Map<string, number>>();
  return {
    async predict(fen: string, elo: number) {
      const key = `${fen}|${elo}`;
      let hit = cache.get(key);
      if (!hit) {
        // autoBatch merges concurrent calls into one run of the model.
        hit = (await maia.predict({ fen, selfElo: elo, topK: 0 })).moves;
        cache.set(key, hit);
        if (cache.size > 5000) cache.delete(cache.keys().next().value!);
      }
      return hit;
    },
  };
}

let fast: Promise<HumanModel> | undefined;
/** Maia-3 5M, bundled with the site. Fast enough for bulk work. */
export function human(): Promise<HumanModel> {
  return (fast ??= (async () => {
    const maia = new Maia3({ variant: '5m', modelBytes: await bundledModelBytes(), executionProviders: ['wasm'], autoBatch: { maxBatchSize: 64, maxWaitMs: 4 } });
    await maia.load();
    return wrap(maia);
  })().catch((e) => { fast = undefined; throw e; }));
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
      const gpu = await hasGpu();
      strongInfo.progress = `Downloading Maia-3 ${variant.toUpperCase()} (once)…`; notify();
      const maia = new Maia3({
        variant, executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'], autoBatch: { maxBatchSize: 32, maxWaitMs: 4 },
        onProgress: (loaded: number, total: number) => { strongInfo.progress = `Downloading Maia-3 ${variant.toUpperCase()}: ${total ? Math.round((100 * loaded) / total) : '…'}%`; notify(); },
      });
      await maia.load();
      const model = wrap(maia);
      await model.predict('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 1500);
      strongInfo.human = `Maia-3 ${variant.toUpperCase()}${gpu ? ' (GPU)' : ''}`; strongInfo.progress = undefined; notify();
      return model;
    } catch (err) {
      console.warn('Large Maia-3 unavailable, using 5M', err);
      strongInfo.human = 'Maia-3 5M (larger model failed to load)'; strongInfo.progress = undefined; notify();
      return human();
    }
  })());
}
