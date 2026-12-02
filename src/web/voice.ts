import { speakable } from '../core/idea';

/** Spoken coach using the browser's own voices. Free; the best voices are the "Natural" ones in Edge and the Google voices in Chrome. */
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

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

let voices: SpeechSynthesisVoice[] = [];
let chosen: SpeechSynthesisVoice | undefined;
let preferredName = '';
let rate = 1;
const listeners = new Set<() => void>();
function refresh() {
  voices = speechSynthesis.getVoices().filter((v) => voiceScore(v) >= 0).sort((a, b) => voiceScore(b) - voiceScore(a));
  chosen = voices.find((v) => v.name === preferredName) ?? voices[0];
  listeners.forEach((f) => f());
}
if (canSpeak()) { refresh(); speechSynthesis.addEventListener?.('voiceschanged', refresh); }

/** English voices, most natural first. */
export const englishVoices = () => voices;
export const currentVoice = () => chosen;
export const onVoices = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** Choose the voice and speed (from the settings). An empty name means "best available". */
export function configureVoice(o: { name?: string; rate?: number }) {
  preferredName = o.name ?? '';
  rate = Math.min(1.6, Math.max(0.7, o.rate ?? 1));
  if (canSpeak()) refresh();
}

/** Sentences, so speech starts at once and long text does not stall (Chrome stops long utterances). */
export function sentences(text: string): string[] {
  return text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).map((s) => s.trim()).filter(Boolean);
}

let generation = 0;
/**
 * Speaks the text (moves read as words), interrupting anything still being said.
 * Resolves when it has been said, or when something newer interrupts it.
 */
export function speak(text: string, o: { queue?: boolean } = {}): Promise<void> {
  if (!canSpeak() || !text.trim()) return Promise.resolve();
  // queue: say it after whatever is being said now, instead of cutting it off.
  const mine = o.queue ? generation : ++generation;
  if (!o.queue) speechSynthesis.cancel();
  // Chrome can pause the speech queue in the background; resume makes sure it runs.
  speechSynthesis.resume();
  const parts = sentences(speakable(text));
  return new Promise((resolve) => {
    let left = parts.length;
    const limit = setTimeout(resolve, 2500 + text.length * 80);
    const finish = () => { clearTimeout(limit); resolve(); };
    for (const part of parts) {
      const u = new SpeechSynthesisUtterance(part);
      if (chosen) { u.voice = chosen; u.lang = chosen.lang; }
      u.rate = rate;
      u.pitch = 1;
      u.onend = u.onerror = () => { if (--left <= 0 || mine !== generation) finish(); };
      speechSynthesis.speak(u);
    }
  });
}
export const stopSpeaking = () => { if (canSpeak()) { generation++; speechSynthesis.cancel(); } };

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
