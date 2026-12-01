/// <reference lib="webworker" />
/**
 * Runs Maia-3 off the page's main thread: decoding the bundled model, creating
 * the runtime session and every prediction happen here, so the page never freezes.
 */
import { Maia3 } from 'maia3-js/web';

type Load = { type: 'load'; variant: '5m' | '23m' | '79m' };
type Predict = { type: 'predict'; id: number; items: { fen: string; elo: number }[] };
const post = (m: unknown) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

let model: Promise<Maia3> | undefined;
let queue: Promise<unknown> = Promise.resolve();

/**
 * The bundled model sits next to the app: the worker is built into assets/, the
 * model into models/. The address comes from the worker's own location, never
 * from a message. (The second path is where the dev server serves it.)
 */
const MODEL_PATHS = ['../models/', '/models/'];
async function fetchOwn(file: string): Promise<Response> {
  for (const dir of MODEL_PATHS) {
    const r = await fetch(new URL(dir + file, self.location.href));
    if (r.ok) return r;
  }
  throw new Error('Could not download the human model');
}

async function bundledBytes(): Promise<Uint8Array> {
  const parts = await Promise.all([1, 2].map(async (n) => {
    const r = await fetchOwn(`maia3_5m.part${n}.b64.txt`);
    const text = atob((await r.text()).trim());
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
    return out;
  }));
  const bytes = new Uint8Array(parts[0].length + parts[1].length);
  bytes.set(parts[0]); bytes.set(parts[1], parts[0].length);
  return bytes;
}

/**
 * The larger models come from Hugging Face. They are pinned to one revision and
 * checked against their published SHA-256 before use, so a changed or tampered
 * file is refused (and the app falls back to the bundled model).
 */
const PINNED: Record<'23m' | '79m', { sha256: string; bytes: number }> = {
  '23m': { sha256: '6d3431354b6ff7487da940dc60e166dc29bb3d16b5b5a6302f8f62862d27080f', bytes: 92628155 }, // gitleaks:allow (public file hash)
  '79m': { sha256: '49396a696aca6c7be1e691b0ccf4f878adeb3b97c57084c01527c529c3077a35', bytes: 313330925 }, // gitleaks:allow (public file hash)
};
const MODEL_CACHE = 'chess-coach-models-v1';

async function sha256(buf: ArrayBuffer) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Fixed download addresses: nothing from a message ends up in a URL. */
function modelUrl(variant: '23m' | '79m'): string {
  switch (variant) {
    case '23m': return 'https://huggingface.co/cemoss17/maia3-onnx/resolve/2a8295492e802fdea829cc9d30d8ad42fc3c7f72/maia3_23m.onnx'; // gitleaks:allow (public commit id)
    case '79m': return 'https://huggingface.co/cemoss17/maia3-onnx/resolve/2a8295492e802fdea829cc9d30d8ad42fc3c7f72/maia3_79m.onnx'; // gitleaks:allow (public commit id)
  }
}
function legacyUrl(variant: '23m' | '79m'): string {
  switch (variant) {
    case '23m': return 'https://huggingface.co/cemoss17/maia3-onnx/resolve/main/maia3_23m.onnx';
    case '79m': return 'https://huggingface.co/cemoss17/maia3-onnx/resolve/main/maia3_79m.onnx';
  }
}

async function verifiedModel(variant: '23m' | '79m'): Promise<ArrayBuffer> {
  const pin = PINNED[variant];
  const url = modelUrl(variant);
  const ok = async (buf: ArrayBuffer | undefined) => !!buf && buf.byteLength === pin.bytes && (await sha256(buf)) === pin.sha256;
  const cache = await caches.open(MODEL_CACHE).catch(() => undefined);
  const cached = await (await cache?.match(url))?.arrayBuffer();
  // An older app version may have left an unverified copy elsewhere; it is no longer needed.
  if (await ok(cached)) { await caches.delete('maia3-js').catch(() => {}); return cached!; }
  // A copy saved by an earlier version of the app, if it passes the same check.
  const legacy = await (await (await caches.open('maia3-js').catch(() => undefined))?.match(legacyUrl(variant)))?.arrayBuffer();
  if (await ok(legacy)) {
    await cache?.put(url, new Response(legacy!)).catch(() => {});
    // The verified copy now lives in our own cache; drop the old one so it is not stored twice.
    await caches.delete('maia3-js').catch(() => {});
    return legacy!;
  }
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`model download failed (HTTP ${r.status})`);
  const reader = r.body.getReader();
  const buf = new Uint8Array(pin.bytes);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > pin.bytes) throw new Error('the downloaded model is larger than expected');
    buf.set(value, at); at += value.length;
    post({ type: 'progress', loaded: at, total: pin.bytes });
  }
  if (!(await ok(buf.buffer))) throw new Error('the downloaded model failed its integrity check');
  await cache?.put(url, new Response(buf.buffer)).catch(() => {});
  return buf.buffer;
}

async function load(m: Load): Promise<Maia3> {
  if (m.variant === '5m') {
    const maia = new Maia3({ variant: '5m', modelBytes: await bundledBytes(), executionProviders: ['wasm'] });
    await maia.load();
    return maia;
  }
  let gpu = false;
  try { gpu = !!(await (navigator as any).gpu?.requestAdapter()); } catch { /* no GPU */ }
  const maia = new Maia3({ variant: m.variant, modelBytes: await verifiedModel(m.variant), executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'] });
  await maia.load();
  post({ type: 'device', gpu });
  return maia;
}

const VARIANTS = new Set(['5m', '23m', '79m']);
const FEN = /^[pnbrqkPNBRQK1-8/]{15,90} [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) \d{1,3} \d{1,4}$/;
/** Only well-formed messages from the page are acted on; anything else is ignored. */
function valid(m: unknown): m is Load | Predict {
  if (!m || typeof m !== 'object') return false;
  const x = m as Record<string, unknown>;
  if (x.type === 'load') return typeof x.variant === 'string' && VARIANTS.has(x.variant);
  if (x.type === 'predict') {
    return Number.isInteger(x.id) && Array.isArray(x.items) && x.items.length > 0 && x.items.length <= 4096
      && x.items.every((i: any) => i && typeof i.fen === 'string' && FEN.test(i.fen) && Number.isFinite(i.elo) && i.elo >= 0 && i.elo <= 4000);
  }
  return false;
}

self.onmessage = (e: MessageEvent<unknown>) => {
  // A dedicated worker only hears from the page that created it; still check origin (when set) and shape.
  if (e.origin && e.origin !== self.location.origin) return;
  if (!valid(e.data)) return;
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
