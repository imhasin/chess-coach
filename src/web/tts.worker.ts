/// <reference lib="webworker" />
/**
 * The natural coach voice: the open Kokoro-82M speech model, run in this worker
 * so the page never stutters while a sentence is being made.
 *
 * Every file is downloaded from one pinned Hugging Face revision and checked
 * against its published SHA-256 before use; a changed file is refused and the
 * app falls back to the browser's own voices.
 */
import { tokenize, toPhonemes } from './tts/phonemes';

const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

const REPO = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/'; // gitleaks:allow (public commit id)
/** The model files: 8-bit for the processor, full or half precision for the graphics card. */
const MODELS = {
  q8: { file: 'onnx/model_quantized.onnx', sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478', bytes: 92361116 }, // gitleaks:allow (public file hash)
  fp16: { file: 'onnx/model_fp16.onnx', sha256: 'ba4527a874b42b21e35f468c10d326fdff3c7fc8cac1f85e9eb6c0dfc35c334a', bytes: 163234740 }, // gitleaks:allow (public file hash)
  fp32: { file: 'onnx/model.onnx', sha256: '8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb', bytes: 325532232 }, // gitleaks:allow (public file hash)
} as const;
type ModelName = keyof typeof MODELS;
type Device = 'webgpu' | 'wasm';
const VOICE_BYTES = 522240;
/** The English voices offered, with the SHA-256 of each style file. */
const VOICES: Record<string, string> = {
  af_heart: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b', // gitleaks:allow (public file hash)
  af_bella: 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b', // gitleaks:allow (public file hash)
  af_nicole: 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a', // gitleaks:allow (public file hash)
  af_kore: '9be5221b6a941c04b561959b8ff0b06e809444dcc4ab7e75a7b23606f691819e', // gitleaks:allow (public file hash)
  af_sarah: '4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a', // gitleaks:allow (public file hash)
  bf_emma: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73', // gitleaks:allow (public file hash)
  bf_isabella: '3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f', // gitleaks:allow (public file hash)
  am_michael: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1', // gitleaks:allow (public file hash)
  am_fenrir: 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43', // gitleaks:allow (public file hash)
  am_puck: 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0', // gitleaks:allow (public file hash)
  bm_george: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc', // gitleaks:allow (public file hash)
  bm_fable: 'f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1', // gitleaks:allow (public file hash)
};
const CACHE = 'chess-coach-voice-v1';

async function sha256(buf: ArrayBuffer) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A pinned file, from our own cache or the network, only if its size and hash match. */
async function verified(file: string, sha: string, bytes: number, progress?: (at: number) => void): Promise<ArrayBuffer> {
  const url = REPO + file; // only fixed names from the tables above reach this
  const ok = async (b: ArrayBuffer | undefined) => !!b && b.byteLength === bytes && (await sha256(b)) === sha;
  const cache = await caches.open(CACHE).catch(() => undefined);
  const cached = await (await cache?.match(url))?.arrayBuffer();
  if (await ok(cached)) return cached!;
  const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok || !r.body) throw new Error(`download failed (HTTP ${r.status})`);
  const reader = r.body.getReader();
  const buf = new Uint8Array(bytes);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes) throw new Error('the download is larger than expected');
    buf.set(value, at); at += value.length;
    progress?.(at);
  }
  if (!(await ok(buf.buffer))) throw new Error('the download failed its integrity check');
  await cache?.put(url, new Response(buf.buffer)).catch(() => {});
  return buf.buffer;
}

type Ort = typeof import('onnxruntime-web');
let ort: Ort;
let session: Promise<void> | undefined;
let sess: import('onnxruntime-web').InferenceSession | undefined;
const styles = new Map<string, Promise<Float32Array>>();
const style = (voice: string) => {
  let s = styles.get(voice);
  if (!s) {
    s = verified(`voices/${voice}.bin`, VOICES[voice], VOICE_BYTES).then((b) => new Float32Array(b));
    s.catch(() => styles.delete(voice));
    styles.set(voice, s);
  }
  return s;
};

async function load(voice: string, name: ModelName, device: Device) {
  ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = (self as any).crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const pin = MODELS[name];
  let last = 0;
  const [model] = await Promise.all([
    verified(pin.file, pin.sha256, pin.bytes, (at) => { if (at - last > 1_000_000 || at === pin.bytes) { last = at; post({ type: 'progress', loaded: at, total: pin.bytes }); } }),
    style(voice),
  ]);
  sess = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: [device], graphOptimizationLevel: 'all' });
  // A first tiny run warms the runtime up, so the first real sentence starts quickly.
  await run([0, 156, 43, 102, 0], voice, 1).catch(() => {});
}

async function run(ids: number[], voice: string, speed: number): Promise<Float32Array> {
  const s = sess;
  if (!s) throw new Error('the voice model is not loaded');
  const voiceStyle = await style(voice);
  // The style vector depends on the sentence length (one row of 256 per token count).
  const row = Math.min(Math.max(ids.length - 2, 0), 509) * 256;
  const out = await s.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    style: new ort.Tensor('float32', voiceStyle.slice(row, row + 256), [1, 256]),
    speed: new ort.Tensor('float32', new Float32Array([speed]), [1]),
  });
  return out.waveform.data as Float32Array;
}

let chosen: Device = 'wasm';
/**
 * A graphics card runs the full model about twice as fast as speech (the half-precision
 * file gives silence there, and the 8-bit one falls back to the processor). Without one,
 * the smaller 8-bit model runs on the processor.
 */
async function start(m: Load) {
  if (m.device) { chosen = m.device; return load(m.voice, m.model ?? (m.device === 'webgpu' ? 'fp32' : 'q8'), m.device); }
  let gpu = false;
  try { const a = await (navigator as any).gpu?.requestAdapter({ powerPreference: 'high-performance' }); gpu = !!a && !a.info?.isFallbackAdapter; } catch { /* no GPU */ }
  if (gpu) {
    try { chosen = 'webgpu'; await load(m.voice, 'fp32', 'webgpu'); return; } catch { sess = undefined; }
  }
  chosen = 'wasm';
  await load(m.voice, 'q8', 'wasm');
}

type Load = { type: 'load'; voice: string; model?: ModelName; device?: Device };
type Say = { type: 'say'; id: number; text: string; voice: string; speed: number };
type Cancel = { type: 'cancel'; before: number };
function valid(m: unknown): m is Load | Say | Cancel {
  if (!m || typeof m !== 'object') return false;
  const x = m as Record<string, unknown>;
  if (x.type === 'load') {
    return typeof x.voice === 'string' && Object.hasOwn(VOICES, x.voice)
      && (x.model === undefined || (typeof x.model === 'string' && Object.hasOwn(MODELS, x.model)))
      && (x.device === undefined || x.device === 'webgpu' || x.device === 'wasm');
  }
  if (x.type === 'cancel') return Number.isInteger(x.before);
  if (x.type === 'say') {
    return Number.isInteger(x.id) && typeof x.text === 'string' && x.text.length > 0 && x.text.length <= 2000
      && typeof x.voice === 'string' && Object.hasOwn(VOICES, x.voice) && typeof x.speed === 'number' && x.speed >= 0.5 && x.speed <= 2;
  }
  return false;
}

let queue: Say[] = [];
let busy = false;
async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const m = queue.shift()!;
    try {
      const t0 = performance.now();
      const ids = tokenize(await toPhonemes(m.text, m.voice[0] === 'b' ? 'b' : 'a'));
      const audio = await run(ids, m.voice, m.speed);
      post({ type: 'audio', id: m.id, samples: audio, ms: Math.round(performance.now() - t0) }, [audio.buffer as ArrayBuffer]);
    } catch (err) {
      post({ type: 'error', id: m.id, message: String((err as Error)?.message ?? err) });
    }
  }
  busy = false;
}

self.onmessage = (e: MessageEvent<unknown>) => {
  if (e.origin && e.origin !== self.location.origin) return;
  if (!valid(e.data)) return;
  const m = e.data;
  if (m.type === 'load') {
    if (!session) {
      session = start(m);
      session.then(() => { post({ type: 'ready', device: chosen }); pump(); }, (err) => { session = undefined; queue = []; post({ type: 'failed', message: String(err?.message ?? err) }); });
    } else style(m.voice).catch(() => {});
    return;
  }
  if (m.type === 'cancel') { queue = queue.filter((q) => q.id >= m.before); return; }
  queue.push(m);
  if (sess) pump();
};
