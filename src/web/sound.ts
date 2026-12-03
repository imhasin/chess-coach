/** Small sounds made on the fly with Web Audio (no recorded sound files). */
let ctx: AudioContext | undefined;
let enabled = true;
export const setSounds = (on: boolean) => { enabled = on; };

function tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur + 0.02);
}

/** move: a soft wooden tap; good: two rising notes; bad: a low double knock. */
export function play(kind: 'move' | 'capture' | 'good' | 'bad' | 'done') {
  if (!enabled || typeof window === 'undefined' || !('AudioContext' in window)) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    if (kind === 'move') { tone(180, 0, 0.07, 'triangle', 0.25); tone(90, 0, 0.05, 'sine', 0.2); }
    if (kind === 'capture') { tone(150, 0, 0.09, 'triangle', 0.3); tone(110, 0.05, 0.08, 'triangle', 0.22); }
    if (kind === 'good') { tone(660, 0, 0.12, 'sine', 0.16); tone(880, 0.09, 0.18, 'sine', 0.14); }
    if (kind === 'bad') { tone(160, 0, 0.12, 'square', 0.07); tone(130, 0.13, 0.14, 'square', 0.07); }
    if (kind === 'done') { tone(523, 0, 0.14, 'sine', 0.14); tone(659, 0.12, 0.14, 'sine', 0.14); tone(784, 0.24, 0.3, 'sine', 0.14); }
  } catch { /* no sound is fine */ }
}
