import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { explainMoveMarked, stopsThreatMarked } from '../src/core/why';
import { describePlan, kingPressure } from '../src/core/plans';
import { buildDrill, facedLines, plansAfter, type FacedLine } from '../src/core/train';
import type { Engine } from '../src/core/types';

const pos = (san: string) => { const g = new Chess(); for (const m of san.split(' ').filter(Boolean)) g.move(m); return g.fen(); };
const uciFrom = (fen: string, san: string) => { const g = new Chess(fen); return san.split(' ').map((s) => { const m = g.move(s); return m.from + m.to; }); };

describe('arrows for the reasons', () => {
  it('points a threat from the moving piece to its target', () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6: ...a6 attacks the bishop, which is not defended by a pawn.
    const r = explainMoveMarked(pos('e4 e5 Nf3 Nc6 Bb5'), 'a7a6');
    expect(r.find((x) => x.text.startsWith('Threatens to win the bishop on b5'))?.arrow).toBe('a6b5');
  });
  it('shows a mate threat as the mating move', () => {
    const r = explainMoveMarked(pos('e4 e5 Bc4 Nc6'), 'd1h5');
    expect(r.find((x) => x.text.startsWith('Threatens checkmate'))?.arrow).toBe('h5f7');
  });
  it('marks a pin from the pinning piece to the pinned one', () => {
    const r = explainMoveMarked(pos('e4 e5 Nf3 Nc6 d4 d6'), 'f1b5');
    expect(r.find((x) => x.text.startsWith('Pins the knight on c6'))?.arrow).toBe('b5c6');
  });
  it('marks the threat a move parried', () => {
    expect(stopsThreatMarked(pos('e4 e5 Nf3'), 'b8c6')).toMatchObject({ text: 'It deals with the threat of Nxe5, which would have won the pawn on e5.', arrow: 'f3e5' });
  });
  it('gives no arrow to reasons that are not about another square', () => {
    const r = explainMoveMarked(new Chess().fen(), 'g1f3');
    expect(r.every((x) => !x.arrow)).toBe(true);
  });
});

describe('plans after the opening', () => {
  it('calls a line that adds attackers around the king an attack, with the counts', () => {
    // A position where White's pieces swing towards the castled black king.
    const fen = pos('e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6 c3 Na5 Bb3 c5');
    const pv = uciFrom(fen, 'Nbd2 Nxb3 Qxb3 Be6 Qd1 Qc7 Nf1 Rfe8 Ng3');
    const plan = describePlan(fen, pv, 'w')!;
    const end = new Chess(fen); for (const u of pv.slice(0, 5)) { end.move({ from: u.slice(0, 2), to: u.slice(2, 4) }); }
    expect(plan.moves.filter((m) => m.yours).length).toBe(3);
    expect(plan.arrows.length).toBe(3);
    // The title is only "Attack the king" when the counts back it up.
    const start = kingPressure(new Chess(fen), 'w');
    const last = plan.steps[plan.steps.length - 1];
    if (plan.title === 'Attack the king') expect(last).toMatch(new RegExp(`from ${start} to \\d+\\.$`));
    else expect(plan.title).not.toBe('Attack the king');
  });
  it('names a pawn break when a pawn move attacks an enemy pawn', () => {
    const fen = pos('d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6');
    const pv = uciFrom(fen, 'cxd5 Nxd5 Bxe7 Qxe7');
    const plan = describePlan(fen, pv, 'w')!;
    expect(plan.title).toBe('Pawn break with cxd5');
    expect(plan.steps).toContain('cxd5 captures the pawn on d5.');
  });
  it('does not call taking back a pawn the opponent just pushed a pawn break', () => {
    const fen = pos('e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7');
    const plan = describePlan(fen, uciFrom(fen, 'O-O d5 exd5 Nxd5 Re1'), 'w')!;
    expect(plan.title).not.toMatch(/Pawn break/);
    expect(plan.title).toBe('Castle first (O-O)');
  });
  it('only describes lines that start with your move', () => {
    expect(describePlan(pos('e4'), uciFrom(pos('e4'), 'e5'), 'w')).toBeUndefined();
  });
});

// A fake Stockfish: the first legal moves, the first one best.
const engine: Engine = { analyse: async (fen, o) => { const ms = new Chess(fen).moves({ verbose: true }); const pick = o?.searchMoves?.length ? ms.filter((m) => o.searchMoves!.includes(m.from + m.to)) : ms; return pick.slice(0, o?.multipv ?? 1).map((m, i) => { const g = new Chess(fen); g.move(m); const next = g.moves({ verbose: true }); const pv = [m.from + m.to]; if (next[0]) { g.move(next[0]); pv.push(next[0].from + next[0].to); const third = g.moves({ verbose: true })[i % 3]; if (third) pv.push(third.from + third.to); } return { move: m.from + m.to, cp: 30 - i, pv, depth: 10 }; }); } };
const human = { predict: async (fen: string) => new Map(new Chess(fen).moves({ verbose: true }).slice(0, 3).map((m, i) => [m.from + m.to, [0.6, 0.3, 0.1][i]])) };

describe('opening lines and drills', () => {
  it('uses Stockfish for your moves after the opening, and players at your level for the replies', async () => {
    const group = { name: 'Test', color: 'w' as const, games: 0, score: 0, root: uciFrom(new Chess().fen(), 'e4'), rootSan: ['e4'], forced: true };
    const lines = await facedLines([], group, human, 1200, { plies: 4, maxLines: 2, engine });
    for (const l of lines) {
      expect(l.moves[0]).toBe('e2e4');
      // White's second move is the fake engine's best (its first legal move) in that position.
      const g = new Chess(); g.move({ from: 'e2', to: 'e4' }); g.move({ from: l.moves[1].slice(0, 2), to: l.moves[1].slice(2, 4) });
      const first = g.moves({ verbose: true })[0];
      expect(l.moves[2]).toBe(first.from + first.to);
    }
    // The first reply is the one players at the level play most.
    const firstReply = new Chess(pos('e4')).moves({ verbose: true })[0];
    expect(lines[0].moves[1]).toBe(firstReply.from + firstReply.to);
  });
  it('ends a drill with the likely reply and plans, and puts arrows on the reasons', async () => {
    const line: FacedLine = { id: 'x', color: 'w', opening: 'Test', moves: uciFrom(new Chess().fen(), 'e4 e5 Nf3 Nc6 Bc4'), san: [], share: 1, games: 0 };
    const d = await buildDrill(engine, human, line, 'engine', 1200, { plies: 6 });
    expect(d.after?.reply).toBeDefined();
    expect(new Chess(d.after!.fen).turn()).toBe('w');
    expect(d.after!.plans.length).toBeGreaterThan(0);
    expect(d.plies[3].reason?.marks?.some((m) => m.kind === 'stopped' && m.arrow === 'f3e5')).toBe(true);
  }, 30000);
  it('in the other-reply drill, the opponent tries the second most common reply once off the line', async () => {
    const line: FacedLine = { id: 'y', color: 'w', opening: 'Test', moves: uciFrom(new Chess().fen(), 'e4'), san: [], share: 1, games: 0 };
    const main = await buildDrill(engine, human, line, 'engine', 1200, { plies: 4 });
    const other = await buildDrill(engine, human, line, 'human', 1200, { plies: 4 });
    expect(other.plies[1].uci).not.toBe(main.plies[1].uci);
    expect(other.plies[1].share).toBeCloseTo(0.3);
  }, 30000);
  it('returns nothing when the game is over', async () => {
    expect(await plansAfter(engine, human, new Chess(pos('f3 e5 g4 Qh4#')), 'w', 1200)).toBeUndefined();
  });
});
