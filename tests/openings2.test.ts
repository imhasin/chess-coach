import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { explainMove, evalPhrase } from '../src/core/why';
import { facedLines, buildDrill, type OpeningGroup } from '../src/core/train';
import type { Game } from '../src/core/games';
import type { Engine, EngineLine } from '../src/core/types';

const pos = (s: string) => { const g = new Chess(); if (s) for (const m of s.split(' ')) g.move(m); return g.fen(); };

describe('move explanations', () => {
  it('names development, centre and open lines', () => {
    expect(explainMove(pos(''), 'e2e4')).toEqual(['Puts a pawn in the centre on e4, where it controls d5 and f5.', 'Opens a line for the queen on d1 and the bishop on f1.']);
    expect(explainMove(pos('e4 e5'), 'g1f3')).toEqual(['Threatens to win the pawn on e5.', 'Develops the knight towards the centre, where it controls d4 and e5.']);
    expect(explainMove(pos('d4 Nf6 c4 e6 Nc3'), 'f8b4')).toContain('Pins the knight on c3 to the king behind it, so it cannot move.');
    expect(explainMove(pos('d4 d5 c4 e6 Nc3 Nf6'), 'c1g5')).toContain('Pins the knight on f6 to the queen behind it.');
    expect(explainMove(pos('e4 e5 Nf3 Nc6'), 'f1c4')).toContain('Aims at f7, a weak square that only the king defends.');
    expect(explainMove(pos('e4 e5 Nf3 Nc6'), 'f1c4').join(' ')).not.toMatch(/Pins the pawn/);
  });
  it('names captures, recaptures, checks and castling', () => {
    expect(explainMove(pos('e4 d5'), 'e4d5')).toContain('Captures the pawn on d5.');
    expect(explainMove(pos('e4 d5 exd5'), 'd8d5', { uci: 'e4d5', captured: true })).toContain('Recaptures the pawn on d5.');
    expect(explainMove(pos('e4 c5 Nf3 d6 d4'), 'c5d4', { uci: 'd2d4', captured: false })).toContain('Captures the pawn on d4.');
    expect(explainMove(pos('e4 e5 Nf3 Nc6 Bc4 Nf6 O-O'), 'f6e4').join(' ')).toMatch(/Captures the pawn on e4/);
    expect(explainMove(pos('e4 e5 Nf3 Nc6 Bc4 Bc5'), 'e1g1')[0]).toMatch(/^Castles kingside/);
    expect(explainMove(pos('e4 e5 Nf3 Nf6 Bc4 Nc6 d3'), 'f8c5')).toContain('Clears the way to castle kingside, so the king can get to safety next.');
  });
  it('notices a mate threat', () => expect(explainMove(pos('e4 e5 Bc4 Nc6'), 'd1h5').join(' ')).toMatch(/Threatens checkmate with Qxf7#/));
  it('describes the evaluation from your side', () => { expect(evalPhrase(50)).toBe('The position is about equal.'); expect(evalPhrase(75)).toBe('You are clearly better.'); });
});

const line = (move: string, cp: number): EngineLine => ({ move, cp, pv: [move], depth: 10 });
const engine: Engine = { analyse: async (fen, o) => {
  const ms = new Chess(fen).moves({ verbose: true });
  const pick = o?.searchMoves?.length ? ms.filter((m) => o.searchMoves!.includes(m.from + m.to)) : ms;
  return pick.slice(0, o?.multipv ?? 1).map((m, i) => line(m.from + m.to + (m.promotion ?? ''), 40 - i * 60));
} };
const human = { predict: async (fen: string) => new Map(new Chess(fen).moves({ verbose: true }).slice(0, 3).map((m, i) => [m.from + m.to, [0.6, 0.3, 0.1][i]])) };

describe('lines you face', () => {
  const g = (id: string, moves: string[]): Game => ({ id, source: 'chesscom', playedAt: 1, color: 'w', result: 'win', timeClass: 'blitz', opponent: 'x', opening: 'Sicilian Defense', moves });
  const games = [g('1', ['e2e4', 'c7c5', 'g1f3', 'd7d6']), g('2', ['e2e4', 'c7c5', 'g1f3', 'd7d6']), g('3', ['e2e4', 'c7c5', 'g1f3', 'b8c6'])];
  const group: OpeningGroup = { name: 'Sicilian Defense', color: 'w', games: 3, score: 50, root: ['e2e4', 'c7c5', 'g1f3'], rootSan: [] };
  it('ranks the replies you meet, starting from move 1', async () => {
    const ls = await facedLines(games, group, human, 1200, { plies: 4, minShare: 0.05 });
    expect(ls[0].moves.slice(0, 3)).toEqual(['e2e4', 'c7c5', 'g1f3']);
    expect(ls[0].moves[3]).toBe('d7d6');
    expect(ls[0].games).toBe(2);
    expect(ls.find((l) => l.moves[3] === 'b8c6')?.games).toBe(1);
    expect(ls[0].share).toBeGreaterThan(ls[1].share);
    expect(ls.reduce((s, l) => s + l.share, 0)).toBeLessThanOrEqual(1.0001);
  });
  it('drills from move 1 with a reason for every move', async () => {
    const [first] = await facedLines(games, group, human, 1200, { plies: 4 });
    for (const kind of ['engine', 'human'] as const) {
      const d = await buildDrill(engine, human, first, kind, 1200, { plies: 8 });
      expect(d.plies.length).toBeGreaterThanOrEqual(8);
      expect(d.plies[d.plies.length - 1].yours).toBe(true);
      expect(d.plies[1].uci).toBe('c7c5');
      expect(d.plies.every((p) => p.why.length > 0)).toBe(true);
      expect(d.plies.filter((p) => p.yours).every((p) => p.accepted.includes(p.uci))).toBe(true);
    }
  });
});
