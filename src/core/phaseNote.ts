import { Chess, type Square } from 'chess.js';
import { phaseOf } from './chess';
import { isPassed } from './classify';
import type { Color } from './types';

/**
 * What the coach says when a played-out game reaches the endgame: the material
 * on each side, how far your king is from the centre, and the passed pawns.
 * Every part is read off the board.
 */
const WORD: Record<string, [string, string]> = { q: ['queen', 'queens'], r: ['rook', 'rooks'], b: ['bishop', 'bishops'], n: ['knight', 'knights'], p: ['pawn', 'pawns'] };

/** "rook, bishop and 5 pawns" */
export function materialWords(g: Chess, color: Color): string {
  const count = (t: string) => g.board().flat().filter((p) => p && p.color === color && p.type === t).length;
  const parts = (['q', 'r', 'b', 'n', 'p'] as const).flatMap((t) => {
    const n = count(t);
    if (!n) return [];
    return [n === 1 ? (t === 'p' ? '1 pawn' : `a ${WORD[t][0]}`) : `${n} ${WORD[t][1]}`];
  });
  if (!parts.length) return 'only the king';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** King steps (diagonal moves count as one) to the nearest centre square. */
export function stepsToCentre(sq: string): number {
  const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
  return Math.min(...[[3, 3], [3, 4], [4, 3], [4, 4]].map(([cf, cr]) => Math.max(Math.abs(f - cf), Math.abs(r - cr))));
}

function passers(g: Chess, color: Color): string[] {
  return g.board().flat().filter((p) => p && p.color === color && p.type === 'p' && isPassed(g, p.square as Square, color)).map((p) => p!.square);
}

/** The note for the move that entered the endgame, or undefined when the phase did not just change to it. */
export function endgameNote(fenBefore: string, fenAfter: string, you: Color): string | undefined {
  if (phaseOf(fenBefore) === 'endgame' || phaseOf(fenAfter) !== 'endgame') return undefined;
  const g = new Chess(fenAfter);
  const them: Color = you === 'w' ? 'b' : 'w';
  const king = g.board().flat().find((p) => p && p.type === 'k' && p.color === you)!.square;
  const steps = stepsToCentre(king);
  const mine = passers(g, you), theirs = passers(g, them);
  const parts = [
    `Endgame now. You have ${materialWords(g, you)}; they have ${materialWords(g, them)}.`,
    steps === 0 ? `Your king is already in the centre on ${king}.` : `Your king on ${king} is ${steps} step${steps > 1 ? 's' : ''} from the centre.`,
  ];
  if (mine.length) parts.push(`Your passed pawn${mine.length > 1 ? 's' : ''}: ${mine.join(', ')}.`);
  if (theirs.length) parts.push(`Their passed pawn${theirs.length > 1 ? 's' : ''}: ${theirs.join(', ')}.`);
  return parts.join(' ');
}
