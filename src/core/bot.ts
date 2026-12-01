import { Chess } from 'chess.js';
import { applyUci, exchangeGain, positionKey } from './chess';
import { forkTargets } from './detectors';
import { winChance } from './verdict';
import type { Concept, Engine, HumanModel } from './types';

export interface BotOptions {
  level: number;
  /** concepts the player is weak at, strongest weakness first */
  weaknesses?: Concept[];
  /** position key -> opponent move -> how much to favour it (from your games) */
  openingWeights?: Map<string, Map<string, number>>;
  rng?: () => number;
  bias?: number;
}

/** Largest win-chance loss the bot accepts without a second dice roll. */
export const lossCap = (level: number) => Math.max(8, Math.min(40, 40 - (level - 600) * 0.022));

/** Does this bot move set a problem of the given kind for the player? (0 or 1) */
export function posesTheme(fen: string, uci: string, concept: Concept): number {
  const g = new Chess(fen);
  const m = applyUci(g, uci);
  if (!m) return 0;
  const threat = () => {
    // What could the bot do if the player ignored this move?
    const parts = g.fen().split(' ');
    if (g.inCheck()) return null;
    parts[1] = parts[1] === 'w' ? 'b' : 'w'; parts[3] = '-';
    try { return new Chess(parts.join(' ')); } catch { return null; }
  };
  const t = threat();
  if (!t) return 0;
  if (concept === 'hanging_piece' || concept === 'lost_material') {
    return t.board().flat().some((p) => p && p.color !== m.color && p.type !== 'p' && exchangeGain(t, p.square) >= 2) ? 1 : 0;
  }
  if (concept === 'allowed_fork') {
    return t.moves({ verbose: true }).some((x) => {
      t.move(x); const hit = forkTargets(t, x.to).length >= 2 && exchangeGain(t, x.to) === 0; t.undo(); return hit;
    }) ? 1 : 0;
  }
  if (concept === 'allowed_mate') return t.moves().some((s) => s.endsWith('#')) ? 1 : 0;
  return 0;
}

export function sample<T>(items: { item: T; weight: number }[], rng: () => number): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rng() * total;
  for (const i of items) { r -= i.weight; if (r <= 0) return i.item; }
  return items[items.length - 1].item;
}

/** A human-like move that is steered toward the player's openings and weak spots. */
export async function chooseBotMove(engine: Engine, human: HumanModel, fen: string, o: BotOptions): Promise<string> {
  const rng = o.rng ?? Math.random;
  const probs = await human.predict(fen, o.level);
  const candidates = [...probs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).filter(([, p], i) => i === 0 || p >= 0.03);
  if (candidates.length === 1) return candidates[0][0];

  const lines = await engine.analyse(fen, { depth: 10, multipv: candidates.length, searchMoves: candidates.map((c) => c[0]) });
  const wins = new Map(lines.map((l) => [l.move, winChance(l)]));
  const top = Math.max(...wins.values());
  // Humans do blunder: moves over the cap are damped, not removed.
  const keep = candidates.map(([u, p]) => ({ u, p: top - (wins.get(u) ?? top) > lossCap(o.level) ? p * 0.25 : p }));

  const steer = o.openingWeights?.get(positionKey(fen));
  const bias = o.bias ?? 1.5;
  return sample(keep.map(({ u, p }) => {
    let w = p;
    if (steer) w *= 1 + 4 * (steer.get(u) ?? 0);
    (o.weaknesses ?? []).slice(0, 2).forEach((c, i) => { w *= 1 + (bias / (i + 1)) * posesTheme(fen, u, c); });
    return { item: u, weight: w };
  }), rng);
}
