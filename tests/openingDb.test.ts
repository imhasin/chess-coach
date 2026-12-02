import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import raw from '../src/data/openings.json';
import { buildIndex, identify, searchOpenings, continuations, chooser, type RawOpening } from '../src/core/openingDb';
import { suggestOpenings, CANDIDATES, balance } from '../src/core/suggest';
import { facedLines } from '../src/core/train';
import type { Engine, HumanModel } from '../src/core/types';
import type { Game } from '../src/core/games';

const index = buildIndex(raw as RawOpening[]);
const uci = (san: string) => { const g = new Chess(); return san.split(' ').map((s) => { const m = g.move(s); return m.from + m.to + (m.promotion ?? ''); }); };

describe('opening database', () => {
  it('loads every line', () => {
    expect(index.entries.length).toBeGreaterThan(3500);
    expect(index.entries.length).toBe((raw as unknown[]).length);
  });
  it('names a game by its deepest known position', () => {
    const id = identify(index, uci('e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3'));
    expect(id?.entry.family).toBe('Italian Game');
    expect(id?.entry.name).toContain('Evans Gambit');
  });
  it('handles transpositions', () => {
    // 1.d4 Nf6 2.c4 e6 3.Nc3 Bb4 reached in a different order.
    expect(identify(index, uci('c4 e6 d4 Nf6 Nc3 Bb4'))?.entry.family).toBe('Nimzo-Indian Defense');
  });
  it('searches names without accents or apostrophes, and by moves', () => {
    expect(searchOpenings(index, 'grunfeld')[0].family).toBe('Grünfeld Defense');
    expect(searchOpenings(index, 'kings gambit')[0].family).toBe("King's Gambit");
    expect(searchOpenings(index, '1. e4 c6')[0].family).toBe('Caro-Kann Defense');
  });
  it('lists sub-variations and who chooses the line', () => {
    expect(continuations(index, uci('e4 c6')).length).toBeGreaterThan(20);
    expect(chooser(uci('e4 c6'))).toBe('b');
    expect(chooser(uci('e4 e5 Nf3 Nc6 Bc4'))).toBe('w');
  });
  it('rejects malformed rows', () => {
    const bad = buildIndex([['A00', 'x', 'e2e5'], ['A00', 'y', 'zz'], ['A00' as never, 'z'] as never, ['A00', 'Fine', 'e2e4']]);
    expect(bad.entries.map((e) => e.name)).toEqual(['Fine']);
  });
  it('every candidate is legal and named', () => {
    for (const c of CANDIDATES) expect(identify(index, uci(c.san))?.entry, c.san).toBeTruthy();
  });
});

// A flat engine and a human model that always likes the first legal move.
const flat: Engine = { analyse: async (fen, o) => { const g = new Chess(fen); return g.moves({ verbose: true }).slice(0, o?.multipv ?? 1).map((m) => ({ move: m.from + m.to, cp: 0, pv: [m.from + m.to], depth: 10 })); } };
const uniform: HumanModel = { predict: async (fen) => { const ms = new Chess(fen).moves({ verbose: true }); return new Map(ms.map((m) => [m.from + m.to + (m.promotion ?? ''), 1 / ms.length])); } };

describe('opening suggestions', () => {
  it('suggests openings with facts for both colours, skipping ones you already play', async () => {
    const game = (i: number, color: 'w' | 'b', moves: string, opening: string): Game => ({ id: `g${i}`, source: 'pgn', playedAt: i, color, result: 'win', rating: 1500, opponentRating: 1500, opponent: 'x', moves: uci(moves), opening } as unknown as Game);
    const games = [1, 2, 3].map((i) => game(i, 'b', 'e4 c6 d4 d5', 'Caro-Kann Defense'));
    let calls = 0;
    const out = await suggestOpenings([flat, flat], uniform, index, games, 1500, { onProgress: () => calls++ });
    expect(calls).toBeGreaterThan(10);
    expect(out.some((s) => s.color === 'w')).toBe(true);
    expect(out.some((s) => s.color === 'b')).toBe(true);
    expect(out.some((s) => s.name.startsWith('Caro-Kann'))).toBe(false);
    for (const s of out) {
      expect(s.reach).toBeGreaterThan(0); expect(s.reach).toBeLessThanOrEqual(1);
      expect(s.forYou).toBe(50);
      expect(s.trapChance).toBe(0);
    }
    expect(out.find((s) => s.color === 'b' && s.uci[0] === 'e2e4')?.current).toEqual({ label: 'against 1.e4', games: 3, score: 100 });
    expect(balance(50)).toBe('about equal');
  });
  it('drills a new opening from its defining line', async () => {
    const lines = await facedLines([], { name: 'Caro-Kann Defense', color: 'b', games: 0, score: 0, root: uci('e4 c6'), rootSan: ['e4', 'c6'], forced: true }, uniform, 1500, { maxLines: 3 });
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) { expect(l.moves.slice(0, 2)).toEqual(uci('e4 c6')); expect(l.moves.length).toBeGreaterThanOrEqual(8); }
  });
});
