import { Chess } from 'chess.js';
import { applyUci, lineToSan, positionKey } from './chess';
import { winChance } from './verdict';
import { recency } from './playerModel';
import type { Color, Engine, HumanModel } from './types';
import type { Game } from './games';

export const PRIOR_STRENGTH = 20;
const MAX_PLIES = 20;

export interface Node { key: string; fen: string; seen: number; moves: Map<string, { weight: number; count: number }> }
export type Tree = Map<string, Node>;

/** Counts every move played from every early position, merging transpositions. */
export function buildTree(games: Game[], color: Color, now = Date.now()): Tree {
  const tree: Tree = new Map();
  for (const game of games) {
    if (game.color !== color) continue;
    const w = Math.max(0.1, recency(game.playedAt, now));
    const board = new Chess();
    for (const uci of game.moves.slice(0, MAX_PLIES)) {
      const fen = board.fen(), key = positionKey(fen);
      if (!applyUci(board, uci)) break;
      let n = tree.get(key);
      if (!n) tree.set(key, (n = { key, fen, seen: 0, moves: new Map() }));
      n.seen++;
      const m = n.moves.get(uci) ?? { weight: 0, count: 0 };
      m.weight += w; m.count++;
      n.moves.set(uci, m);
    }
  }
  return tree;
}

/** estimate = (your count + k x population share) / (your games + k) */
export function blend(node: Node | undefined, population: Map<string, number>, k = PRIOR_STRENGTH): Map<string, number> {
  const total = node ? [...node.moves.values()].reduce((s, m) => s + m.weight, 0) : 0;
  const out = new Map<string, number>();
  for (const u of new Set([...population.keys(), ...(node?.moves.keys() ?? [])])) {
    out.set(u, ((node?.moves.get(u)?.weight ?? 0) + k * (population.get(u) ?? 0)) / (total + k));
  }
  return out;
}

export interface Card {
  id: string;
  color: Color;
  fen: string;
  /** SAN moves leading to this position */
  path: string[];
  uci: string;
  san: string;
  /** chance of reaching this position in a game with this colour */
  reach: number;
  /** winning chances you give away here on average, in points */
  expectedLoss: number;
  priority: number;
  timesSeen: number;
  yourUsual?: string;
}

export interface RepertoireOptions { level: number; minReach?: number; maxCards?: number; depth?: number; onProgress?: (n: number, max: number) => void }

export const cardBudget = (level: number) => (level < 1000 ? 8 : level < 1400 ? 20 : level < 1800 ? 36 : 60);

/**
 * Walks the most reachable positions first. On your turn it picks a sound move
 * that is natural at the next level; on the opponent's turn it follows the
 * replies you are likely to face.
 */
export async function buildRepertoire(engine: Engine, human: HumanModel, tree: Tree, color: Color, o: RepertoireOptions): Promise<Card[]> {
  const minReach = o.minReach ?? 1 / 50;
  const max = o.maxCards ?? cardBudget(o.level);
  const cards: Card[] = [];
  const visited = new Set<string>();
  const queue: { fen: string; reach: number; path: string[] }[] = [{ fen: new Chess().fen(), reach: 1, path: [] }];

  while (queue.length && cards.length < max) {
    queue.sort((a, b) => b.reach - a.reach);
    const { fen, reach, path } = queue.shift()!;
    const key = positionKey(fen);
    if (visited.has(key) || path.length >= MAX_PLIES) continue;
    visited.add(key);
    const board = new Chess(fen);
    if (board.isGameOver()) continue;
    const node = tree.get(key);

    if (board.turn() !== color) {
      const probs = blend(node, await human.predict(fen, o.level));
      for (const [uci, p] of probs) {
        if (reach * p < minReach) continue;
        const g = new Chess(fen);
        const m = applyUci(g, uci);
        if (m) queue.push({ fen: g.fen(), reach: reach * p, path: [...path, m.san] });
      }
      continue;
    }

    const lines = await engine.analyse(fen, { depth: o.depth ?? 12, multipv: 5 });
    if (!lines.length) continue;
    const top = winChance(lines[0]);
    const sound = lines.filter((l) => top - winChance(l) <= 3);
    const natural = await human.predict(fen, o.level + 200);
    const usual = node ? [...node.moves.entries()].sort((a, b) => b[1].weight - a[1].weight)[0]?.[0] : undefined;
    const usualLine = lines.find((l) => l.move === usual);
    // Keep what you already play if it is sound; otherwise the most natural sound move.
    const pick = usualLine && top - winChance(usualLine) <= 4
      ? usualLine
      : [...sound].sort((a, b) => (natural.get(b.move) ?? 0) - (natural.get(a.move) ?? 0))[0];

    // What you would probably do now, and what it costs.
    const likely = blend(node, await human.predict(fen, o.level), 4);
    const plays = [...likely.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const known = new Map(lines.map((l) => [l.move, winChance(l)]));
    const missing = plays.map((p) => p[0]).filter((u) => !known.has(u));
    if (missing.length) {
      for (const l of await engine.analyse(fen, { depth: o.depth ?? 12, multipv: missing.length, searchMoves: missing })) known.set(l.move, winChance(l));
    }
    const mass = plays.reduce((s, p) => s + p[1], 0) || 1;
    const expectedLoss = plays.reduce((s, [u, p]) => s + (u === pick.move ? 0 : p * Math.max(0, top - (known.get(u) ?? top))), 0) / mass;

    const san = lineToSan(fen, [pick.move])[0];
    cards.push({
      id: `${color}:${key}`, color, fen, path, uci: pick.move, san, reach, expectedLoss,
      // A small floor keeps very common positions on the list even if you rarely err.
      priority: reach * (expectedLoss + 1), timesSeen: node?.seen ?? 0,
      yourUsual: usual && usual !== pick.move ? lineToSan(fen, [usual])[0] : undefined,
    });
    o.onProgress?.(cards.length, max);
    const g = new Chess(fen);
    applyUci(g, pick.move);
    queue.push({ fen: g.fen(), reach, path: [...path, san] });
  }
  return cards.sort((a, b) => b.priority - a.priority);
}

/** How strongly the sparring bot should head for each reply you actually face. */
export function botOpeningWeights(trees: Tree[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const tree of trees) for (const [key, node] of tree) {
    const total = [...node.moves.values()].reduce((s, m) => s + m.weight, 0);
    const reliability = node.seen / (node.seen + 5);
    out.set(key, new Map([...node.moves].map(([u, m]) => [u, (m.weight / total) * reliability])));
  }
  return out;
}
