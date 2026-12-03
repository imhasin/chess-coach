import { Chess, type Square } from 'chess.js';
import { applyUci } from './chess';
import { explainMoveMarked } from './why';
import type { Color } from './types';

/**
 * Middlegame plans after an opening line: Stockfish's main lines from the position,
 * described in words. Every title and sentence is checked on the board along the line:
 * nothing is said that the moves do not actually do.
 */
export interface PlanIdea {
  title: string;
  /** the plan's moves from the position, both sides (UCI and SAN) */
  moves: { uci: string; san: string; yours: boolean }[];
  /** one sentence per step, plus what the plan adds up to */
  steps: string[];
  /** arrows (from+to) for your moves, in order */
  arrows: string[];
}

const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1).replace(/\.$/, '');
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

/** The enemy king's square and the squares around it. */
function kingZone(g: Chess, enemy: Color): Square[] {
  const k = g.board().flat().find((p) => p && p.type === 'k' && p.color === enemy);
  if (!k) return [];
  const f = k.square.charCodeAt(0) - 97, r = Number(k.square[1]);
  const out: Square[] = [];
  for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
    const nf = f + df, nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 1 && nr <= 8) out.push(`${String.fromCharCode(97 + nf)}${nr}` as Square);
  }
  return out;
}
/** How many times your pieces (not counting your king) attack the squares around the enemy king. */
export function kingPressure(g: Chess, me: Color): number {
  return kingZone(g, other(me)).reduce((n, sq) => n + g.attackers(sq, me).filter((a) => g.get(a)?.type !== 'k').length, 0);
}

/**
 * A pawn break: your pawn move attacks an enemy pawn, or captures one that stood there
 * from the start of the plan (taking back a pawn the opponent just pushed is not a break).
 * Returns the pawn it hits.
 */
function pawnBreak(start: Chess, before: Chess, after: Chess, uci: string, me: Color): Square | undefined {
  const to = uci.slice(2, 4) as Square;
  const moved = after.get(to);
  if (!moved || moved.type !== 'p' || moved.color !== me) return undefined;
  const there = before.get(to);
  if (there) return there.type === 'p' && start.get(to)?.type === 'p' && start.get(to)?.color !== me ? to : undefined;
  const dir = me === 'w' ? 1 : -1;
  for (const df of [-1, 1]) {
    const f = to.charCodeAt(0) - 97 + df, r = Number(to[1]) + dir;
    if (f < 0 || f > 7 || r < 1 || r > 8) continue;
    const sq = `${String.fromCharCode(97 + f)}${r}` as Square;
    const p = after.get(sq);
    if (p && p.type === 'p' && p.color !== me) return sq;
  }
  return undefined;
}

/**
 * Describes one engine line (from a position where you are to move) as a plan:
 * up to three of your moves with their purpose, and a title that the moves bear out.
 */
export function describePlan(fen: string, pv: string[], me: Color): PlanIdea | undefined {
  const g = new Chess(fen);
  if (g.turn() !== me || !pv.length) return undefined;
  const start = new Chess(fen);
  const startPressure = kingPressure(g, me);
  const moves: PlanIdea['moves'] = [];
  const steps: string[] = [];
  const arrows: string[] = [];
  let breakAt: { san: string; pawn: Square } | undefined;
  let castled: string | undefined;
  let centre: string | undefined;
  let yours = 0;
  let firstThreat: string | undefined;
  let firstSan = '';
  let developed = 0;
  for (const uci of pv) {
    if (yours >= 3 && g.turn() === me) break;
    const fen0 = g.fen();
    const before = new Chess(fen0);
    const mine = g.turn() === me;
    const reasons = mine ? explainMoveMarked(fen0, uci) : [];
    const m = applyUci(g, uci);
    if (!m) break;
    moves.push({ uci, san: m.san, yours: mine });
    if (!mine) continue;
    yours++;
    arrows.push(uci.slice(0, 4));
    const hit = pawnBreak(start, before, g, uci, me);
    if (hit && !breakAt) breakAt = { san: m.san, pawn: hit };
    if ((m.flags.includes('k') || m.flags.includes('q')) && !castled) castled = m.san;
    if (m.piece === 'p' && ['d4', 'e4', 'd5', 'e5'].includes(m.to) && !centre) centre = m.san;
    if (yours === 1) {
      firstSan = m.san;
      const c = reasons.find((r) => /^(Captures|Recaptures) the /.test(r.text))?.text.match(/^(?:Captures|Recaptures) the (\w+) on/);
      const t = c ? null : reasons.find((r) => r.text.startsWith('Threatens to win the '))?.text.match(/^Threatens to win the (\w+) on/);
      if (c) firstThreat = `Take the ${c[1]} with ${m.san}`;
      else if (t) firstThreat = `Hit the ${t[1]} with ${m.san}`;
    }
    if (reasons.some((r) => r.text.startsWith('Develops'))) developed++;
    const purpose = reasons.find((r) => !/^(Gives check|It is checkmate)/.test(r.text))?.text
      ?? (hit ? `Attacks the pawn on ${hit}.` : undefined);
    steps.push(purpose ? `${m.san}: ${lower(purpose)}.` : `${m.san}.`);
    if (g.isGameOver()) break;
  }
  if (!yours) return undefined;
  // Measured at a position where it is your move again (or at the end of the line).
  const endPressure = kingPressure(g, me);
  let title: string;
  if (endPressure - startPressure >= 2) {
    title = 'Attack the king';
    steps.push(`Your pieces go from ${startPressure} to ${endPressure} attacks on the squares around the enemy king.`);
  } else if (breakAt) {
    title = `Pawn break with ${breakAt.san}`;
    steps.push(`${breakAt.san} ${/x/.test(breakAt.san) ? 'captures' : 'attacks'} the pawn on ${breakAt.pawn}.`);
  } else if (firstThreat) title = firstThreat;
  else if (developed >= 2) title = 'Finish your development';
  else if (castled) title = `Castle first (${castled})`;
  else if (centre) title = `Take the centre with ${centre}`;
  else title = `Plan with ${firstSan}`;
  return { title, moves, steps, arrows };
}
