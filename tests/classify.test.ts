import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { classifyMore, structure, isPassed } from '../src/core/classify';
import { clockBefore, pressureLimit } from '../src/core/analysis';
import type { EngineLine } from '../src/core/types';

const line = (pv: string[], extra: Partial<EngineLine> = {}): EngineLine => ({ move: pv[0], pv, depth: 12, ...extra });
const concepts = (x: { concept: string }[]) => x.map((f) => f.concept);

describe('classifyMore', () => {
  it('names a piece that was already attacked and left there', () => {
    const out = classifyMore({ fenBefore: '4k3/8/p7/1B6/8/8/8/4K3 w - - 0 1', moveUci: 'e1e2', reply: line(['a6b5']), best: line(['b5c4']), tactical: [], loss: 30 });
    expect(out[0]).toEqual({ concept: 'ignored_threat', text: 'your opponent was already attacking your bishop on b5, and your move left it there' });
  });
  it('does not blame a threat when the piece moved away', () => {
    const out = classifyMore({ fenBefore: '4k3/8/p7/1B6/8/8/8/4K3 w - - 0 1', moveUci: 'b5c6', reply: line(['e8d8']), best: line(['b5c4']), tactical: [], loss: 6 });
    expect(concepts(out)).not.toContain('ignored_threat');
  });
  it('names an existing mate-in-one threat that is still there', () => {
    const out = classifyMore({ fenBefore: '4r1k1/5ppp/8/8/8/8/P4PPP/6K1 w - - 0 1', moveUci: 'a2a3', reply: line(['e8e1'], { mate: 1 }), best: line(['g2g3']), tactical: [], loss: 100 });
    expect(concepts(out)).toContain('ignored_threat');
  });
  it('flags a pawn push in front of the king', () => {
    const fen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7';
    const out = classifyMore({ fenBefore: fen, moveUci: 'g2g4', reply: line(['f6g4']), best: line(['c1g5']), tactical: [], loss: 12 });
    expect(concepts(out)).toContain('king_safety');
  });
  it('skips positional causes when a tactic already explains the move', () => {
    const fen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7';
    const out = classifyMore({ fenBefore: fen, moveUci: 'g2g4', reply: line(['f6g4']), best: line(['c1g5']), tactical: [{ concept: 'hanging_piece', text: 'x' }], loss: 12 });
    expect(concepts(out)).not.toContain('king_safety');
  });
  it('notices new doubled pawns', () => {
    const out = classifyMore({ fenBefore: '4k3/8/8/8/8/4n3/4PP2/4K3 w - - 0 1', moveUci: 'f2e3', reply: line(['e8d7']), best: line(['e1d1']), tactical: [], loss: 8 });
    expect(out.find((f) => f.concept === 'pawn_structure')?.text).toBe('your move left you with doubled pawns on the e-file');
  });
  it('points to the passed pawn push in an endgame', () => {
    const out = classifyMore({ fenBefore: '4k3/8/8/3P4/8/8/8/4K3 w - - 0 1', moveUci: 'e1e2', reply: line(['e8d7']), best: line(['d5d6']), tactical: [], loss: 15 });
    expect(out.find((f) => f.concept === 'passed_pawn')?.text).toBe('pushing your passed pawn with d6 was the key');
  });
});

describe('pawn helpers', () => {
  it('finds doubled and isolated pawns', () => {
    const s = structure(new Chess('4k3/8/8/8/8/4P3/P3P3/4K3 w - - 0 1'), 'w');
    expect(s.doubled).toEqual([4]);
    expect(s.isolated.sort()).toEqual(['a2', 'e2', 'e3']);
  });
  it('knows passed pawns', () => {
    const g = new Chess('4k3/2p5/8/3P4/8/8/7P/4K3 w - - 0 1');
    expect(isPassed(g, 'd5', 'w')).toBe(false);
    expect(isPassed(g, 'h2', 'w')).toBe(true);
  });
});

describe('time trouble', () => {
  it('reads your clock before the move', () => {
    const game = { base: 180, clocks: [178, 179, 20, 170, 9] };
    expect(clockBefore(game, 4)).toBe(20);
    expect(clockBefore(game, 0)).toBe(180);
    expect(pressureLimit(game)).toBe(18);
    expect(pressureLimit({ base: 60 })).toBe(10);
    expect(pressureLimit({ base: 1800 })).toBe(60);
  });
});
