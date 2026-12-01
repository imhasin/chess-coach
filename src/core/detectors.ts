import { Chess, type Square } from 'chess.js';
import { NAME, VALUE, applyUci, exchangeGain, material, other } from './chess';
import type { Color, EngineLine, Finding } from './types';

/*
 * Every sentence produced here must be provably true from the board or the
 * engine line. When unsure, a detector returns nothing.
 */

/** Net material change for `color` along a line, cut at the last quiet point. */
export function materialSwing(fen: string, pv: string[], color: Color, maxPlies = 8): number {
  const g = new Chess(fen);
  const start = material(g, color);
  const history: { delta: number; noisy: boolean }[] = [{ delta: 0, noisy: false }];
  for (const u of pv.slice(0, maxPlies)) {
    const m = applyUci(g, u);
    if (!m) break;
    history.push({ delta: material(g, color) - start, noisy: !!(m.captured || m.promotion || g.inCheck()) });
  }
  // A position is quiet if the move that follows it is not a capture, check or promotion.
  for (let i = history.length - 1; i >= 0; i--) {
    const next = history[i + 1];
    if (next && !next.noisy) return history[i].delta;
    if (!next && !history[i].noisy) return history[i].delta;
  }
  return 0;
}

/** Targets that the piece on `from` forks: king, bigger pieces, or winnable pieces. */
export function forkTargets(game: Chess, from: Square): { square: Square; type: string }[] {
  const attacker = game.get(from);
  if (!attacker) return [];
  const victimColor = other(attacker.color);
  const out: { square: Square; type: string }[] = [];
  for (const row of game.board()) for (const p of row) {
    if (!p || p.color !== victimColor || p.type === 'p') continue;
    if (!game.attackers(p.square, attacker.color).includes(from)) continue;
    const undefended = game.attackers(p.square, victimColor).length === 0;
    if (p.type === 'k' || VALUE[p.type] > VALUE[attacker.type] || undefended) out.push({ square: p.square, type: p.type });
  }
  return out;
}

const describe = (t: { square: string; type: string }) => `${NAME[t.type as keyof typeof NAME]} on ${t.square}`;

/** A fork only counts if the forking piece cannot simply be captured with profit. */
function forkAfter(fen: string, uci: string): string | null {
  const g = new Chess(fen);
  const m = applyUci(g, uci);
  if (!m) return null;
  const targets = forkTargets(g, m.to);
  if (targets.length < 2) return null;
  if (exchangeGain(g, m.to) > 0) return null;
  return `${m.san} forks the ${targets.slice(0, 2).map(describe).join(' and the ')}`;
}

const DIRS = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] };

/** Absolute and relative pins created by the slider that just moved to `from`. */
export function pinBy(game: Chess, from: Square): string | null {
  const a = game.get(from);
  if (!a || !['b', 'r', 'q'].includes(a.type)) return null;
  const dirs = a.type === 'q' ? [...DIRS.b, ...DIRS.r] : DIRS[a.type as 'b' | 'r'];
  for (const [df, dr] of dirs) {
    let f = from.charCodeAt(0) - 97, r = Number(from[1]) - 1;
    const hits: { square: Square; type: string; color: string }[] = [];
    while (hits.length < 2) {
      f += df; r += dr;
      if (f < 0 || f > 7 || r < 0 || r > 7) break;
      const sq = (String.fromCharCode(97 + f) + (r + 1)) as Square;
      const p = game.get(sq);
      if (p) hits.push({ square: sq, type: p.type, color: p.color });
    }
    const [front, back] = hits;
    if (!front || !back || front.color === a.color || back.color === a.color) continue;
    if (front.type === 'p' || front.type === 'k') continue;
    if (back.type === 'k' || (back.type === 'q' && VALUE[front.type as 'n'] < 9)) {
      return `the ${describe(front)} is pinned to the ${describe(back)}`;
    }
  }
  return null;
}

export interface DetectInput {
  fenBefore: string;
  moveUci: string;
  /** engine line starting from the position AFTER the move (opponent to move) */
  reply?: EngineLine;
  /** engine best line from the position BEFORE the move */
  best: EngineLine;
  priorSan?: string[];
}

export function detect({ fenBefore, moveUci, reply, best, priorSan = [] }: DetectInput): Finding[] {
  const before = new Chess(fenBefore);
  const me = before.turn() as Color;
  const after = new Chess(fenBefore);
  const played = applyUci(after, moveUci);
  if (!played) return [];
  const found: Finding[] = [];
  const playedBest = best.move === moveUci;

  // What the opponent can do now.
  if (reply?.mate !== undefined && reply.mate > 0) {
    found.push({ concept: 'allowed_mate', text: `this allows a forced checkmate in ${reply.mate}` });
  }
  if (reply && !found.length) {
    const g = new Chess(after.fen());
    const r = applyUci(g, reply.move);
    if (r) {
      const swing = materialSwing(after.fen(), reply.pv, me) + (played.captured ? VALUE[played.captured] : 0);
      if (swing <= -1) {
        const fork = forkAfter(after.fen(), reply.move);
        if (fork) found.push({ concept: 'allowed_fork', text: `after your move, ${fork}` });
        else if (r.captured && exchangeGain(new Chess(after.fen()), r.to) >= Math.min(VALUE[r.captured], 2)) {
          found.push({ concept: 'hanging_piece', text: `your ${NAME[r.captured]} on ${r.to} can be won with ${r.san}` });
        } else {
          const pin = pinBy(g, r.to);
          if (pin) found.push({ concept: 'allowed_pin', text: `after ${r.san}, ${pin}` });
          else found.push({ concept: 'lost_material', text: `the engine line starting ${r.san} wins material from you` });
        }
      }
    }
  }

  // What you missed.
  if (!playedBest) {
    if (best.mate !== undefined && best.mate > 0) {
      found.push({ concept: 'missed_mate', text: `you had a forced checkmate in ${best.mate}` });
    } else if (materialSwing(fenBefore, best.pv, me) >= 2
        && materialSwing(fenBefore, best.pv, me) > (played.captured ? VALUE[played.captured] : 0)) {
      const fork = forkAfter(fenBefore, best.move);
      const san = applyUci(new Chess(fenBefore), best.move)?.san;
      if (fork) found.push({ concept: 'missed_fork', text: `you missed that ${fork}` });
      else if (san) found.push({ concept: 'missed_material', text: `${san} would have started a line that wins material` });
    }
  }

  const principle = openingPrinciple(fenBefore, moveUci, priorSan);
  if (principle) found.push({ concept: 'opening_principle', text: principle });
  // Mate is always the most important thing to say.
  return found.sort((a, b) => Number(b.concept.endsWith('_mate')) - Number(a.concept.endsWith('_mate')));
}

export function openingPrinciple(fenBefore: string, moveUci: string, priorSan: string[]): string | null {
  const g = new Chess(fenBefore);
  const moveNo = Number(fenBefore.split(' ')[5]);
  if (moveNo > 10) return null;
  const me = g.turn();
  const home = me === 'w' ? '1' : '8';
  const undeveloped = ['b', 'c', 'f', 'g']
    .map((f) => g.get((f + home) as Square))
    .filter((p) => p && p.color === me && (p.type === 'n' || p.type === 'b')).length;
  const m = applyUci(g, moveUci);
  if (!m || m.captured || g.inCheck()) return null;
  if (m.piece === 'q' && undeveloped >= 3 && moveNo <= 6) return 'the queen came out while most minor pieces were still at home';
  const mine = priorSan.filter((_, i) => (i % 2 === 0) === (me === 'w'));
  const lastTo = mine.length ? mine[mine.length - 1].replace(/[+#]/g, '').slice(-2) : '';
  if ((m.piece === 'n' || m.piece === 'b') && undeveloped >= 2 && lastTo === m.from) return 'you moved the same piece twice while others were still undeveloped';
  if (m.piece === 'p' && (m.from[0] === 'a' || m.from[0] === 'h') && undeveloped >= 2) return 'an edge pawn move did not help development or the centre';
  return null;
}
