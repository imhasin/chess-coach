/// <reference lib="webworker" />
/**
 * Runs Maia-3 off the page's main thread: decoding the bundled model, creating
 * the runtime session and every prediction happen here, so the page never freezes.
 */
import { Maia3 } from 'maia3-js/web';

type Load = { type: 'load'; variant: '5m' | '23m' | '79m'; base: string };
type Predict = { type: 'predict'; id: number; items: { fen: string; elo: number }[] };
const post = (m: unknown) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

let model: Promise<Maia3> | undefined;
let queue: Promise<unknown> = Promise.resolve();

async function bundledBytes(base: string): Promise<Uint8Array> {
  const parts = await Promise.all([1, 2].map(async (n) => {
    const r = await fetch(new URL(`models/maia3_5m.part${n}.b64.txt`, base));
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

async function load(m: Load): Promise<Maia3> {
  if (m.variant === '5m') {
    const maia = new Maia3({ variant: '5m', modelBytes: await bundledBytes(m.base), executionProviders: ['wasm'] });
    await maia.load();
    return maia;
  }
  let gpu = false;
  try { gpu = !!(await (navigator as any).gpu?.requestAdapter()); } catch { /* no GPU */ }
  const maia = new Maia3({
    variant: m.variant, executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'],
    onProgress: (loaded: number, total: number) => post({ type: 'progress', loaded, total }),
  });
  await maia.load();
  post({ type: 'device', gpu });
  return maia;
}

self.onmessage = (e: MessageEvent<Load | Predict>) => {
  const m = e.data;
  if (m.type === 'load') {
    model = load(m);
    model.then(() => post({ type: 'loaded' }), (err) => post({ type: 'failed', message: String(err?.message ?? err) }));
    return;
  }
  // One run at a time: the runtime does not allow overlapping runs on a session.
  queue = queue.then(async () => {
    try {
      if (!model) throw new Error('model not loaded');
      const maia = await model;
      const results = await maia.predictBatch(m.items.map((i) => ({ fen: i.fen, selfElo: i.elo })), { topK: 0, maxBatchSize: 64 });
      post({ type: 'result', id: m.id, moves: results.map((r) => r.moves) });
    } catch (err) {
      post({ type: 'result', id: m.id, error: String((err as Error)?.message ?? err) });
    }
  });
};
