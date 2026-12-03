import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import raw from '../src/data/openings.json';
import { stopsThreat } from '../src/core/why';
import { planSentence, spokenReason, buildDrill, type DrillPly, type FacedLine } from '../src/core/train';
import { buildIndex, type RawOpening } from '../src/core/openingDb';
import type { Engine } from '../src/core/types';

const pos = (san: string) => { const g = new Chess(); for (const m of san.split(' ').filter(Boolean)) g.move(m); return g.fen(); };
const uci = (san: string) => { const g = new Chess(); return san.split(' ').map((s) => { const m = g.move(s); return m.from + m.to; }); };

describe('reasoning behind moves', () => {
  it('notices when a move deals with a threat', () => {
    // After 1.e4 e5 2.Nf3, Black's e5 pawn is attacked; ...Nc6 defends it.
    expect(stopsThreat(pos('e4 e5 Nf3'), 'b8c6')).toBe('It deals with the threat of Nxe5, which would have won the pawn on e5.');
    expect(stopsThreat(pos('e4 e5 Nf3'), 'a7a6')).toBeUndefined();
    // 1.e4 e5 2.Bc4 Nc6 3.Qh5 threatens Qxf7#; ...g6 stops it.
    expect(stopsThreat(pos('e4 e5 Bc4 Nc6 Qh5'), 'g7g6')).toBe('It stops the threat of Qxf7#, which was checkmate.');
  });
  it('describes the plan from the engine line', () => {
    const after = pos('e4 e5');
    // White just played... here the mover is Black (e5); the line continues Nf3 Nc6 Bc4 Bc5.
    expect(planSentence(after, uci('e4 e5 Nf3 Nc6 Bc4 Bc5').slice(2), false)).toBe("Their plan in Stockfish's main line: next Nc6 (protects the pawn on e5), then Bc5.");
    expect(planSentence(after, [], true)).toBeUndefined();
  });
  it('speaks the reasoning, not the numbers', () => {
    const p: DrillPly = { uci: 'g1f3', san: 'Nf3', yours: true, accepted: [], bestSan: 'Nf3', loss: 0, why: [], reason: { idea: ['Develops the knight.'], plan: 'The plan: next d4.', warn: 'Careful: Bc4 is worse.', info: ['55% of players play this.', 'The position is about equal.'], name: 'Italian Game' } };
    expect(spokenReason(p, 'Good. ')).toBe('Good. Nf3. This is the Italian Game. Develops the knight. Careful: Bc4 is worse. The plan: next d4.');
  });
  it('names the opening and groups reasons in a built drill', async () => {
    const engine: Engine = { analyse: async (fen, o) => { const ms = new Chess(fen).moves({ verbose: true }); const pick = o?.searchMoves?.length ? ms.filter((m) => o.searchMoves!.includes(m.from + m.to)) : ms; return pick.slice(0, o?.multipv ?? 1).map((m, i) => { const g = new Chess(fen); g.move(m); const next = g.moves({ verbose: true })[0]; return { move: m.from + m.to, cp: 30 - i * 80, pv: [m.from + m.to, ...(next ? [next.from + next.to] : [])], depth: 10 }; }); } };
    const human = { predict: async (fen: string) => new Map(new Chess(fen).moves({ verbose: true }).slice(0, 2).map((m, i) => [m.from + m.to, [0.7, 0.3][i]])) };
    const line: FacedLine = { id: 'x', color: 'w', opening: 'Italian Game', moves: uci('e4 e5 Nf3 Nc6 Bc4'), san: [], share: 1, games: 0, seen: 0 } as unknown as FacedLine;
    const d = await buildDrill(engine, human, line, 'engine', 1200, { plies: 6, names: buildIndex(raw as RawOpening[]) });
    expect(d.plies[4].reason?.name).toBe('Italian Game');
    expect(d.plies.every((p) => p.reason && p.reason.info.length > 0)).toBe(true);
    expect(d.plies[3].reason?.stops).toMatch(/Nxe5/);
  }, 30000);
});

import { refutation } from '../src/core/why';
describe('why a move is wrong', () => {
  it('names the punishing reply and what it does', () => {
    // 1.e4 e5 2.Nf3 f6?? 3.Nxe5: captures the pawn on e5.
    expect(refutation(pos('e4 e5 Nf3 f6'), { move: 'f3e5' }, 'f6')).toBe('After f6, your opponent has Nxe5: it captures the pawn on e5.');
    expect(refutation(pos('e4 e5 Bc4 Nc6 Qh5 Nf6'), { move: 'h5f7', mate: 1 }, 'Nf6')).toBe('After Nf6, Qxf7# starts a forced checkmate.');
    expect(refutation(pos('e4 e5 Nf3 Nc6'), { move: 'b1c3' }, 'Nc6')).toMatch(/not the move to learn here: Stockfish's answer would be Nc3/);
    expect(refutation(pos('e4'), undefined, 'a6')).toBe('a6 is not the move here.');
  });
});
