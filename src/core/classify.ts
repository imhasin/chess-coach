import { Chess, type Square } from 'chess.js';
import { applyUci, exchangeGain, NAME, phaseOf, other } from './chess';
import { materialSwing } from './detectors';
import { passTurn } from './chess';
import type { Color, EngineLine, Finding } from './types';

const fileIdx = (sq: string) => sq.charCodeAt(0) - 97;
const rankOf = (sq: string) => Number(sq[1]);

function pawns(g: Chess, color: Color) {
  return g.board().flat().filter((p) => p && p.type === 'p' && p.color === color).map((p) => p!.square as Square);
}
/** Files with two or more of your pawns, and pawns with no friendly pawn on a neighbouring file. */
export function structure(g: Chess, color: Color) {
  const ps = pawns(g, color);
  const byFile = new Map<number, number>();
  for (const s of ps) byFile.set(fileIdx(s), (byFile.get(fileIdx(s)) ?? 0) + 1);
  const doubled = [...byFile].filter(([, n]) => n > 1).map(([f]) => f);
  const isolated = ps.filter((s) => !byFile.has(fileIdx(s) - 1) && !byFile.has(fileIdx(s) + 1));
  return { doubled, isolated };
}
/** A pawn with no enemy pawn in front of it on its own or neighbouring files. */
export function isPassed(g: Chess, sq: Square, color: Color) {
  const f = fileIdx(sq), r = rankOf(sq);
  return !pawns(g, other(color)).some((e) => Math.abs(fileIdx(e) - f) <= 1 && (color === 'w' ? rankOf(e) > r : rankOf(e) < r));
}
const givesCheckWithin = (fen: string, pv: string[], plies: number) => {
  const g = new Chess(fen);
  for (const u of pv.slice(0, plies)) { if (!applyUci(g, u)) return false; if (g.inCheck()) return true; }
  return false;
};

export interface ClassifyInput { fenBefore: string; moveUci: string; reply?: EngineLine; best: EngineLine; tactical: Finding[]; loss: number }

/**
 * Causes beyond simple tactics. Every sentence states facts about the position or
 * the engine line (what was attacked, what the line does), never a guess about intent.
 */
export function classifyMore({ fenBefore, moveUci, reply, best, tactical, loss }: ClassifyInput): Finding[] {
  const before = new Chess(fenBefore);
  const me = before.turn() as Color, them = other(me);
  const after = new Chess(fenBefore);
  const played = applyUci(after, moveUci);
  if (!played) return [];
  const out: Finding[] = [];
  const replyMove = reply ? applyUci(new Chess(after.fen()), reply.move) : null;

  // A threat that was already there before your move.
  const pass = before.inCheck() ? null : passTurn(fenBefore);
  const mateInOne = (g: Chess) => g.moves({ verbose: true }).some((m) => { g.move(m); const x = g.isCheckmate(); g.undo(); return x; });
  if (pass && mateInOne(pass) && mateInOne(new Chess(after.fen()))) {
    out.push({ concept: 'ignored_threat', text: 'your opponent was already threatening checkmate in one, and that threat is still there after your move' });
  } else if (pass && replyMove?.captured) {
    const sq = replyMove.to as Square;
    const mine = before.get(sq), still = after.get(sq);
    if (mine && mine.color === me && still && still.color === me && still.type === mine.type && exchangeGain(pass, sq) > 0) {
      out.push({ concept: 'ignored_threat', text: `your opponent was already attacking your ${NAME[mine.type]} on ${sq}, and your move left it there` });
    }
  }
  // A longer combination: nothing is lost for two moves, then material goes.
  if (reply && tactical.some((f) => f.concept === 'lost_material')) {
    const early = materialSwing(after.fen(), reply.pv, me, 2);
    const full = materialSwing(after.fen(), reply.pv, me, 10);
    if (early >= 0 && full <= -2) out.push({ concept: 'deep_tactic', text: 'the punishment is a longer combination: you only lose material a few moves into the engine line' });
  }
  if (tactical.some((f) => f.concept !== 'opening_principle')) return out;

  // The rest explain mistakes where no tactic was found.
  const phase = phaseOf(fenBefore);
  const king = before.board().flat().find((p) => p && p.type === 'k' && p.color === me)!.square as Square;
  const homeRank = me === 'w' ? 1 : 8;
  const castled = rankOf(king) === homeRank && (fileIdx(king) >= 6 || fileIdx(king) <= 2);
  const shieldRank = me === 'w' ? 2 : 7;
  if (phase !== 'endgame' && played.piece === 'p' && castled && rankOf(played.from) === shieldRank && Math.abs(fileIdx(played.from) - fileIdx(king)) <= 1) {
    const checks = reply && givesCheckWithin(after.fen(), reply.pv, 4);
    out.push({ concept: 'king_safety', text: `you pushed one of the pawns sheltering your king${checks ? ", and the engine's punishment includes checks on your king" : ''}` });
  } else if (phase !== 'endgame' && played.piece === 'k' && !played.flags.includes('k') && !played.flags.includes('q') && reply && givesCheckWithin(after.fen(), reply.pv, 2)) {
    out.push({ concept: 'king_safety', text: 'your king move lets the opponent start checking it' });
  }
  const bestMove = applyUci(new Chess(fenBefore), best.move);
  if (phase === 'endgame') {
    if (bestMove?.piece === 'k' && played.piece !== 'k') out.push({ concept: 'endgame_technique', text: `in the endgame the engine's choice was the king move ${bestMove.san}: in endgames the king is a strong piece` });
    if (bestMove?.piece === 'p' && isPassed(before, bestMove.from as Square, me) && moveUci !== best.move) out.push({ concept: 'passed_pawn', text: `pushing your passed pawn with ${bestMove.san} was the key` });
    if (reply) {
      const g = new Chess(after.fen());
      for (const u of reply.pv.slice(0, 4)) {
        const m = applyUci(g, u);
        if (!m) break;
        if (m.color === them && m.piece === 'p' && isPassed(new Chess(after.fen()), m.from as Square, them)) { out.push({ concept: 'passed_pawn', text: `your opponent's passed pawn on ${m.from} gets moving in the engine line` }); break; }
      }
    }
  }
  if (played.captured && phase !== 'endgame' && phaseOf(after.fen()) === 'endgame' && loss >= 10) {
    out.push({ concept: 'bad_trade', text: 'this capture led into an endgame that the engine rates clearly worse for you' });
  }
  if (played.piece === 'p' || played.captured) {
    const s0 = structure(before, me), s1 = structure(after, me);
    const newDoubled = s1.doubled.filter((f) => !s0.doubled.includes(f));
    const newIsolated = s1.isolated.filter((s) => !s0.isolated.includes(s));
    if (newDoubled.length) out.push({ concept: 'pawn_structure', text: `your move left you with doubled pawns on the ${String.fromCharCode(97 + newDoubled[0])}-file` });
    else if (newIsolated.length) out.push({ concept: 'pawn_structure', text: `your move left your pawn on ${newIsolated[0]} isolated` });
  }
  return out;
}

/** Added during game analysis when the clock data shows you were short of time. */
export const timePressureFinding = (secondsLeft: number): Finding => ({
  concept: 'time_pressure', text: `you had only ${Math.max(0, Math.round(secondsLeft))} seconds left on your clock`,
});
