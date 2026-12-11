import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { briefLine, playedMove, promptMove, saidMove, type PlyLike } from '../src/core/brief';

/** A line as drill plies, with you playing `color`. */
const line = (sans: string, color: 'w' | 'b', extra: Record<number, PlyLike['reason']> = {}): PlyLike[] => {
  const g = new Chess();
  return sans.split(' ').map((san, i) => { const m = g.move(san); return { uci: m.from + m.to + (m.promotion ?? ''), san: m.san, yours: m.color === color, reason: extra[i] }; });
};
const words = (t: string) => t.split(/\s+/).length;

describe('short explanations', () => {
  const italian = briefLine(line('e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O O-O h3 h6', 'w'));

  it('gives every move one short line', () => {
    for (const b of italian) expect(words(promptMove(b))).toBeLessThanOrEqual(14);
  });

  it('says what the opponent threatens, and that your move answers it', () => {
    expect(saidMove(italian[5])).toBe('Nf6: hits your pawn on e4.');
    expect(promptMove(italian[6])).toBe('Now d3: guards the pawn.');
    expect(playedMove(italian[6])).toBe('d3 guards the pawn.');
    expect(saidMove(italian[3])).toBe('Nc6: guards the pawn.');
  });

  it('puts the strongest reason first and names threats to your pieces as yours', () => {
    expect(promptMove(italian[2])).toBe('Now Nf3: hits the pawn on e5.');
    expect(promptMove(italian[4])).toBe('Now Bc4: eyes f7, defended only by the king.');
    expect(saidMove(italian[7])).toBe('Bc5: eyes f2, defended only by the king.');
    expect(promptMove(italian[10])).toBe('Now O-O: king to safety, rook into play.');
  });

  it('explains quiet pawn moves by the square they take away', () => {
    expect(promptMove(italian[12])).toBe('Now h3: takes g4 away from the bishop.');
    expect(saidMove(italian[13])).toBe('h6: takes g5 away from your knight.');
  });

  it('says a routine reason in full once, then briefly', () => {
    const qgd = briefLine(line('d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3', 'b'));
    expect(saidMove(qgd[4])).toBe('Nc3: develops the knight and eyes e4 and d5.');
    expect(saidMove(qgd[10])).toBe('Nf3: develops the knight.');
  });

  it("uses Stockfish's next move for a move with no concrete point", () => {
    const b = briefLine(line('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O a4', 'w', { 12: { plan: 'The plan in Stockfish\'s main line: next a5 (gains space), then h3.' } }));
    expect(promptMove(b[12])).toBe('Now a4: planning a5.');
  });

  it('adds a short warning about a common slip, and flags an opponent mistake', () => {
    const b = briefLine([...line('e4 e5 Nf3', 'w', { 2: { warn: 'Careful: 40% of players at your level play Bc4 here, but Stockfish rates it clearly worse.' } })]);
    expect(promptMove(b[2])).toContain('Not Bc4: 40% of players at your level play it, but it is clearly worse.');
    const m = briefLine(line('e4 f6', 'w').map((p, i) => (i === 1 ? { ...p, outOfPrep: true, loss: 12 } : p)));
    expect(saidMove(m[1])).toContain('A mistake: look for a way to punish it.');
  });
});
