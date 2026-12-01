import { factPacket, templateComment, validateComment, deservesComment, type FactPacket } from '../core/explain';
import type { MoveAssessment } from '../core/types';
import { SYSTEM, REVIEW } from '../core/prompts';

export interface Comment { text: string; source: 'claude' | 'device' | 'built-in'; packet: FactPacket; note?: string }

/** True when the page is running as a Claude artifact. */
export const hosted = typeof window !== 'undefined' && !!(window as any).claude?.use;

let sampler: Promise<any> | undefined;
let denied = false;
const getSampler = () => (sampler ??= (window as any).claude.use('sample').catch(() => null));

export async function claudeStatus(): Promise<{ claude: boolean; moveModel?: string; reviewModel?: string; server?: boolean }> {
  if (hosted) return { claude: !denied && !!(await getSampler()) };
  // A plain web host has no coach server, so this request fails and built-in comments are used.
  try { const r = await fetch('api/status'); return { ...(await r.json()), server: true }; } catch { return { claude: false, server: false }; }
}

const WHY: Record<string, string> = {
  not_granted: 'Claude access was not allowed for this page. Reload to be asked again.',
  sampling_disabled: 'Claude is not available on this account.',
  rate_limited: 'You have hit a Claude usage limit. Try again later.',
  session_expired: 'Please sign in to Claude again.',
};

export async function askClaude(kind: 'move' | 'review', packet: unknown): Promise<string> {
  if (hosted) {
    const sample = await getSampler();
    if (!sample) throw new Error('Claude is not available in this view.');
    const prompt = `${kind === 'review' ? REVIEW : SYSTEM}\n\nReply with the coach's words only.\n\nJSON:\n${JSON.stringify(packet)}`;
    try {
      const r = await sample(prompt, { modelTier: kind === 'review' ? 'default' : 'quick' });
      if (r.truncated) throw { code: 'truncated', message: 'The reply was cut short.' };
      return r.text.trim();
    } catch (e: any) {
      if (e?.code === 'not_granted' || e?.code === 'sampling_disabled') denied = true;
      throw new Error(WHY[e?.code] ?? e?.message ?? 'Claude could not answer.');
    }
  }
  const r = await fetch('api/coach', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, packet }) });
  const body = await r.json();
  if (!r.ok) throw new Error(body.error ?? 'Coach unavailable');
  return body.text;
}

// ---- Free on-device AI (the browser's built-in model, e.g. Gemini Nano in desktop Chrome) ----
const LANG = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
const lm = () => (globalThis as any).LanguageModel as undefined | { availability(o?: unknown): Promise<string>; create(o?: unknown): Promise<any> };
export type DeviceState = 'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'available';
let base: Promise<any> | undefined;

export async function deviceStatus(): Promise<DeviceState> {
  const api = lm();
  if (!api) return 'unsupported';
  try { return (await api.availability(LANG)) as DeviceState; } catch { return 'unavailable'; }
}

/** Creates the shared session. If the model still has to download, call this from a click. */
export function startDevice(onProgress?: (fraction: number) => void): Promise<any> {
  const api = lm();
  if (!api) return Promise.reject(new Error('This browser has no built-in AI.'));
  return (base ??= api.create({
    ...LANG, initialPrompts: [{ role: 'system', content: SYSTEM }],
    monitor(m: EventTarget) { m.addEventListener('downloadprogress', (e: any) => onProgress?.(e.loaded)); },
  }).catch((e: unknown) => { base = undefined; throw e; }));
}

async function askDevice(kind: 'move' | 'review', packet: unknown): Promise<string> {
  const session = await (await startDevice()).clone();
  try {
    const extra = kind === 'review' ? `${REVIEW.slice(SYSTEM.length).trim()}\n\n` : '';
    return String(await session.prompt(`${extra}Reply with the coach's words only.\n\nJSON:\n${JSON.stringify(packet)}`)).trim();
  } finally { session.destroy?.(); }
}

/** Which wording source is usable right now, best first. */
export async function aiSource(): Promise<'claude' | 'device' | null> {
  if ((await claudeStatus()).claude) return 'claude';
  if ((await deviceStatus()) === 'available') return 'device';
  return null;
}

export async function askAI(kind: 'move' | 'review', packet: unknown): Promise<{ text: string; source: 'claude' | 'device' }> {
  const source = await aiSource();
  if (!source) throw new Error('No AI is available here.');
  return { text: source === 'claude' ? await askClaude(kind, packet) : await askDevice(kind, packet), source };
}

/** AI wording if it passes the fact check, otherwise the built-in comment. */
export async function comment(a: MoveAssessment, useClaude: boolean, history?: string, idea?: string): Promise<Comment> {
  const packet = factPacket(a, history);
  const fallback = (note?: string): Comment => ({ text: templateComment(a, history), source: 'built-in', packet, note });
  if (!useClaude || (!deservesComment(a) && !idea)) return fallback();
  try {
    if (!(await aiSource())) return fallback();
    const { text, source } = await askAI('move', idea ? { ...packet, player_idea: idea.slice(0, 300) } : packet);
    const check = validateComment(text, packet, a.fenBefore);
    return text && check.ok ? { text, source, packet } : fallback(`The AI's reply failed the fact check (${check.problems[0] ?? 'empty reply'}).`);
  } catch (e) {
    return fallback(`AI unavailable: ${(e as Error).message}`);
  }
}
