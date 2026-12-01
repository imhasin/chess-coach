import { Maia3 } from 'maia3-js/web';
import { UciEngine } from '../core/uciEngine';
import type { HumanModel } from '../core/types';

function workerEngine() {
  const w = new Worker('engine/stockfish-19-lite-single.js');
  return new UciEngine({ send: (c) => w.postMessage(c), onLine: (cb) => { w.onmessage = (e) => String(e.data).split('\n').forEach(cb); } });
}
let play: UciEngine | undefined, background: UciEngine | undefined;
/** Separate workers so analysing old games does not stall the board. */
export const playEngine = () => (play ??= workerEngine());
export const backgroundEngine = () => (background ??= workerEngine());

let pool: UciEngine[] | undefined;
/** Extra workers for analysing many games at once. Leaves cores free for the page. */
export const analysisPool = () => (pool ??= Array.from({ length: Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))) }, workerEngine));

async function modelBytes(): Promise<Uint8Array> {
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

let loading: Promise<HumanModel> | undefined;
export function human(): Promise<HumanModel> {
  return (loading ??= (async () => {
    const maia = new Maia3({ variant: '5m', modelBytes: await modelBytes() });
    await maia.load();
    const cache = new Map<string, Map<string, number>>();
    let queue: Promise<unknown> = Promise.resolve();
    return {
      predict(fen: string, elo: number) {
        // One inference at a time: the runtime does not allow overlapping runs.
        const job = queue.then(async () => {
          const key = `${fen}|${elo}`;
          let hit = cache.get(key);
          if (!hit) {
            hit = (await maia.predict({ fen, selfElo: elo, topK: 0 })).moves;
            cache.set(key, hit);
            if (cache.size > 3000) cache.delete(cache.keys().next().value!);
          }
          return hit;
        });
        queue = job.catch(() => {});
        return job;
      },
    };
  })().catch((e) => { loading = undefined; throw e; }));
}
