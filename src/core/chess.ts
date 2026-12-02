import { Chess, type Move, type Square, type PieceSymbol } from 'chess.js';
import type { Color } from './types';

export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
export const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');
export const toUci = (m: { from: string; to: string; promotion?: string }) => m.from + m.to + (m.promotion ?? '');
export const fromUci = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.slice(4) || undefined });

export function applyUci(game: Chess, uci: string): Move | null {
  try { return game.move(fromUci(uci)); } catch { return null; }
}

/** Convert a UCI line to SAN, stopping at the first illegal move. */
export function lineToSan(fen: string, ucis: string[], max = 8): string[] {
  const g = new Chess(fen);
  const out: string[] = [];
  for (const u of ucis.slice(0, max)) {
    const m = applyUci(g, u);
    if (!m) break;
    out.push(m.san);
  }
  return out;
}

export function material(game: Chess, color: Color): number {
  let total = 0;
  for (const row of game.board()) for (const p of row) {
    if (p && p.type !== 'k') total += (p.color === color ? 1 : -1) * VALUE[p.type];
  }
  return total;
}

/** Position key ignoring move counters, so transpositions merge. */
export const positionKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

export function phaseOf(fen: string): 'opening' | 'middlegame' | 'endgame' {
  const [board, , , , , full] = fen.split(' ');
  const heavy = (board.match(/[nbrqNBRQ]/g) ?? []).length;
  if (heavy <= 6) return 'endgame';
  return Number(full) <= 12 ? 'opening' : 'middlegame';
}

/**
 * Static exchange: material the side to move can win by capturing on `square`,
 * using legal captures only (so pins are respected). Never negative.
 */
export function exchangeGain(game: Chess, square: Square): number {
  const captures = game.moves({ verbose: true }).filter((m) => m.to === square && m.captured);
  if (!captures.length) return 0;
  captures.sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
  const m = captures[0];
  const gained = VALUE[m.captured!] + (m.promotion ? VALUE[m.promotion] - 1 : 0);
  game.move(m);
  const reply = exchangeGain(game, square);
  game.undo();
  return Math.max(0, gained - reply);
}

/** The same position with the other side to move (a "pass"), or null when that is illegal. */
export function passTurn(fen: string): Chess | null {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  try {
    // Passing is meaningless when the side to move is in check.
    if (new Chess(fen).inCheck()) return null;
    return new Chess(parts.join(' '));
  } catch { return null; }
}
