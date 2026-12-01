import { factPacket, templateComment, validateComment, deservesComment, type FactPacket } from '../core/explain';
import type { MoveAssessment } from '../core/types';
import { SYSTEM, REVIEW } from '../core/prompts';

export interface Comment { text: string; source: 'claude' | 'built-in'; packet: FactPacket; note?: string }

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

/** Claude's wording if it passes the checks, otherwise the built-in comment. */
export async function comment(a: MoveAssessment, useClaude: boolean, history?: string, idea?: string): Promise<Comment> {
  const packet = factPacket(a, history);
  const fallback = (note?: string): Comment => ({ text: templateComment(a, history), source: 'built-in', packet, note });
  if (!useClaude || (!deservesComment(a) && !idea)) return fallback();
  try {
    if (!(await claudeStatus()).claude) return fallback();
    const text = await askClaude('move', idea ? { ...packet, player_idea: idea.slice(0, 300) } : packet);
    const check = validateComment(text, packet, a.fenBefore);
    return text && check.ok ? { text, source: 'claude', packet } : fallback(`Claude's reply failed the fact check (${check.problems[0] ?? 'empty reply'}).`);
  } catch (e) {
    return fallback(`Claude unavailable: ${(e as Error).message}`);
  }
}
