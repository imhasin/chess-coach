import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { applyUci, exchangeGain, NAME, VALUE } from './chess';
import { passTurn } from './chess';
import type { Color } from './types';

const CENTRE: Square[] = ['d4', 'e4', 'd5', 'e5'];
const MINORS = new Set(['n', 'b']);

function canCastleSoon(g: Chess, color: Color, side: 'k' | 'q') {
  const parts = g.fen().split(' ');
  parts[1] = color; parts[3] = '-';
  try { return new Chess(parts.join(' ')).moves({ verbose: true }).some((m) => m.flags.includes(side)); } catch { return false; }
}

/**
 * Plain reasons a move makes sense, each one computed from the position:
 * captures, checks, threats, defence, development, centre, open lines, castling.
 * Returns an empty list when none applies (then the engine context explains it).
 */
/** What kind of reason it is, so a short explanation can pick the most important one. */
export type Tag = 'castle' | 'capture' | 'recapture' | 'mate' | 'check' | 'mateThreat' | 'threat' | 'escape' | 'protect'
  | 'develop' | 'centre' | 'control' | 'opens' | 'space' | 'castlePrep' | 'pin' | 'aims' | 'challenge' | 'stops' | 'keepsOut';
/**
 * A reason, with the arrow (from and to square, like "f3e5") that shows it on the board, when it has one,
 * its kind, a short form for the one-line explanation ("hits the bishop on b5"), and the square it is about.
 */
export interface Marked { text: string; arrow?: string; tag?: Tag; short?: string; square?: string }

/**
 * Plain reasons a move makes sense, each one computed from the position:
 * captures, checks, threats, defence, development, centre, open lines, castling.
 * Returns an empty list when none applies (then the engine context explains it).
 */
export function explainMove(fenBefore: string, uci: string, prev?: { uci: string; captured: boolean }): string[] {
  return explainMoveMarked(fenBefore, uci, prev).map((x) => x.text);
}

/** The same reasons as explainMove, each with its arrow: a threat or pin points from the piece to its target. */
export function explainMoveMarked(fenBefore: string, uci: string, prev?: { uci: string; captured: boolean }): Marked[] {
  const before = new Chess(fenBefore);
  const after = new Chess(fenBefore);
  const m = applyUci(after, uci);
  if (!m) return [];
  const me = m.color as Color;
  const marked: Marked[] = [];
  const out = {
    push: (text: string, arrow?: string, tag?: Tag, short?: string, square?: string) => {
      const x: Marked = { text };
      if (arrow) x.arrow = arrow;
      if (tag) { x.tag = tag; x.short = short; if (square) x.square = square; }
      marked.push(x);
    },
    some: (f: (t: string) => boolean) => marked.some((x) => f(x.text)),
  };
  const piece = NAME[m.piece];

  if (m.flags.includes('k') || m.flags.includes('q')) out.push(`Castles ${m.flags.includes('k') ? 'kingside' : 'queenside'}: the king gets safe and the rook comes towards the centre.`, undefined, 'castle', 'king to safety, rook into play');
  if (m.captured) {
    // Only a recapture when the previous move itself captured on this square.
    const recapture = !!prev && prev.captured && prev.uci.slice(2, 4) === m.to;
    out.push(`${recapture ? 'Recaptures' : 'Captures'} the ${NAME[m.captured]} on ${m.to}.`, undefined, recapture ? 'recapture' : 'capture', recapture ? 'takes back' : `takes the ${NAME[m.captured]}`, m.to);
  }
  if (after.isCheckmate()) out.push('It is checkmate.', undefined, 'mate', 'checkmate');
  else if (after.inCheck()) out.push('Gives check.', undefined, 'check', 'with check');

  // Threats: what the move would win next if the opponent ignored it.
  const pass = after.inCheck() ? null : passTurn(after.fen());
  if (pass) {
    const mate = pass.moves({ verbose: true }).find((x) => { pass.move(x); const mt = pass.isCheckmate(); pass.undo(); return mt; });
    if (mate) out.push(`Threatens checkmate with ${mate.san}.`, mate.from + mate.to, 'mateThreat', `threatens ${mate.san} mate`, mate.to);
    const threatened = pass.board().flat().filter((p) => p && p.color !== me && p.type !== 'k' && pass.attackers(p.square, me).includes(m.to as Square) && exchangeGain(pass, p.square) > 0);
    for (const p of threatened.slice(0, 2)) out.push(`Threatens to win the ${NAME[p!.type]} on ${p!.square}.`, m.to + p!.square, 'threat', `hits the ${NAME[p!.type]} on ${p!.square}`, p!.square);
  }

  // Defence: a piece that was in danger before and is safe now.
  const danger = passTurn(fenBefore);
  if (danger) {
    if (exchangeGain(danger, m.from as Square) > 0 && exchangeGain(after, m.to as Square) === 0) out.push(`Moves the ${piece} out of danger.`, undefined, 'escape', `saves the ${piece}`, m.from);
    else for (const row of before.board()) for (const p of row) {
      if (!p || p.color !== me || p.type === 'k' || p.square === m.from) continue;
      if (exchangeGain(danger, p.square) > 0 && after.get(p.square)?.color === me && exchangeGain(after, p.square) === 0) { out.push(`Protects the ${NAME[p.type]} on ${p.square}.`, undefined, 'protect', `guards the ${NAME[p.type]} on ${p.square}`, p.square); break; }
    }
  }

  const home = me === 'w' ? '1' : '8';
  const centreHits = (sq: Square) => CENTRE.filter((c) => after.attackers(c, me).includes(sq));
  if (MINORS.has(m.piece) && m.from[1] === home) {
    const hits = centreHits(m.to as Square);
    out.push(`Develops the ${piece}${'cdef'.includes(m.to[0]) ? ' towards the centre' : ''}${hits.length ? `, where it controls ${hits.join(' and ')}` : ''}.`, undefined, 'develop', `develops the ${piece}${hits.length ? ` and eyes ${hits.join(' and ')}` : ''}`);
  }
  if (m.piece === 'p' && CENTRE.includes(m.to as Square)) {
    const hits = (['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const).flatMap((f) => [`${f}${Number(m.to[1]) + (me === 'w' ? 1 : -1)}` as Square]).filter((sq) => Math.abs(sq.charCodeAt(0) - m.to.charCodeAt(0)) === 1);
    out.push(`Puts a pawn in the centre on ${m.to}${hits.length ? `, where it controls ${hits.join(' and ')}` : ''}.`, undefined, 'centre', 'takes space in the centre');
  } else {
    const gained = CENTRE.filter((sq) => after.attackers(sq, me).length > before.attackers(sq, me).length);
    if (gained.length >= 1 && m.piece !== 'k' && !out.some((x) => x.startsWith('Develops'))) out.push(`Adds control of ${gained.join(' and ')}.`, undefined, 'control', `adds control of ${gained.join(' and ')}`);
  }
  if (m.piece === 'p') {
    const freed = linesOpened(before, after, me);
    if (freed.length) out.push(`Opens a line for ${freed.join(' and ')}.`, undefined, 'opens', `frees ${freed[0].replace(/ on \w\d$/, '')}`);
    const rel = me === 'w' ? Number(m.to[1]) : 9 - Number(m.to[1]);
    const wing = 'abc'.includes(m.to[0]) ? 'queenside' : 'fgh'.includes(m.to[0]) ? 'kingside' : 'centre';
    if (rel >= 5 && !CENTRE.includes(m.to as Square)) out.push(`Gains space on the ${wing}.`, undefined, 'space', `gains space on the ${wing}`);
  }
  // A pawn move that takes a square away from an enemy piece that could go there.
  if (m.piece === 'p' && !m.captured && !after.inCheck()) {
    const dir = me === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      const f = m.to.charCodeAt(0) - 97 + df, r = Number(m.to[1]) + dir;
      if (f < 0 || f > 7 || r < 1 || r > 8) continue;
      const sq = `${String.fromCharCode(97 + f)}${r}` as Square;
      if (after.get(sq) || before.attackers(sq, me).some((a) => before.get(a)?.type === 'p')) continue;
      // Only squares where that piece would have done something: hit one of your pieces, pin one, or eye f2/f7.
      const could = after.moves({ verbose: true }).find((x) => x.to === sq && ['n', 'b', 'q'].includes(x.piece) && usefulSquare(fenBefore, x.from + x.to, me));
      if (could) { out.push(`Takes ${sq} away from the ${NAME[could.piece]} on ${could.from}: the pawn would capture it there.`, undefined, 'keepsOut', `takes ${sq} away from the ${NAME[could.piece]}`, sq); break; }
    }
  }
  for (const side of ['k', 'q'] as const) {
    if (!m.flags.includes('k') && !m.flags.includes('q') && m.piece !== 'k' && !canCastleSoon(before, me, side) && canCastleSoon(after, me, side)) {
      out.push(`Clears the way to castle ${side === 'k' ? 'kingside' : 'queenside'}, so the king can get to safety next.`, undefined, 'castlePrep', 'gets ready to castle');
    }
  }
  // A pin: the moved piece lines up an enemy piece with a more valuable one behind it.
  const pin = pinOf(after, m.to as Square, me);
  if (pin) out.push(`Pins the ${NAME[pin.front]} on ${pin.frontSq} to the ${NAME[pin.back]} behind it${pin.back === 'k' ? ', so it cannot move' : ''}.`, m.to + pin.frontSq, 'pin', `pins the ${NAME[pin.front]} to the ${NAME[pin.back]}`, pin.frontSq);
  // Aims at the square next to the enemy king that only the king defends (f7/f2 at the start).
  const weak = me === 'w' ? 'f7' : 'f2';
  if (!m.captured && (m.piece === 'b' || m.piece === 'q') && after.attackers(weak as Square, me).includes(m.to as Square) && !before.attackers(weak as Square, me).includes(m.from as Square)) {
    const defenders = after.attackers(weak as Square, me === 'w' ? 'b' : 'w');
    const kingOnly = defenders.length === 1 && after.get(defenders[0])?.type === 'k';
    if (kingOnly) out.push(`Aims at ${weak}, a weak square that only the king defends.`, m.to + weak, 'aims', `eyes ${weak}, defended only by the king`, weak);
  }
  // A challenge: attacking a piece that is defended (no material threat).
  if (pass && !out.some((s) => s.startsWith('Threatens to win') || s.startsWith('Pins'))) {
    const hit = pass.board().flat().find((p) => p && p.color !== me && p.type !== 'k' && p.type !== 'p' && pass.attackers(p.square, me).includes(m.to as Square) && VALUE[p.type] >= VALUE[m.piece]);
    if (hit) out.push(`Challenges the ${NAME[hit.type]} on ${hit.square}.`, m.to + hit.square, 'challenge', `challenges the ${NAME[hit.type]}`, hit.square);
  }
  return marked;
}

const PIECE_WORD: Record<string, string> = { b: 'bishop', q: 'queen', r: 'rook' };
/** Long-range pieces that can move to clearly more squares after the move (a pawn move opening a diagonal or file). */
function linesOpened(before: Chess, after: Chess, me: Color): string[] {
  const out: string[] = [];
  for (const row of after.board()) for (const p of row) {
    if (!p || p.color !== me || !['b', 'q', 'r'].includes(p.type)) continue;
    const count = (g: Chess) => { const parts = g.fen().split(' '); parts[1] = me; parts[3] = '-'; try { return new Chess(parts.join(' ')).moves({ square: p.square, verbose: true }).length; } catch { return 0; } };
    if (count(after) - count(before) >= 3) out.push(`the ${PIECE_WORD[p.type]} on ${p.square}`);
  }
  return out.slice(0, 2);
}

/** Whether the opponent's piece moving `uci` (in the position before your move) would hit one of your pieces, pin one, or eye your f2/f7. */
function usefulSquare(fenBefore: string, uci: string, me: Color): boolean {
  const g = passTurn(fenBefore);
  if (!g) return false;
  const m = applyUci(g, uci);
  if (!m) return false;
  const them = m.color as Color;
  const hits = g.board().flat().some((p) => p && p.color === me && ['n', 'b', 'r', 'q'].includes(p.type) && g.attackers(p.square, them).includes(m.to as Square));
  const weak = (me === 'w' ? 'f2' : 'f7') as Square;
  return hits || !!pinOf(g, m.to as Square, them) || g.attackers(weak, them).includes(m.to as Square);
}

/** If the slider on `sq` pins an enemy piece to a more valuable one behind it, which pieces. */
export function pinOf(g: Chess, sq: Square, me: Color): { front: PieceSymbol; frontSq: Square; back: PieceSymbol } | null {
  const p = g.get(sq);
  if (!p || !['b', 'r', 'q'].includes(p.type)) return null;
  const dirs = [...(p.type !== 'r' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : []), ...(p.type !== 'b' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [])];
  for (const [df, dr] of dirs) {
    let f = sq.charCodeAt(0) - 97 + df, r = Number(sq[1]) + dr;
    const found: { type: PieceSymbol; color: string; sq: Square }[] = [];
    while (f >= 0 && f < 8 && r >= 1 && r <= 8 && found.length < 2) {
      const s = `${String.fromCharCode(97 + f)}${r}` as Square;
      const x = g.get(s);
      if (x) found.push({ type: x.type, color: x.color, sq: s });
      f += df; r += dr;
    }
    if (found.length === 2 && found.every((x) => x.color !== me) && found[0].type !== 'k' && found[0].type !== 'p' && ['k', 'q', 'r'].includes(found[1].type)
      && (found[1].type === 'k' || VALUE[found[1].type] > VALUE[found[0].type]) && VALUE[found[0].type] <= VALUE[p.type] + 2) {
      return { front: found[0].type, frontSq: found[0].sq, back: found[1].type };
    }
  }
  return null;
}

/**
 * A threat the opponent had before your move that your move takes away:
 * a capture that would have won material, or a mate in one.
 */
export function stopsThreat(fenBefore: string, uci: string): string | undefined {
  return stopsThreatMarked(fenBefore, uci)?.text;
}
/** stopsThreat, with the arrow of the capture or mate that is no longer possible. */
export function stopsThreatMarked(fenBefore: string, uci: string): Marked | undefined {
  const pass = passTurn(fenBefore);
  if (!pass) return undefined;
  const after = new Chess(fenBefore);
  if (!applyUci(after, uci) || after.isGameOver()) return undefined;
  const moves = pass.moves({ verbose: true });
  const mate = moves.find((x) => { pass.move(x); const mt = pass.isCheckmate(); pass.undo(); return mt; });
  if (mate) {
    const still = after.moves({ verbose: true }).some((x) => { after.move(x); const mt = after.isCheckmate(); after.undo(); return mt; });
    return still ? undefined : { text: `It stops the threat of ${mate.san}, which was checkmate.`, arrow: mate.from + mate.to, tag: 'stops', short: `stops ${mate.san} mate`, square: mate.to };
  }
  const wins = moves.filter((x) => x.captured && x.piece !== 'k' && exchangeGain(pass, x.to as Square) > 0).sort((a, b) => VALUE[b.captured!] - VALUE[a.captured!]);
  for (const x of wins) {
    const target = after.get(x.to as Square);
    const gone = !target || target.color === pass.turn();
    if (gone || exchangeGain(after, x.to as Square) <= 0) return { text: `It deals with the threat of ${x.san}, which would have won the ${NAME[x.captured!]} on ${x.to}.`, arrow: x.from + x.to, tag: 'stops', short: `stops ${x.san}`, square: x.to };
  }
  return undefined;
}

/** The engine's view in words, from the mover's side. Win chance is 0-100 for the side to move after the move. */
export function evalPhrase(winForMover: number): string {
  if (winForMover >= 85) return 'You are winning.';
  if (winForMover >= 68) return 'You are clearly better.';
  if (winForMover >= 56) return 'You are slightly better.';
  if (winForMover > 44) return 'The position is about equal.';
  if (winForMover > 32) return 'You are slightly worse.';
  if (winForMover > 15) return 'You are clearly worse.';
  return 'You are losing.';
}

/**
 * Why a move is not the one: Stockfish's answer to it and what that answer does.
 * `reply` is the engine's best line in the position after the wrong move.
 */
export function refutation(fenAfterWrong: string, reply: { move: string; mate?: number } | undefined, wrongSan: string): string {
  if (!reply) return `${wrongSan} is not the move here.`;
  const g = new Chess(fenAfterWrong);
  const m = applyUci(g, reply.move);
  if (!m) return `${wrongSan} is not the move here.`;
  if (reply.mate !== undefined && reply.mate > 0) return `After ${wrongSan}, ${m.san} starts a forced checkmate.`;
  const what = explainMove(fenAfterWrong, reply.move).find((t) => /^(Threatens|Captures|Wins|Pins|Gives check|Forks|Attacks)/.test(t));
  if (what) return `After ${wrongSan}, your opponent has ${m.san}: it ${what.charAt(0).toLowerCase()}${what.slice(1).replace(/\.$/, '')}.`;
  return `${wrongSan} is playable, but it is not the move to learn here: Stockfish's answer would be ${m.san}.`;
}
