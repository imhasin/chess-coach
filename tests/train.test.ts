import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { acceptedMoves, teachMove, openingGroups, buildOpeningLines, puzzleList, hasClearBest } from '../src/core/train';
import { moveAccuracy, analysed, overview, phaseStats, errorTiming, conversion, timePressure, vsOpponents, highlights, accuracyHistory } from '../src/core/stats';
import type { Game } from '../src/core/games';
import type { GameReport } from '../src/core/analysis';
import type { Engine, EngineLine } from '../src/core/types';

const line = (move: string, cp: number): EngineLine => ({ move, cp, pv: [move], depth: 10 });
const game = (id: string, over: Partial<Game> = {}): Game => ({ id, source: 'chesscom', playedAt: Number(id.replace(/\D/g, '')) || 1, color: 'w', result: 'win', timeClass: 'blitz', opponent: 'x', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6'], ...over });
const report = (gameId: string, losses: number[], over: Partial<GameReport> = {}): GameReport => ({
  gameId, playedAt: 1, mistakes: [], movesChecked: losses.length, v: 2, losses, myPlies: losses.map((_, i) => i * 2),
  phases: losses.map((_, i) => (i < 2 ? 'o' : i < 4 ? 'm' : 'e')).join(''), evals: Array(losses.length * 2 + 1).fill(50), ...over,
});

describe('drill modes', () => {
  const lines = [line('e2e4', 30), line('d2d4', 25), line('g1f3', -5), line('a2a3', -200)];
  it('engine mode only accepts near-best moves; human mode accepts sound ones', () => {
    expect(acceptedMoves(lines, 'engine')).toEqual(['e2e4', 'd2d4']);
    expect(acceptedMoves(lines, 'human')).toEqual(['e2e4', 'd2d4', 'g1f3']);
  });
  it('human mode teaches the sound move humans prefer', () => {
    const natural = new Map([['g1f3', 0.6], ['e2e4', 0.3], ['a2a3', 0.9]]);
    expect(teachMove(lines, 'human', natural)).toBe('g1f3');
    expect(teachMove(lines, 'engine', natural)).toBe('e2e4');
  });
  it('a puzzle continues only while one move is clearly best', () => {
    expect(hasClearBest([line('a', 300), line('b', 0)])).toBe(true);
    expect(hasClearBest([line('a', 30), line('b', 20)])).toBe(false);
  });
});

describe('opening drills', () => {
  const games = [game('g1'), game('g2', { moves: ['e2e4', 'e7e5', 'g1f3', 'g8f6'] }), game('g3'), game('g4', { color: 'b' })].map((g) => ({ ...g, opening: 'Italian Game' }));
  it('groups by opening and colour and finds the shared start', () => {
    const [w] = openingGroups(games);
    expect(w).toMatchObject({ name: 'Italian Game', color: 'w', games: 3, root: ['e2e4', 'e7e5', 'g1f3', 'b8c6'] });
  });
  it('builds human lines from likely replies and engine lines from best moves', async () => {
    const engine: Engine = { analyse: async (fen) => { const ms = new Chess(fen).moves({ verbose: true }).slice(0, 2); return ms.map((m, i) => line(m.from + m.to + (m.promotion ?? ''), 50 - i * 5)); } };
    const human = { predict: async (fen: string) => { const ms = new Chess(fen).moves({ verbose: true }); return new Map(ms.slice(0, 3).map((m, i) => [m.from + m.to, [0.6, 0.3, 0.1][i]])); } };
    const group = { name: 'Test', color: 'w' as const, games: 3, score: 50, root: ['e2e4', 'e7e5'], rootSan: ['e4', 'e5'] };
    const lines = await buildOpeningLines(engine, human, group, { level: 1200, mode: 'engine', plies: 4, humanLines: 2, engineLines: 2 });
    const human2 = lines.filter((l) => l.kind === 'human');
    expect(human2).toHaveLength(2);
    expect(human2[0].probability).toBeGreaterThan(human2[1].probability);
    expect(human2.every((l) => l.moves.length === 6 && l.start === 2)).toBe(true);
    expect(lines.filter((l) => l.kind === 'engine').length).toBeGreaterThan(0);
  });
});

describe('statistics', () => {
  const games = [game('g1', { myRating: 1500, opponentRating: 1700, base: 180, clocks: [170, 170, 20, 20, 10, 10, 5, 5] }), game('g2', { result: 'loss', myRating: 1500, opponentRating: 1450 }), game('g3', { result: 'draw' })];
  const reports = [report('g1', [0, 0, 30, 0]), report('g2', [0, 12, 0, 0, 25, 0], { evals: [50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 10] }), report('g3', [0, 0], { v: undefined })];
  const list = analysed(games, reports);
  it('uses only reports with per-move data', () => expect(list.map((a) => a.game.id)).toEqual(['g1', 'g2']));
  it('applies the Lichess accuracy curve', () => { expect(moveAccuracy(0)).toBeCloseTo(100, 0); expect(moveAccuracy(20)).toBeLessThan(50); });
  it('summarises results, accuracy and errors', () => {
    const o = overview(list);
    expect(o).toMatchObject({ games: 2, win: 1, loss: 1, score: 50 });
    expect(o.blundersPerGame).toBe(1);
    expect(o.mistakesPerGame).toBe(0.5);
  });
  it('splits by phase and move number', () => {
    expect(phaseStats(list).map((p) => p.moves)).toEqual([4, 4, 2]);
    expect(errorTiming(list)[0]).toMatchObject({ moves: 10, per100: 30 });
  });
  it('detects losing positions that were saved or not', () => expect(conversion(list)).toMatchObject({ losingGames: 1, saved: 0 }));
  it('separates moves made with a low clock', () => {
    const t = timePressure(list);
    expect(t.low.moves).toBe(2);
    expect(t.calm.moves).toBe(2);
  });
  it('scores against weaker and stronger opponents', () => {
    const b = vsOpponents(games);
    expect(b[2]).toMatchObject({ games: 1, score: 100 });
    expect(b[1]).toMatchObject({ games: 1, score: 0 });
  });
  it('finds highlights and a rolling accuracy', () => {
    expect(highlights(games)).toMatchObject({ longestWinStreak: 1 });
    expect(highlights(games).bestWin?.id).toBe('g1');
    expect(accuracyHistory(list)).toHaveLength(2);
  });
});

describe('puzzle list', () => {
  it('puts avoidable recent mistakes first', () => {
    const m = (id: string, verdict: 'habit' | 'hard', playedAt: number) => ({ id, verdict, playedAt, loss: 30, findings: [{ concept: 'hanging_piece' as const, text: '' }] } as any);
    const list = puzzleList([m('a', 'hard', 1e12), m('b', 'habit', 1e12)], 1e12);
    expect(list[0].id).toBe('p:b');
  });
});
