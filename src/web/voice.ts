import { speakable } from '../core/idea';

/**
 * The spoken coach. Two engines:
 * - "natural": the open Kokoro-82M speech model running in a worker (downloaded once: 325 MB for
 *   the graphics card, or 90 MB for the processor);
 * - "browser": the browser's own voices (instant, but often robotic).
 * While the natural voice is still downloading, the browser voice speaks instead.
 */
const hasSynth = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
const hasAudio = () => typeof window !== 'undefined' && typeof AudioContext !== 'undefined' && typeof WebAssembly !== 'undefined' && typeof Worker !== 'undefined';
export const canSpeak = () => hasSynth() || hasAudio();
export const canSpeakNaturally = hasAudio;
// Novelty and very old voices that sound robotic.
const ROBOTIC = /albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|junior|kathy|organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox|fred|espeak|festival/i;

/** How natural a voice is likely to sound (higher is better). */
export function voiceScore(v: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>): number {
  if (!/^en/i.test(v.lang) || ROBOTIC.test(v.name)) return -1;
  let s = 0;
  if (/natural|neural/i.test(v.name)) s += 60; // Edge "Online (Natural)" voices
  if (/premium|enhanced|siri/i.test(v.name)) s += 45; // Apple's downloadable voices
  if (/^google/i.test(v.name)) s += 35; // Chrome's network voices
  if (/online/i.test(v.name)) s += 20;
  if (/en[-_](us|gb)/i.test(v.lang)) s += 5;
  if (v.localService) s += 3; // starts a little faster
  return s;
}

export type VoiceEngine = 'natural' | 'browser';
/** The natural voices offered (Kokoro's best English ones), best first. */
export const NATURAL_VOICES: { id: string; name: string }[] = [
  { id: 'af_heart', name: 'Heart (American, warm)' },
  { id: 'af_bella', name: 'Bella (American, lively)' },
  { id: 'bf_emma', name: 'Emma (British)' },
  { id: 'am_michael', name: 'Michael (American)' },
  { id: 'am_fenrir', name: 'Fenrir (American, deep)' },
  { id: 'bm_george', name: 'George (British)' },
  { id: 'bm_fable', name: 'Fable (British, storyteller)' },
  { id: 'af_nicole', name: 'Nicole (American, soft)' },
  { id: 'af_kore', name: 'Kore (American)' },
  { id: 'af_sarah', name: 'Sarah (American)' },
  { id: 'am_puck', name: 'Puck (American, upbeat)' },
  { id: 'bf_isabella', name: 'Isabella (British)' },
];
/** Phones and data-saver mode get the browser voice unless the natural one is chosen, because of the download. */
export function defaultEngine(): VoiceEngine {
  if (!hasAudio()) return 'browser';
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; userAgentData?: { mobile?: boolean } };
  if (nav.connection?.saveData || nav.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) return 'browser';
  return 'natural';
}

let voices: SpeechSynthesisVoice[] = [];
let chosen: SpeechSynthesisVoice | undefined;
let preferredName = '';
let rate = 1;
let engine: VoiceEngine = 'browser';
let naturalVoice = 'af_heart';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
function refresh() {
  voices = speechSynthesis.getVoices().filter((v) => voiceScore(v) >= 0).sort((a, b) => voiceScore(b) - voiceScore(a));
  chosen = voices.find((v) => v.name === preferredName) ?? voices[0];
  notify();
}
if (hasSynth()) { refresh(); speechSynthesis.addEventListener?.('voiceschanged', refresh); }

/** English browser voices, most natural first. */
export const englishVoices = () => voices;
export const currentVoice = () => chosen;
export const onVoices = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

// ---------- The natural voice ----------
export interface NaturalStatus { state: 'off' | 'loading' | 'ready' | 'failed'; loaded: number; total: number; error?: string; lastMs?: number; device?: 'webgpu' | 'wasm' }
const status: NaturalStatus = { state: 'off', loaded: 0, total: 0 };
export const naturalStatus = (): NaturalStatus => ({ ...status });

let worker: Worker | undefined;
let ctx: AudioContext | undefined;
let nextId = 1;
let playhead = 0;
const playing = new Set<AudioBufferSourceNode>();
/** Parts sent to the worker and still to be played, by id. */
const parts = new Map<number, { gen: number; last: boolean; done: () => void }>();

function audio(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// Browsers only allow sound after the user has interacted with the page.
if (hasAudio()) {
  const unlock = () => { try { audio(); } catch { /* no audio */ } window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
}

function startNatural() {
  if (worker || !hasAudio()) return;
  worker = new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module', name: 'voice' });
  Object.assign(status, { state: 'loading', loaded: 0, total: 0, error: undefined });
  notify();
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data;
    if (m?.type === 'progress') { status.loaded = m.loaded; status.total = m.total; notify(); return; }
    if (m?.type === 'ready') { status.state = 'ready'; status.device = m.device === 'webgpu' ? 'webgpu' : 'wasm'; notify(); return; }
    if (m?.type === 'failed') {
      Object.assign(status, { state: 'failed', error: String(m.message) });
      worker?.terminate(); worker = undefined;
      // Anything waiting is released; the browser voice takes over.
      parts.forEach((p) => p.done()); parts.clear();
      notify();
      return;
    }
    if (m?.type === 'audio' || m?.type === 'error') {
      const p = parts.get(m.id);
      if (!p) return;
      parts.delete(m.id);
      if (p.gen !== generation || m.type === 'error' || !(m.samples instanceof Float32Array)) { if (p.last || p.gen !== generation) p.done(); return; }
      status.lastMs = m.ms;
      play(m.samples, p.last ? p.done : undefined);
    }
  };
  worker.onerror = () => { Object.assign(status, { state: 'failed', error: 'The voice worker stopped.' }); worker?.terminate(); worker = undefined; parts.forEach((p) => p.done()); parts.clear(); notify(); };
  worker.postMessage({ type: 'load', voice: naturalVoice });
}

const RATE = 24000;
/** Plays one sentence right after the previous one, with a short natural pause between them. */
function play(samples: Float32Array, onEnd?: () => void) {
  const ac = audio();
  const buf = ac.createBuffer(1, samples.length, RATE);
  buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.connect(ac.destination);
  const at = Math.max(ac.currentTime + 0.03, playhead);
  src.start(at);
  playhead = at + buf.duration + 0.12;
  playing.add(src);
  src.onended = () => { playing.delete(src); onEnd?.(); };
}
function stopNatural() {
  playing.forEach((s) => { try { s.stop(); } catch { /* already stopped */ } });
  playing.clear();
  playhead = 0;
  worker?.postMessage({ type: 'cancel', before: nextId });
  parts.forEach((p) => p.done()); parts.clear();
}

/** Applies the settings. The natural voice starts downloading once the coach is on and it is chosen. */
export function configureVoice(o: { name?: string; rate?: number; engine?: VoiceEngine; naturalVoice?: string; enabled?: boolean }) {
  preferredName = o.name ?? '';
  rate = Math.min(1.6, Math.max(0.7, o.rate ?? 1));
  engine = o.engine ?? defaultEngine();
  const nv = NATURAL_VOICES.some((v) => v.id === o.naturalVoice) ? o.naturalVoice! : 'af_heart';
  const changed = nv !== naturalVoice;
  naturalVoice = nv;
  if (engine === 'natural' && o.enabled) {
    if (!worker) startNatural();
    else if (changed) worker.postMessage({ type: 'load', voice: naturalVoice });
  }
  if (hasSynth()) refresh(); else notify();
}
export const activeEngine = (): VoiceEngine => (engine === 'natural' && status.state === 'ready' ? 'natural' : 'browser');
/** Starts the natural voice download now (for the settings page). */
export const prepareNaturalVoice = () => { if (engine === 'natural') startNatural(); };

/** Sentences, so speech starts at once and long text does not stall (Chrome stops long utterances). */
export function sentences(text: string): string[] {
  return text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).map((s) => s.trim()).filter(Boolean);
}
/** Sentences, with very long ones split at a comma or semicolon so each part is made quickly. */
export function speechParts(text: string, max = 220): string[] {
  return sentences(text).flatMap((s) => {
    if (s.length <= max) return [s];
    const out: string[] = [];
    let cur = '';
    for (const piece of s.split(/(?<=[,;:])\s+/)) {
      if (cur && (cur + ' ' + piece).length > max) { out.push(cur); cur = piece; } else cur = cur ? `${cur} ${piece}` : piece;
    }
    if (cur) out.push(cur);
    return out;
  });
}

let generation = 0;
/**
 * Speaks the text (moves read as words), interrupting anything still being said.
 * Resolves when it has been said, or when something newer interrupts it.
 */
export function speak(text: string, o: { queue?: boolean } = {}): Promise<void> {
  if (!canSpeak() || !text.trim()) return Promise.resolve();
  const said = speakable(text);
  if (activeEngine() === 'natural' && worker) {
    const mine = o.queue ? generation : ++generation;
    if (!o.queue) { stopNatural(); if (hasSynth()) speechSynthesis.cancel(); }
    try { audio(); } catch { /* no audio */ }
    const list = speechParts(said);
    return new Promise((resolve) => {
      const limit = setTimeout(resolve, 15000 + said.length * 120);
      const finish = () => { clearTimeout(limit); resolve(); };
      list.forEach((part, i) => {
        const id = nextId++;
        parts.set(id, { gen: mine, last: i === list.length - 1, done: finish });
        worker!.postMessage({ type: 'say', id, text: part, voice: naturalVoice, speed: rate });
      });
    });
  }
  if (!hasSynth()) return Promise.resolve();
  // queue: say it after whatever is being said now, instead of cutting it off.
  const mine = o.queue ? generation : ++generation;
  if (!o.queue) { speechSynthesis.cancel(); stopNatural(); }
  // Chrome can pause the speech queue in the background; resume makes sure it runs.
  speechSynthesis.resume();
  const list = sentences(said);
  return new Promise((resolve) => {
    let left = list.length;
    const limit = setTimeout(resolve, 2500 + text.length * 80);
    const finish = () => { clearTimeout(limit); resolve(); };
    for (const part of list) {
      const u = new SpeechSynthesisUtterance(part);
      if (chosen) { u.voice = chosen; u.lang = chosen.lang; }
      u.rate = rate;
      u.pitch = 1;
      u.onend = u.onerror = () => { if (--left <= 0 || mine !== generation) finish(); };
      speechSynthesis.speak(u);
    }
  });
}
export const stopSpeaking = () => { generation++; if (hasSynth()) speechSynthesis.cancel(); stopNatural(); };

/** Speech-to-text for describing your idea. Chrome and Edge send the audio to their speech service. */
const Recognition = typeof window !== 'undefined' ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) : undefined;
export const canListen = () => !!Recognition;

export function listen(onText: (text: string, final: boolean) => void, onEnd: (error?: string) => void): () => void {
  const r = new Recognition();
  r.lang = 'en-US'; r.interimResults = true; r.maxAlternatives = 1; r.continuous = false;
  r.onresult = (e: any) => {
    const res = e.results[e.results.length - 1];
    onText(Array.from(e.results).map((x: any) => x[0].transcript).join(' '), res.isFinal);
  };
  r.onerror = (e: any) => onEnd(e.error === 'not-allowed' ? 'Microphone access was not allowed.' : e.error === 'no-speech' ? 'I did not hear anything.' : `Speech input stopped (${e.error}).`);
  r.onend = () => onEnd();
  r.start();
  return () => r.abort();
}
