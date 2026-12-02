import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { ENDGAMES, parseTablebase, judgeEndgameMove, defence, randomPosition, rng, drillFinished, endgameProfile, endgamePlan, moveOutcome } from '../src/core/endgames';
import { themeName, parseLichessPuzzle, checkPuzzleMove, difficultyFor, themesFor, CONCEPT_THEMES, trainingUrl } from '../src/core/library';
import { CONCEPT_LABELS } from '../src/core/types';

// Shape of a real answer (KPK, white king on the sixth): Kd6 and Kf6 win, Kd5 and Kf5 draw.
const fen = '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1';
const raw = { category: 'win', dtz: 3, dtm: 19, moves: [
  { uci: 'e6d6', san: 'Kd6', category: 'loss', dtz: -2, dtm: -18 },
  { uci: 'e6f6', san: 'Kf6', category: 'loss', dtz: -2, dtm: -20 },
  { uci: 'e6d5', san: 'Kd5', category: 'draw', dtz: 0, dtm: 0 },
  { uci: 'e6f5', san: 'Kf5', category: 'draw', dtz: 0, dtm: 0 },
] };

describe('endgame catalog', () => {
  it('every start position is legal, has the drill side to move and is not over', () => {
    for (const d of ENDGAMES) for (const f of d.fens) {
      const g = new Chess(f);
      expect(g.turn(), d.id).toBe(d.side);
      expect(g.isGameOver(), d.id).toBe(false);
    }
  });
  it('ids are unique', () => expect(new Set(ENDGAMES.map((d) => d.id)).size).toBe(ENDGAMES.length));
});

describe('tablebase answers', () => {
  it('parses and judges moves', () => {
    const tb = parseTablebase(raw, fen)!;
    expect(tb.moves).toHaveLength(4);
    expect(moveOutcome(tb.moves[0])).toBe('win');
    const good = judgeEndgameMove(tb, 'e6d6', 'win');
    expect(good.ok).toBe(true);
    expect(good.text[0]).toBe('Kd6 keeps the win: checkmate in 9 more moves with best play.');
    const bad = judgeEndgameMove(tb, 'e6d5', 'win');
    expect(bad.ok).toBe(false);
    expect(bad.text).toEqual(['Kd5 lets the win slip: the position is now a draw.', 'Moves that keep the win: Kd6, Kf6.']);
    expect(judgeEndgameMove(tb, 'e6f6', 'win').text[1]).toBe('Fastest was Kd6 (mate in 9).');
    expect(defence(tb)?.uci).toBe('e6d6');
  });
  it('rejects answers that do not match the position', () => {
    expect(parseTablebase({ ...raw, moves: raw.moves.slice(0, 3) }, fen)).toBeNull();
    expect(parseTablebase({ ...raw, category: 'huge' }, fen)).toBeNull();
    expect(parseTablebase({ ...raw, moves: [...raw.moves.slice(0, 3), { ...raw.moves[3], uci: 'e1e2' }] }, fen)).toBeNull();
    expect(parseTablebase('nope', fen)).toBeNull();
  });
  it('counts a win as fine in a draw drill', () => {
    const tb = parseTablebase(raw, fen)!;
    expect(judgeEndgameMove(tb, 'e6d5', 'draw').ok).toBe(true);
    expect(judgeEndgameMove(tb, 'e6d6', 'draw').ok).toBe(true);
  });
});

describe('random positions and drill end', () => {
  it('makes legal positions with the right pieces', () => {
    const r = rng(42);
    for (let i = 0; i < 30; i++) {
      const f = randomPosition('KBB', 'K', r)!;
      const g = new Chess(f);
      expect(g.inCheck()).toBe(false);
      const bishops = g.board().flat().filter((p) => p?.type === 'b').map((p) => (p!.square.charCodeAt(0) + Number(p!.square[1])) % 2);
      expect(new Set(bishops).size).toBe(2);
    }
  });
  it('knows when a drill is done', () => {
    const kqk = ENDGAMES.find((d) => d.id === 'kqk')!;
    expect(drillFinished(kqk, '7k/8/5QK1/8/8/8/8/8 b - - 0 1', 3, false)).toBe(null);
    expect(drillFinished(kqk, '7k/7Q/6K1/8/8/8/8/8 b - - 0 1', 4, false)).toBe('done');
    const hold = ENDGAMES.find((d) => d.id === 'philidor')!;
    expect(drillFinished(hold, hold.fens[0], hold.holdMoves!, false)).toBe('done');
  });
  it('plans endgames from your mistakes', () => {
    const profile = endgameProfile([{ phase: 'endgame', fenBefore: '8/8/4k3/8/8/4K3/r3P3/R7 w - - 0 50', loss: 30 }, { phase: 'middlegame', fenBefore: '', loss: 50 }]);
    expect(profile.get('rook')).toEqual({ mistakes: 1, loss: 30 });
    const plan = endgamePlan(1600, profile);
    expect(plan.now[0].group).toBe('rook');
    expect(plan.later.every((d) => d.minElo > 1800)).toBe(true);
  });
});

describe('puzzle library', () => {
  const sample = { puzzle: { id: '8XeC8', rating: 1051, themes: ['fork', 'endgame'], fen: '8/6k1/6p1/1PPQpr2/p1P5/4q3/KB1R4/8 b - - 0 1', lastMove: 'd1d2', solution: ['e3b3', 'a2a1', 'f5f1', 'd2d1', 'f1d1', 'd5d1', 'b3d1'] } };
  it('accepts a real puzzle and rejects broken ones', () => {
    expect(parseLichessPuzzle(sample)?.solution).toHaveLength(7);
    expect(parseLichessPuzzle({ puzzle: { ...sample.puzzle, solution: ['e3b3', 'a2a1'] } })).toBeNull();
    expect(parseLichessPuzzle({ puzzle: { ...sample.puzzle, solution: ['e3b3', 'h1h8', 'f5f1'] } })).toBeNull();
    expect(parseLichessPuzzle({ puzzle: { ...sample.puzzle, id: '<script>' } })).toBeNull();
    expect(parseLichessPuzzle({ puzzle: { ...sample.puzzle, fen: 'garbage' } })).toBeNull();
  });
  it('accepts any checkmate as an answer', () => {
    expect(checkPuzzleMove('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'a1a8', 'a1a8')).toBe('right');
    expect(checkPuzzleMove('6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1', 'b1b8', 'a1a8')).toBe('right');
    expect(checkPuzzleMove('6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1', 'b1b7', 'a1a8')).toBe('wrong');
  });
  it('maps every mistake type to themes and levels to difficulty', () => {
    expect(Object.keys(CONCEPT_THEMES).sort()).toEqual(Object.keys(CONCEPT_LABELS).sort());
    expect(themesFor(['allowed_fork', 'missed_fork'])).toEqual(['fork', 'defensiveMove']);
    expect(difficultyFor(900)).toBe('easiest');
    expect(difficultyFor(1500)).toBe('normal');
    expect(trainingUrl('abc"><')).toBeUndefined();
    expect(themeName('oneMove')).toBe('One move');
    expect(themeName('discoveredAttack')).toBe('Discovered attacks');
    expect(themeName('arabianMate')).toBe('Arabian Mate');
  });
});
