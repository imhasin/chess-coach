import { analyseGame, type GameReport } from './analysis';
import { positionKey } from './chess';
import type { Card } from './openings';
import type { Color, Engine, HumanModel } from './types';
import type { Game } from './games';

export const MIN_LEVEL = 600;
export const MAX_LEVEL = 2600;

export interface LevelChoice { level: number; rating?: number; speed?: string; fitted?: number; positions?: number }

/** Games whose moves show your real-time level: no bullet (rushed) and no daily (days per move). */
export const fitGames = (games: Game[]) => games.filter((g) => g.source !== 'coach' && g.timeClass !== 'bullet' && g.timeClass !== 'daily');

/** Median rating over your newest games in the speed you play most. */
export function typicalRating(games: Game[]): { rating: number; speed: string } | undefined {
  const rated = games.filter((g) => g.myRating && g.source !== 'coach').sort((a, b) => b.playedAt - a.playedAt);
  const counts = new Map<string, number>();
  for (const g of rated) counts.set(g.timeClass, (counts.get(g.timeClass) ?? 0) + 1);
  const speed = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!speed) return undefined;
  const r = rated.filter((g) => g.timeClass === speed).slice(0, 40).map((g) => g.myRating!).sort((a, b) => a - b);
  return { rating: r[Math.floor(r.length / 2)], speed };
}

/**
 * The move-matching estimate is noisy, and rating pools differ between sites, so
 * a fitted level is only trusted within a band around your rating. This is a heuristic.
 */
export function chooseLevel(current: number, rating?: number, fitted?: number): number {
  const pick = fitted === undefined ? rating ?? current
    : rating === undefined ? fitted : Math.max(rating - 100, Math.min(rating + 400, fitted));
  return Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, Math.round(pick / 50) * 50));
}

export interface BulkOptions {
  level: number;
  onReport: (r: GameReport) => void;
  onProgress?: (done: number, total: number, secondsLeft?: number) => void;
  shouldStop?: () => boolean;
  now?: () => number;
}

export const MAX_FAILURES_IN_A_ROW = 5;

/** Analyses games newest first, one per engine at a time. A bad game is skipped, not fatal. */
export async function analyseMany(engines: Engine[], human: HumanModel, games: Game[], o: BulkOptions) {
  const queue = [...games].sort((a, b) => b.playedAt - a.playedAt);
  const total = queue.length, now = o.now ?? Date.now, started = now();
  let done = 0, failed = 0, streak = 0, lastError = '';
  await Promise.all(engines.map(async (engine) => {
    while (queue.length && !o.shouldStop?.() && streak < MAX_FAILURES_IN_A_ROW) {
      const game = queue.shift()!;
      try {
        o.onReport(await analyseGame(engine, human, game, { level: o.level }));
        done++; streak = 0;
      } catch (e) {
        failed++; streak++; lastError = (e as Error).message;
      }
      const finished = done + failed;
      o.onProgress?.(finished, total, ((now() - started) / 1000 / finished) * (total - finished));
    }
  }));
  return { done, failed, total, lastError, gaveUp: streak >= MAX_FAILURES_IN_A_ROW };
}

export interface OpeningStat { name: string; games: number; score: number }

/** The openings you meet most with one colour, and how you score in them (0-100). */
export function openingSummary(games: Game[], color: Color): OpeningStat[] {
  const acc = new Map<string, { games: number; points: number }>();
  for (const g of games) {
    if (g.color !== color || !g.opening || g.source === 'coach') continue;
    const e = acc.get(g.opening) ?? { games: 0, points: 0 };
    e.games++; e.points += g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : 0;
    acc.set(g.opening, e);
  }
  return [...acc].map(([name, e]) => ({ name, games: e.games, score: Math.round((100 * e.points) / e.games) }))
    .sort((a, b) => b.games - a.games);
}

/** Your repertoire card for this position, if there is one. */
export const cardAt = (cards: Card[], fen: string, color: Color) => cards.find((c) => c.id === `${color}:${positionKey(fen)}`);
