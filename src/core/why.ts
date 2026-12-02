import { Chess, type Square } from 'chess.js';
import { applyUci, exchangeGain, NAME, VALUE } from './chess';
import { passTurn } from './chess';
import type { Color } from './types';

const CENTRE: Square[] = ['d4', 'e4', 'd5', 'e5'];
const MINORS = new Set(['n', 'b']);

/** Squares the side's pieces can move to (legal moves only), counted for one piece type. */
function mobility(g: Chess, color: Color, types: string[]) {
  const parts = g.fen().split(' ');
  parts[1] = color; parts[3] = '-';
  try {
    const x = new Chess(parts.join(' '));
    return x.moves({ verbose: true }).filter((m) => types.includes(m.piece)).length;
  } catch { return 0; }
}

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
export function explainMove(fenBefore: string, uci: string, prev?: { uci: string; captured: boolean }): string[] {
  const before = new Chess(fenBefore);
  const after = new Chess(fenBefore);
  const m = applyUci(after, uci);
  if (!m) return [];
  const me = m.color as Color;
  const out: string[] = [];
  const piece = NAME[m.piece];

  if (m.flags.includes('k') || m.flags.includes('q')) out.push(`Castles ${m.flags.includes('k') ? 'kingside' : 'queenside'}: the king gets safe and the rook comes towards the centre.`);
  if (m.captured) {
    // Only a recapture when the previous move itself captured on this square.
    const recapture = !!prev && prev.captured && prev.uci.slice(2, 4) === m.to;
    out.push(`${recapture ? 'Recaptures' : 'Captures'} the ${NAME[m.captured]} on ${m.to}.`);
  }
  if (after.isCheckmate()) out.push('It is checkmate.');
  else if (after.inCheck()) out.push('Gives check.');

  // Threats: what the move would win next if the opponent ignored it.
  const pass = after.inCheck() ? null : passTurn(after.fen());
  if (pass) {
    const mate = pass.moves({ verbose: true }).find((x) => { pass.move(x); const mt = pass.isCheckmate(); pass.undo(); return mt; });
    if (mate) out.push(`Threatens checkmate with ${mate.san}.`);
    const threatened = pass.board().flat().filter((p) => p && p.color !== me && p.type !== 'k' && pass.attackers(p.square, me).includes(m.to as Square) && exchangeGain(pass, p.square) > 0);
    for (const p of threatened.slice(0, 2)) out.push(`Threatens to win the ${NAME[p!.type]} on ${p!.square}.`);
  }

  // Defence: a piece that was in danger before and is safe now.
  const danger = passTurn(fenBefore);
  if (danger) {
    if (exchangeGain(danger, m.from as Square) > 0 && exchangeGain(after, m.to as Square) === 0) out.push(`Moves the ${piece} out of danger.`);
    else for (const row of before.board()) for (const p of row) {
      if (!p || p.color !== me || p.type === 'k' || p.square === m.from) continue;
      if (exchangeGain(danger, p.square) > 0 && after.get(p.square)?.color === me && exchangeGain(after, p.square) === 0) { out.push(`Protects the ${NAME[p.type]} on ${p.square}.`); break; }
    }
  }

  const home = me === 'w' ? '1' : '8';
  if (MINORS.has(m.piece) && m.from[1] === home) out.push(`Develops the ${piece}${'cdef'.includes(m.to[0]) ? ' towards the centre' : ''}.`);
  if (m.piece === 'p' && CENTRE.includes(m.to as Square)) out.push(`Puts a pawn in the centre on ${m.to}.`);
  else {
    const gained = CENTRE.filter((sq) => after.attackers(sq, me).length > before.attackers(sq, me).length);
    if (gained.length >= 1 && m.piece !== 'k') out.push(`Adds control of ${gained.join(' and ')}.`);
  }
  if (m.piece === 'p') {
    const opened = mobility(after, me, ['b', 'q']) - mobility(before, me, ['b', 'q']);
    if (opened >= 3) out.push('Opens a line for the bishop or queen.');
    const rel = me === 'w' ? Number(m.to[1]) : 9 - Number(m.to[1]);
    if (rel >= 5 && !CENTRE.includes(m.to as Square)) out.push(`Gains space on the ${'abc'.includes(m.to[0]) ? 'queenside' : 'fgh'.includes(m.to[0]) ? 'kingside' : 'centre'}.`);
  }
  for (const side of ['k', 'q'] as const) {
    if (!m.flags.includes('k') && !m.flags.includes('q') && m.piece !== 'k' && !canCastleSoon(before, me, side) && canCastleSoon(after, me, side)) {
      out.push(`Clears the way to castle ${side === 'k' ? 'kingside' : 'queenside'}.`);
    }
  }
  // A challenge: attacking a piece that is defended (no material threat).
  if (pass && !out.some((s) => s.startsWith('Threatens to win'))) {
    const hit = pass.board().flat().find((p) => p && p.color !== me && p.type !== 'k' && p.type !== 'p' && pass.attackers(p.square, me).includes(m.to as Square) && VALUE[p.type] >= VALUE[m.piece]);
    if (hit) out.push(`Challenges the ${NAME[hit.type]} on ${hit.square}.`);
  }
  return out;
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
