import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { suggestIdeas, parseIdea, judgeIdea, sanToSpeech, speakable } from '../src/core/idea';
import type { MoveAssessment } from '../src/core/types';

const pos = (s: string) => { const g = new Chess(); for (const m of s.split(' ')) g.move(m); return g.fen(); };
const assess = (fenBefore: string, uci: string, over: Partial<MoveAssessment> = {}): MoveAssessment => {
  const g = new Chess(fenBefore); const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
  return { fenBefore, fenAfter: g.fen(), moveUci: uci, moveSan: m.san, loss: 0, winBefore: 50, winAfter: 50, verdict: 'fine', severity: 'none', bestUci: uci, bestSan: m.san, betterSan: [], refutationSan: [], acceptable: [uci], pLevel: .5, pTarget: .5, pPlayed: .5, findings: [], phase: 'opening', level: 1200, ...over };
};

describe('idea suggestions', () => {
  it('offers only ideas that are true of the move', () => {
    const fen = pos('e4 e5 Nf3 Nc6');
    const ideas = suggestIdeas(fen, 'f1b5').map((i) => i.label);
    expect(ideas).toContain('Attack the knight on c6');
    expect(ideas).toContain('Develop my bishop');
    expect(ideas).not.toContain('Give check');
    expect(suggestIdeas(pos('e4 e5 Qh5 Nc6 Bc4 Nf6'), 'h5f7')[0].kind).toBe('mate');
  });
  it('notices a piece that was in danger', () => {
    const fen = pos('e4 e5 Nf3 Nc6 Bc4 d6 Ng5 h6');
    expect(suggestIdeas(fen, 'g5f3').map((i) => i.label)).toContain('Move my knight out of danger');
  });
});

describe('reading a typed idea', () => {
  const fen = pos('e4 e5 Nf3 Nc6');
  it('finds the kind and the square', () => expect(parseIdea('I wanted to attack the knight on c6', fen, 'f1b5')).toMatchObject({ kind: 'attack', square: 'c6' }));
  it('finds the piece from its name', () => expect(parseIdea('pressure his knight', fen, 'f1b5')).toMatchObject({ kind: 'attack', square: 'c6' }));
  it('falls back to other', () => expect(parseIdea('just a feeling', fen, 'f1b5').kind).toBe('other'));
});

describe('judging an idea', () => {
  it('confirms a real attack and draws it', () => {
    const fen = pos('e4 e5 Nf3 Nc6');
    const v = judgeIdea({ kind: 'attack', square: 'c6', label: '' }, assess(fen, 'f1b5'));
    expect(v.tone).not.toBe('flawed');
    expect(v.arrows[0]).toMatchObject({ from: 'b5', to: 'c6', brush: 'blue' });
  });
  it('says when the target is defended', () => {
    const fen = pos('e4 e5 Nf3 Nc6');
    const v = judgeIdea({ kind: 'attack', square: 'c6', label: '' }, assess(fen, 'f1b5'));
    expect(v.points[0]).toMatch(/defended well enough/);
  });
  it('says when a piece was not in danger', () => {
    const v = judgeIdea({ kind: 'defend', square: 'e4', label: '' }, assess(pos('e4 e5'), 'd2d3'));
    expect(v.points[0]).toMatch(/not actually in danger/);
  });
  it('points out the refutation and the better move on a mistake', () => {
    const fen = pos('e4 e5 Nf3 Nc6');
    const v = judgeIdea({ kind: 'other', label: '' }, assess(fen, 'f3g5', { loss: 25, refutationSan: ['Qxg5'], betterSan: ['Bc4'], findings: [{ concept: 'hanging_piece', text: 'your knight on g5 can be won with Qxg5' }] }));
    expect(v.tone).toBe('flawed');
    expect(v.points.join(' ')).toMatch(/Qxg5.*Bc4 was better/);
    expect(v.arrows).toContainEqual({ from: 'd8', to: 'g5', brush: 'red' });
    expect(v.betterArrow).toMatchObject({ from: 'f1', to: 'c4', brush: 'green' });
  });
});

describe('voice', () => {
  it('turns moves into words', () => {
    expect(sanToSpeech('Nxf7+')).toBe('knight takes f7, check');
    expect(sanToSpeech('exd5')).toBe('e takes d5');
    expect(sanToSpeech('e4')).toBe('e4');
    expect(sanToSpeech('O-O')).toBe('castles kingside');
    expect(sanToSpeech('O-O-O+')).toBe('castles queenside, check');
    expect(sanToSpeech('e8=Q#')).toBe('e8, promotes to queen, checkmate');
    expect(speakable('Bc4 was better.')).toBe('bishop to c4 was better.');
  });
});
