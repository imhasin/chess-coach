import { speakable } from '../core/idea';

/** Spoken coach using the browser's built-in voices. Free and on-device in most browsers. */
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

let voice: SpeechSynthesisVoice | undefined;
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  // Prefer a natural-sounding local English voice.
  voice = voices.find((v) => /^en/i.test(v.lang) && v.localService && /natural|premium|enhanced/i.test(v.name))
    ?? voices.find((v) => /^en/i.test(v.lang) && v.localService)
    ?? voices.find((v) => /^en/i.test(v.lang));
}
if (canSpeak()) { pickVoice(); speechSynthesis.addEventListener?.('voiceschanged', pickVoice); }

/** Speaks the text (moves read as words). Resolves when it has been said, or after a time limit. */
export function speak(text: string): Promise<void> {
  if (!canSpeak() || !text.trim()) return Promise.resolve();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(speakable(text));
  if (voice) u.voice = voice;
  u.rate = 1.02;
  return new Promise((resolve) => {
    const done = () => { clearTimeout(limit); resolve(); };
    const limit = setTimeout(done, 1500 + text.length * 90);
    u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
  });
}
export const stopSpeaking = () => { if (canSpeak()) speechSynthesis.cancel(); };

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
