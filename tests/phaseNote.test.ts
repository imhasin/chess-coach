import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { endgameNote, materialWords, stepsToCentre } from '../src/core/phaseNote';

describe('endgame note', () => {
  it('counts the material in words', () => {
    const g = new Chess('4k3/pp3ppp/8/8/8/8/PPP2PPP/R3K1N1 w Q - 0 30');
    expect(materialWords(g, 'w')).toBe('a rook, a knight and 6 pawns');
    expect(materialWords(g, 'b')).toBe('5 pawns');
  });
  it('measures king steps to the centre', () => {
    expect(stepsToCentre('g1')).toBe(3);
    expect(stepsToCentre('e4')).toBe(0);
    expect(stepsToCentre('a8')).toBe(3);
  });
  it('speaks only on the move that enters the endgame, with the facts', () => {
    // 8 pieces besides kings and pawns; the rook trade leaves 6, and the recapture is the move that enters the endgame.
    const before = 'r2r2k1/ppp2ppp/2n1b3/8/8/2N1B3/PPP2PPP/R2R2K1 w - - 0 20';
    const g = new Chess(before); g.move('Rxd8+');
    const mid = g.fen();
    expect(endgameNote(before, mid, 'w')).toBeUndefined(); // still 7 pieces
    const g2 = new Chess(mid); g2.move('Rxd8'); // now 6: the endgame starts
    const note = endgameNote(mid, g2.fen(), 'b')!;
    expect(note).toContain('Endgame now. You have a rook, a bishop, a knight and 6 pawns; they have a rook, a bishop, a knight and 6 pawns.');
    expect(note).toContain('Your king on g8 is 3 steps from the centre.');
    expect(endgameNote(g2.fen(), g2.fen(), 'b')).toBeUndefined();
  });
  it('lists passed pawns', () => {
    const before = '3r2k1/2b2ppp/2n5/1P6/8/2N5/2B2PPP/2RR2K1 w - - 0 30';
    const g = new Chess(before); g.move('Rxd8+'); const f1 = g.fen();
    const note = endgameNote(before, f1, 'w')!;
    expect(note).toContain('Your passed pawn: b5.');
  });
});
