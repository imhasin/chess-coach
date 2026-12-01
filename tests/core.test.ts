import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { detect, materialSwing, openingPrinciple } from '../src/core/detectors';
import { classify, winChance } from '../src/core/verdict';
import { validateComment, factPacket, templateComment } from '../src/core/explain';
import { parseInfo } from '../src/core/uciEngine';
import { fetchChessCom, fetchLichess, gameFromPgn, splitPgn, speedOf, type Fetcher } from '../src/core/games';
import { buildTree, blend, botOpeningWeights } from '../src/core/openings';
import { weaknesses, historyNote } from '../src/core/playerModel';
import { review, dueDrills, type Drill } from '../src/core/drills';
import { lossCap, posesTheme, sample } from '../src/core/bot';
import type { MoveAssessment } from '../src/core/types';

const pos = (s: string) => { const g = new Chess(); for (const m of s.split(' ')) g.move(m); return g.fen(); };
const uci = (fen: string, san: string) => { const m = new Chess(fen).move(san); return m.from + m.to + (m.promotion ?? ''); };
const line = (fen: string, sans: string, extra: object = {}) => {
  const g = new Chess(fen); const pv = sans.split(' ').map((s) => { const m = g.move(s); return m.from + m.to + (m.promotion ?? ''); });
  return { move: pv[0], pv, depth: 10, cp: 0, ...extra };
};

describe('detectors', () => {
  it('finds a hanging knight', () => {
    const fen = pos('e4 e5 Nf3 Nc6 Nc3 Nf6 d3 d6'); const after = new Chess(fen); after.move('Nxe5');
    const f = detect({ fenBefore: fen, moveUci: uci(fen, 'Nxe5'), reply: line(after.fen(), 'dxe5 h3'), best: line(fen, 'h3 h6') });
    expect(f.map((x) => x.concept)).toContain('hanging_piece');
    expect(f[0].text).toContain('knight on e5');
  });
  it('finds an allowed fork', () => {
    const fen = 'r3k3/8/8/3N4/8/8/8/4K2R b - - 0 30'; const after = new Chess(fen); after.move('Kd7');
    // White to move: Nb6+ forks king d7 and rook a8.
    const f = detect({ fenBefore: fen, moveUci: uci(fen, 'Kd7'), reply: line(after.fen(), 'Nb6+ Kc6 Nxa8 Kb5', { cp: 500 }), best: line(fen, 'Rb8 Kf2') });
    expect(f.map((x) => x.concept)).toContain('allowed_fork');
  });
  it('puts a missed mate first', () => {
    const fen = pos('e4 e5 Bc4 Nc6 Qh5 Nf6'); const after = new Chess(fen); after.move('d3');
    const f = detect({ fenBefore: fen, moveUci: uci(fen, 'd3'), reply: line(after.fen(), 'Nxh5 h3'), best: line(fen, 'Qxf7#', { mate: 1, cp: undefined }) });
    expect(f[0].concept).toBe('missed_mate');
  });
  it('says nothing tactical about an even trade', () => {
    const fen = pos('e4 d5');
    expect(materialSwing(fen, [uci(fen, 'exd5'), 'd8d5', 'b1c3'], 'w')).toBe(0);
  });
  it('flags an early queen move only while pieces are at home', () => {
    expect(openingPrinciple(pos('e4 e5'), uci(pos('e4 e5'), 'Qh5'), ['e4', 'e5'])).toMatch(/queen/);
    expect(openingPrinciple(pos('e4 e5'), uci(pos('e4 e5'), 'Nf3'), ['e4', 'e5'])).toBeNull();
  });
});

describe('verdict', () => {
  const base = { loss: 30, pLevel: 0.1, pTarget: 0.1, pPlayed: 0.1, isBest: false };
  it('covers each row of the coaching table', () => {
    expect(classify({ ...base, pLevel: 0.7 })).toBe('habit');
    expect(classify({ ...base, pTarget: 0.35 })).toBe('next_step');
    expect(classify(base)).toBe('hard');
    expect(classify({ ...base, loss: 3, pLevel: 0.5, pPlayed: 0.3 })).toBe('practical');
    expect(classify({ ...base, loss: 0, isBest: true })).toBe('great_find');
  });
  it('maps scores to winning chances', () => {
    expect(winChance({ cp: 0 })).toBeCloseTo(50);
    expect(winChance({ mate: 2 })).toBe(100);
    expect(winChance({ mate: -1 })).toBe(0);
    expect(winChance({ cp: 900 }) - winChance({ cp: 700 })).toBeLessThan(winChance({ cp: 100 }) - winChance({ cp: -100 }));
  });
  it('parses engine output and ignores bounds', () => {
    expect(parseInfo('info depth 9 multipv 3 score cp -19 nodes 4 pv g8h6 d2d3')).toMatchObject({ move: 'g8h6', cp: -19, multipv: 3 });
    expect(parseInfo('info depth 9 score cp 4 lowerbound pv e2e4')).toBeNull();
  });
});

const assessment = (): MoveAssessment => {
  const fenBefore = pos('e4 e5 Nf3 Nc6 Nc3 Nf6 d3 d6');
  return { fenBefore, fenAfter: '', moveUci: 'f3e5', moveSan: 'Nxe5', loss: 40, winBefore: 55, winAfter: 15, verdict: 'habit', severity: 'serious',
    bestUci: 'h2h3', bestSan: 'h3', betterSan: ['h3'], refutationSan: ['dxe5'], acceptable: ['h2h3'], pLevel: 0.8, pTarget: 0.9, pPlayed: 0.05,
    findings: [{ concept: 'hanging_piece', text: 'your knight on e5 can be won with dxe5' }], phase: 'opening', level: 1200 };
};

describe('validator', () => {
  const a = assessment(), p = factPacket(a);
  const check = (t: string) => validateComment(t, p, a.fenBefore);
  it('accepts the template', () => expect(check(templateComment(a)).ok).toBe(true));
  it('accepts a faithful rewrite', () => expect(check('Slow down: after Nxe5, dxe5 simply takes your knight on e5. h3 keeps everything safe.').ok).toBe(true));
  it('rejects an invented move', () => expect(check('Instead Bg5 was strong.').ok).toBe(false));
  it('rejects an invented square', () => expect(check('Watch the f7 square.').ok).toBe(false));
  it('rejects an invented tactic', () => expect(check('Nxe5 walks into a fork.').ok).toBe(false));
});

const PGN = `[Event "Live"]
[Site "x"]
[Date "2026.11.01"]
[White "Me"]
[Black "Them"]
[Result "0-1"]
[TimeControl "600+5"]
[WhiteElo "1210"]

1. e4 {[%clk 0:10:00]} e5 2. Qh5 Nc6 3. Bc4 g6 0-1`;

const respond = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => String(body) });

describe('import', () => {
  it('reads a PGN from your side', () => {
    expect(gameFromPgn(PGN, ['me'])).toMatchObject({ color: 'w', result: 'loss', timeClass: 'rapid', myRating: 1210 });
    expect(gameFromPgn(PGN, ['nobody'])).toBeNull();
    expect(gameFromPgn(PGN.replaceAll('0-1', '*'), ['me'])).toBeNull();
    expect(splitPgn(PGN + '\n\n' + PGN)).toHaveLength(2);
    expect(speedOf('60+0')).toBe('bullet');
  });
  it('reads Chess.com archives newest first, one at a time', async () => {
    let active = 0, peak = 0; const urls: string[] = [];
    const raw = (id: string, rules = 'chess') => ({ uuid: id, rules, pgn: PGN, end_time: 1, time_class: 'rapid', white: { username: 'Me', rating: 1200 }, black: { username: 'Them', rating: 1250 } });
    const fetcher: Fetcher = async (u) => {
      urls.push(u); peak = Math.max(peak, ++active); await Promise.resolve(); active--;
      if (u.endsWith('archives')) return respond({ archives: ['https://api.chess.com/pub/player/me/games/2026/10', 'https://api.chess.com/pub/player/me/games/2026/11'] });
      return respond({ games: u === 'https://api.chess.com/pub/player/me/games/2026/11' ? [raw('c'), raw('v', 'chess960')] : [raw('a'), raw('b')] });
    };
    const games = await fetchChessCom('me', 2, fetcher);
    expect(games.map((g) => g.id)).toEqual(['chesscom-c', 'chesscom-b']);
    expect(urls[1]).toBe('https://api.chess.com/pub/player/me/games/2026/11'); expect(peak).toBe(1);
  });
  it('reads Lichess NDJSON and skips unfinished games and variants', async () => {
    const raw = (id: string, status: string, variant = 'standard') => JSON.stringify({ id, status, variant, speed: 'blitz', createdAt: 5, pgn: PGN, players: { white: { user: { name: 'Me' }, rating: 1500 }, black: { user: { name: 'T' }, rating: 1400 } } });
    const games = await fetchLichess('me', 10, async () => respond([raw('a', 'mate'), raw('b', 'started'), raw('c', 'resign', 'atomic')].join('\n')));
    expect(games.map((g) => g.id)).toEqual(['lichess-a']);
  });
  it('explains rate limits', async () => {
    await expect(fetchLichess('me', 1, async () => respond('', 429))).rejects.toThrow(/slow down/);
  });
});

describe('openings and player model', () => {
  const g = gameFromPgn(PGN, ['me'])!;
  it('builds a tree and blends with population shares', () => {
    const tree = buildTree([g, { ...g, id: '2' }], 'w', g.playedAt);
    const start = [...tree.values()][0];
    expect(start.seen).toBe(2);
    const b = blend(start, new Map([['e2e4', 0.5], ['d2d4', 0.5]]), 2);
    expect(b.get('e2e4')).toBeCloseTo((2 + 1) / 4);
    expect(botOpeningWeights([tree]).size).toBe(tree.size);
  });
  it('needs three different games before naming a weakness', () => {
    const m = (gameId: string) => ({ ...assessment(), id: gameId, gameId, ply: 8, playedAt: Date.now() });
    const reports = ['1', '2', '3'].map((id) => ({ gameId: id, playedAt: Date.now(), movesChecked: 20, mistakes: [m(id)] }));
    expect(weaknesses(reports.slice(0, 2))).toHaveLength(0);
    expect(weaknesses(reports)[0]).toMatchObject({ concept: 'hanging_piece', games: 3 });
    expect(historyNote(reports, ['hanging_piece'])).toContain('3 times');
  });
  it('schedules reviews into the future', () => {
    const d: Drill = { id: 'x', kind: 'mistake', fen: '', answers: [], title: '', context: '', concepts: [], weight: 1 };
    const now = new Date('2026-11-28T00:00:00Z');
    expect(dueDrills([d], {}, now)).toHaveLength(1);
    const s = review({}, 'x', 'good', now);
    expect(+new Date(s.x.due)).toBeGreaterThan(+now);
    expect(dueDrills([d], s, now)).toHaveLength(0);
  });
});

describe('sparring bot', () => {
  it('allows bigger errors at lower levels', () => expect(lossCap(700)).toBeGreaterThan(lossCap(2000)));
  it('recognises a move that creates a threat', () => {
    const fen = pos('e4 e5 Nf3 d6 Bc4 Nc6');
    expect(posesTheme(pos('e4 e5 Qh5 Nc6'), 'f1c4', 'allowed_mate')).toBe(1);
    expect(posesTheme(fen, 'a2a3', 'allowed_mate')).toBe(0);
  });
  it('samples by weight', () => expect(sample([{ item: 'a', weight: 0 }, { item: 'b', weight: 1 }], () => 0.5)).toBe('b'));
});

import { exportLinks } from '../src/core/games';
describe('export links', () => {
  it('covers the last three months across a year boundary', () => {
    const l = exportLinks('chesscom', 'Me', 50, new Date('2027-01-31T00:00:00Z'));
    expect(l.map((x) => x.label)).toEqual(['Download 2027-01', 'Download 2026-12', 'Download 2026-11']);
    expect(l[0].url).toBe('https://api.chess.com/pub/player/me/games/2027/01/pgn');
  });
});

import { fetchChessCom as fetchCC, openingName } from '../src/core/games';
import { analyseMany, chooseLevel, openingSummary, typicalRating, MAX_FAILURES_IN_A_ROW } from '../src/core/pipeline';

describe('bulk import and coach setup', () => {
  const base = gameFromPgn(PGN, ['me'])!;
  it('names opening families from Chess.com and Lichess headers', () => {
    expect(openingName({ ECOUrl: 'https://www.chess.com/openings/Sicilian-Defense-Open-Najdorf-Variation-6.Bg5' })).toBe('Sicilian Defense');
    expect(openingName({ ECOUrl: 'https://www.chess.com/openings/Ruy-Lopez-3...a6' })).toBe('Ruy Lopez');
    expect(openingName({ Opening: 'French Defense: Advance Variation' })).toBe('French Defense');
    expect(openingName({})).toBeUndefined();
    expect(speedOf('1/86400')).toBe('daily');
  });
  const raw = (i: number, time_class: string) => ({ uuid: `${i}`, rules: 'chess', pgn: PGN, time_class, end_time: i, white: { username: 'Me', rating: 900 }, black: { username: 'T', rating: 900 } });
  const reply = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body, text: async () => '' });
  it('filters by speed, waits out a rate limit, and keeps games if a later month fails', async () => {
    let limited = false; const waits: number[] = []; let warning = '';
    const games = await fetchCC('me', 50, async (u) => {
      if (u.endsWith('archives')) return reply({ archives: ['https://api.chess.com/pub/player/me/games/2026/09', 'https://api.chess.com/pub/player/me/games/2026/10', 'https://api.chess.com/pub/player/me/games/2026/11'] });
      if (u.endsWith('11') && !limited) { limited = true; return reply({}, 429); }
      if (u.endsWith('09')) return reply({}, 500);
      const n = u.endsWith('11') ? 100 : 0;
      return reply({ games: [raw(n + 1, 'rapid'), raw(n + 2, 'bullet')] });
    }, { timeClasses: ['rapid'], sleep: async (ms: number) => { if (ms) waits.push(ms); }, onWarning: (w: string) => { warning = w; } });
    expect(games.map((g) => g.id)).toEqual(['chesscom-101', 'chesscom-1']);
    expect(waits).toEqual([60000]);
    expect(warning).toContain('Kept 2 games');
  });
  it('takes the median rating of the most played speed', () => {
    const g = (myRating: number, timeClass: string) => ({ ...base, myRating, timeClass });
    expect(typicalRating([g(800, 'rapid'), g(900, 'rapid'), g(1000, 'rapid'), g(1900, 'blitz')])).toEqual({ rating: 900, speed: 'rapid' });
    expect(typicalRating([])).toBeUndefined();
  });
  it('keeps the fitted level near the rating', () => {
    expect(chooseLevel(1200, 900, 2000)).toBe(1300);
    expect(chooseLevel(1200, 1500, 600)).toBe(1400);
    expect(chooseLevel(1200, 874)).toBe(850);
    expect(chooseLevel(1200, undefined, 1600)).toBe(1600);
    expect(chooseLevel(1200)).toBe(1200);
    expect(chooseLevel(1200, 150)).toBe(600);
  });
  it('summarises openings by colour', () => {
    const g = (opening: string, result: 'win' | 'loss' | 'draw') => ({ ...base, opening, result });
    expect(openingSummary([g('A', 'win'), g('A', 'draw'), g('B', 'loss')], 'w')).toEqual([{ name: 'A', games: 2, score: 75 }, { name: 'B', games: 1, score: 0 }]);
    expect(openingSummary([g('A', 'win')], 'b')).toEqual([]);
  });
  it('gives up when the engine keeps failing', async () => {
    const broken = { analyse: async () => { throw new Error('boom'); } };
    const games = Array.from({ length: 20 }, (_, i) => ({ ...base, id: `${i}` }));
    const r = await analyseMany([broken], { predict: async () => new Map() }, games, { level: 1200, onReport: () => {} });
    expect(r).toMatchObject({ failed: MAX_FAILURES_IN_A_ROW, done: 0, gaveUp: true, lastError: 'boom' });
  });
});

describe('lichess opening names', () => {
  it('asks Lichess for opening headers', async () => {
    let url = '';
    await fetchLichess('me', 5, async (u) => { url = u; return { ok: true, status: 200, json: async () => ({}), text: async () => '' }; });
    expect(url).toContain('opening=true');
    expect(exportLinks('lichess', 'me', 5, new Date())[0].url).toContain('opening=true');
  });
});

import { validateReview } from '../src/core/explain';
describe('game summary fact check', () => {
  const fen = pos('e4 e5 Nf3 Nc6');
  const moments = [{ fenBefore: fen, your_move: 'Bc4', better: ['Bb5'], facts: ['the bishop on c4 can be hit by d5'] }];
  it('accepts moves and squares from the key moments', () => expect(validateReview('Bb5 was better than Bc4; watch c4.', moments, 100).ok).toBe(true));
  it('rejects a move that is not in the analysis', () => expect(validateReview('Play Qh5 and win the knight on c6.', moments, 100).ok).toBe(false));
});

import { fitGames } from '../src/core/pipeline';
describe('live-test fixes', () => {
  it('cuts move text out of Chess.com opening names', () => {
    expect(openingName({ ECOUrl: 'https://www.chess.com/openings/Owens-Defense...3.Bd3-g6' })).toBe('Owens Defense');
    expect(openingName({ ECOUrl: 'https://www.chess.com/openings/Queens-Pawn-Opening-2.Nf3' })).toBe('Queens Pawn Opening');
  });
  it('leaves bullet and daily games out of the level fit', () => {
    const g = gameFromPgn(PGN, ['me'])!;
    expect(fitGames(['bullet', 'daily', 'rapid', 'blitz'].map((timeClass) => ({ ...g, timeClass }))).map((x) => x.timeClass)).toEqual(['rapid', 'blitz']);
  });
});


describe('import filters and clocks', () => {
  const reply = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body, text: async () => (typeof body === 'string' ? body : '') });
  const rawCC = (i: number, rating: number) => ({ uuid: `${i}`, rules: 'chess', pgn: PGN, time_class: 'rapid', end_time: i, white: { username: 'Me', rating }, black: { username: 'T', rating: 1500 } });
  it('keeps only Chess.com games inside a rating range, scanning older months', async () => {
    const games = await fetchCC('me', 2, async (u) => {
      if (u.endsWith('archives')) return reply({ archives: ['https://api.chess.com/pub/player/me/games/2026/10', 'https://api.chess.com/pub/player/me/games/2026/11'] });
      return u.endsWith('11') ? reply({ games: [rawCC(10, 1700), rawCC(11, 1650)] }) : reply({ games: [rawCC(1, 1520), rawCC(2, 1490), rawCC(3, 1600)] });
    }, { minRating: 1500, maxRating: 1600 });
    expect(games.map((g) => g.myRating)).toEqual([1600, 1520]);
  });
  it('streams Lichess games and filters by rating without asking for a fixed max', async () => {
    let url = '';
    const line = (id: string, rating: number) => JSON.stringify({ id, status: 'mate', variant: 'standard', speed: 'correspondence', createdAt: 5, pgn: PGN, clock: { initial: 600, increment: 5 }, players: { white: { user: { name: 'Me' }, rating }, black: { user: { name: 'T' }, rating: 1500 } } });
    const games = await fetchLichess('me', 5, async (u) => { url = u; return reply([line('a', 1450), line('b', 1550), line('c', 1580)].join('\n')); }, { minRating: 1500, maxRating: 1600, timeClasses: ['daily'] });
    expect(games.map((g) => g.id)).toEqual(['lichess-b', 'lichess-c']);
    expect(games[0]).toMatchObject({ timeClass: 'daily', base: 600, increment: 5, url: 'https://lichess.org/b' });
    expect(url).not.toContain('max=');
    expect(url).toContain('perfType=correspondence');
  });
  it('reads clock times from PGN comments', () => {
    const g = gameFromPgn('[White "me"]\n[Black "x"]\n[Result "1-0"]\n[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:01.5]} e5 {[%clk 0:02:59]} 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0', ['me'])!;
    expect(g.clocks?.slice(0, 3)).toEqual([181.5, 179, null]);
    expect(g).toMatchObject({ base: 180, increment: 2 });
    expect(g.moves).toHaveLength(7);
  });
});

import { safeGameUrl } from '../src/core/games';
describe('game links', () => {
  it('keeps only https links to Chess.com and Lichess', () => {
    expect(safeGameUrl('https://www.chess.com/game/live/1')).toBe('https://www.chess.com/game/live/1');
    expect(safeGameUrl('https://lichess.org/abc')).toBe('https://lichess.org/abc');
    expect(safeGameUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeGameUrl('https://evil.example/lichess.org')).toBeUndefined();
    expect(safeGameUrl('http://lichess.org/abc')).toBeUndefined();
  });
});

import { validateBackup } from '../src/core/backup';
describe('backup restore', () => {
  it('accepts a real backup and drops unknown fields', () => {
    const ok = validateBackup({ settings: { level: 1200, evil: { x: 1 } }, games: [{ id: 'a', moves: ['e2e4'] }], reports: [], extra: 1 });
    expect(ok).toMatchObject({ settings: { level: 1200 }, games: [{ id: 'a' }] });
    expect(ok).not.toHaveProperty('extra');
    expect((ok!.settings as any).evil).toBeUndefined();
  });
  it('rejects things that are not backups', () => {
    expect(validateBackup(null)).toBeNull();
    expect(validateBackup({ settings: {}, games: [{ id: 1, moves: [] }] })).toBeNull();
    expect(validateBackup({ settings: {}, games: [{ id: 'a', moves: ['<script>'] }] })).toBeNull();
  });
});

describe('chess.com archive links', () => {
  it('ignores archive links that point anywhere else', async () => {
    const urls: string[] = [];
    const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
    await fetchChessCom('me', 5, async (u) => { urls.push(u); return u.endsWith('archives') ? reply({ archives: ['https://evil.example/x', 'https://api.chess.com/pub/player/me/games/2026/11'] }) : reply({ games: [] }); });
    expect(urls).toEqual(['https://api.chess.com/pub/player/me/games/archives', 'https://api.chess.com/pub/player/me/games/2026/11']);
  });
});
