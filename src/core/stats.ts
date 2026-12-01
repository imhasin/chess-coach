import { REPORT_VERSION, type GameReport } from './analysis';
import type { Game } from './games';
import type { Concept } from './types';

/**
 * Lichess's per-move accuracy formula: winning chances lost (0-100) to a 0-100 score.
 * Game accuracy here is the plain mean of move accuracies, a simplification of
 * Lichess's weighted version, so numbers are comparable between your own games only.
 */
export const moveAccuracy = (loss: number) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, loss)) - 3.1669));

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const points = (r: Game['result']) => (r === 'win' ? 1 : r === 'draw' ? 0.5 : 0);
const pct = (num: number, den: number) => (den ? Math.round((100 * num) / den) : NaN);

export const BLUNDER = 20, MISTAKE = 10, INACCURACY = 5;
export type Phase = 'o' | 'm' | 'e';
export const PHASE_NAME: Record<Phase, string> = { o: 'Opening', m: 'Middlegame', e: 'Endgame' };

export interface Analysed { game: Game; report: GameReport }

/** Your imported games that have per-move analysis, oldest first. */
export function analysed(games: Game[], reports: GameReport[]): Analysed[] {
  const byId = new Map(reports.filter((r) => (r.v ?? 0) >= REPORT_VERSION && r.losses).map((r) => [r.gameId, r]));
  return games.filter((g) => g.source !== 'coach' && byId.has(g.id)).map((game) => ({ game, report: byId.get(game.id)! }))
    .sort((a, b) => a.game.playedAt - b.game.playedAt);
}

export const gameAccuracy = (r: GameReport) => mean((r.losses ?? []).map(moveAccuracy));

export interface Record3 { games: number; win: number; draw: number; loss: number; score: number }
export function record(games: Game[]): Record3 {
  const win = games.filter((g) => g.result === 'win').length, draw = games.filter((g) => g.result === 'draw').length;
  return { games: games.length, win, draw, loss: games.length - win - draw, score: pct(games.reduce((s, g) => s + points(g.result), 0), games.length) };
}

export interface Overview extends Record3 {
  accuracy: number; blundersPerGame: number; mistakesPerGame: number; inaccuraciesPerGame: number; movesPerGame: number;
}
export function overview(list: Analysed[]): Overview {
  const losses = list.flatMap((a) => a.report.losses!);
  const per = (min: number, max: number) => losses.filter((l) => l >= min && l < max).length / (list.length || 1);
  return {
    ...record(list.map((a) => a.game)),
    accuracy: mean(list.map((a) => gameAccuracy(a.report))),
    blundersPerGame: per(BLUNDER, Infinity), mistakesPerGame: per(MISTAKE, BLUNDER), inaccuraciesPerGame: per(INACCURACY, MISTAKE),
    movesPerGame: losses.length / (list.length || 1),
  };
}

/** Accuracy and error rate in each phase of the game. */
export function phaseStats(list: Analysed[]) {
  return (['o', 'm', 'e'] as Phase[]).map((p) => {
    const ls = list.flatMap((a) => a.report.losses!.filter((_, i) => a.report.phases![i] === p));
    return { phase: p, name: PHASE_NAME[p], moves: ls.length, accuracy: mean(ls.map(moveAccuracy)), errorsPer100: pct(ls.filter((l) => l >= MISTAKE).length, ls.length) };
  });
}

/** Mistakes and blunders per 100 of your moves, by move number. */
export function errorTiming(list: Analysed[]) {
  const buckets = [[1, 10], [11, 20], [21, 30], [31, 40], [41, 999]] as const;
  return buckets.map(([lo, hi]) => {
    let moves = 0, errors = 0;
    for (const { report } of list) report.myPlies!.forEach((ply, i) => {
      const n = Math.floor(ply / 2) + 1;
      if (n >= lo && n <= hi) { moves++; if (report.losses![i] >= MISTAKE) errors++; }
    });
    return { label: hi > 100 ? `${lo}+` : `${lo}-${hi}`, moves, per100: pct(errors, moves) };
  });
}

/** How often you win from winning positions, and save bad ones. */
export function conversion(list: Analysed[]) {
  const mine = (a: Analysed) => a.report.evals!.map((w) => (a.game.color === 'w' ? w : 100 - w));
  // Ignore the first moves, where swings are rare and evaluations noisy.
  const winning = list.filter((a) => mine(a).slice(10).some((w) => w >= 80));
  const losing = list.filter((a) => mine(a).slice(10).some((w) => w <= 20));
  return {
    winningGames: winning.length, converted: pct(winning.filter((a) => a.game.result === 'win').length, winning.length),
    losingGames: losing.length, saved: pct(losing.filter((a) => a.game.result !== 'loss').length, losing.length),
  };
}

/** Accuracy with plenty of time versus when your clock is low. */
export function timePressure(list: Analysed[]) {
  const calm: number[] = [], low: number[] = [];
  for (const { game, report } of list) {
    if (!game.clocks || !game.base) continue;
    const limit = Math.max(30, game.base * 0.1);
    report.myPlies!.forEach((ply, i) => {
      // The clock reading before this move is the one after your previous move.
      const before = ply >= 2 ? game.clocks![ply - 2] : game.base!;
      if (before === null || before === undefined) return;
      (before < limit ? low : calm).push(report.losses![i]);
    });
  }
  const summary = (ls: number[]) => ({ moves: ls.length, accuracy: mean(ls.map(moveAccuracy)), blundersPer100: pct(ls.filter((l) => l >= BLUNDER).length, ls.length) });
  return { calm: summary(calm), low: summary(low) };
}

export interface Bucket { label: string; games: number; score: number }
/** Results against weaker, similar and stronger opponents (100-point bands). */
export function vsOpponents(games: Game[]): Bucket[] {
  const rated = games.filter((g) => g.myRating && g.opponentRating && g.source !== 'coach');
  const band = (lo: number, hi: number) => rated.filter((g) => { const d = g.opponentRating! - g.myRating!; return d >= lo && d < hi; });
  return [
    { label: 'Weaker (100+ below)', list: band(-Infinity, -100) },
    { label: 'Similar (within 100)', list: band(-100, 100) },
    { label: 'Stronger (100+ above)', list: band(100, Infinity) },
  ].map(({ label, list }) => ({ label, games: list.length, score: record(list).score }));
}

export function byKey(games: Game[], key: (g: Game) => string | undefined, minGames = 1) {
  const groups = new Map<string, Game[]>();
  for (const g of games) { const k = key(g); if (k) groups.set(k, [...(groups.get(k) ?? []), g]); }
  return [...groups].map(([k, list]) => ({ key: k, ...record(list) })).filter((r) => r.games >= minGames).sort((a, b) => b.games - a.games);
}

/** Rating after each game, per speed. */
export function ratingHistory(games: Game[]) {
  const out = new Map<string, { t: number; rating: number }[]>();
  for (const g of [...games].sort((a, b) => a.playedAt - b.playedAt)) {
    if (!g.myRating || g.source === 'coach') continue;
    out.set(g.timeClass, [...(out.get(g.timeClass) ?? []), { t: g.playedAt, rating: g.myRating }]);
  }
  return out;
}

/** Game accuracy over time with a rolling average. */
export function accuracyHistory(list: Analysed[], window = 10) {
  const pts = list.map((a) => ({ t: a.game.playedAt, accuracy: gameAccuracy(a.report) })).filter((p) => !Number.isNaN(p.accuracy));
  return pts.map((p, i) => ({ ...p, rolling: mean(pts.slice(Math.max(0, i - window + 1), i + 1).map((x) => x.accuracy)) }));
}

export interface Highlights {
  longestWinStreak: number; bestWin?: Game; mostPlayedOpening?: string; bestOpening?: { key: string; score: number; games: number };
  worstOpening?: { key: string; score: number; games: number }; nemesis?: { key: string; games: number; score: number }; peakRating?: Game;
}
export function highlights(games: Game[]): Highlights {
  const real = games.filter((g) => g.source !== 'coach').sort((a, b) => a.playedAt - b.playedAt);
  let streak = 0, longest = 0;
  for (const g of real) { streak = g.result === 'win' ? streak + 1 : 0; longest = Math.max(longest, streak); }
  const wins = real.filter((g) => g.result === 'win' && g.opponentRating);
  const openings = byKey(real, (g) => g.opening && `${g.opening} (${g.color === 'w' ? 'White' : 'Black'})`);
  const solid = openings.filter((o) => o.games >= 5);
  const opponents = byKey(real, (g) => g.opponent, 3);
  return {
    longestWinStreak: longest,
    bestWin: wins.sort((a, b) => b.opponentRating! - a.opponentRating!)[0],
    mostPlayedOpening: openings[0]?.key,
    bestOpening: [...solid].sort((a, b) => b.score - a.score)[0],
    worstOpening: solid.length > 1 ? [...solid].sort((a, b) => a.score - b.score)[0] : undefined,
    nemesis: [...opponents].sort((a, b) => a.score - b.score || b.games - a.games)[0],
    peakRating: real.filter((g) => g.myRating).sort((a, b) => b.myRating! - a.myRating!)[0],
  };
}

/** Mistake causes found by the detectors, most common first. */
export function causes(reports: GameReport[]) {
  const n = new Map<Concept, number>();
  for (const r of reports) for (const m of r.mistakes) for (const c of new Set(m.findings.map((f) => f.concept))) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
}

export { mean, median };
