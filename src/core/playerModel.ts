import { Chess } from 'chess.js';
import { applyUci, phaseOf } from './chess';
import { CONCEPT_LABELS, type Concept, type HumanModel } from './types';
import type { Game } from './games';
import type { GameReport, Mistake } from './analysis';

export const HALF_LIFE_DAYS = 60;
export const MIN_GAMES_FOR_WEAKNESS = 3;

export const recency = (playedAt: number, now: number) => Math.pow(0.5, Math.max(0, now - playedAt) / (HALF_LIFE_DAYS * 864e5));

export interface Weakness { concept: Concept; label: string; count: number; games: number; score: number; findable: number }

/**
 * A weakness must show up in several different games. The score weights recent,
 * costly mistakes that players at your level usually avoid.
 */
export function weaknesses(reports: GameReport[], now = Date.now()): Weakness[] {
  const acc = new Map<Concept, { count: number; games: Set<string>; score: number; findable: number }>();
  for (const r of reports) for (const m of r.mistakes) {
    for (const concept of new Set(m.findings.map((f) => f.concept))) {
      const e = acc.get(concept) ?? { count: 0, games: new Set<string>(), score: 0, findable: 0 };
      e.count++; e.games.add(m.gameId);
      e.score += recency(m.playedAt, now) * (Math.min(m.loss, 50) / 50) * (0.25 + Math.max(m.pLevel, m.pTarget * 0.6));
      if (m.verdict === 'habit') e.findable++;
      acc.set(concept, e);
    }
  }
  return [...acc.entries()]
    .filter(([, e]) => e.games.size >= MIN_GAMES_FOR_WEAKNESS)
    .map(([concept, e]) => ({ concept, label: CONCEPT_LABELS[concept], count: e.count, games: e.games.size, score: e.score, findable: e.findable }))
    .sort((a, b) => b.score - a.score);
}

/** The first weakness with a nameable cause becomes the focus theme. */
export const focusTheme = (list: Weakness[]) => list.find((w) => w.concept !== 'positional');

export function historyNote(reports: GameReport[], concepts: Concept[]): string | undefined {
  const recent = [...reports].sort((a, b) => b.playedAt - a.playedAt).slice(0, 40);
  for (const c of concepts) {
    if (c === 'positional') continue;
    const n = recent.reduce((s, r) => s + r.mistakes.filter((m) => m.findings.some((f) => f.concept === c)).length, 0);
    if (n >= 3) return `This pattern (${CONCEPT_LABELS[c].toLowerCase()}) has come up ${n} times in your last ${recent.length} analysed games.`;
  }
  return undefined;
}

export const allMistakes = (reports: GameReport[]): Mistake[] => reports.flatMap((r) => r.mistakes);

export const ELO_GRID = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400];

/** The Maia rating setting that best predicts your own moves. */
export async function fitLevel(human: HumanModel, games: Game[], maxPositions = 120, onProgress?: (d: number, t: number) => void) {
  const positions: { fen: string; uci: string }[] = [];
  for (const game of [...games].sort((a, b) => b.playedAt - a.playedAt)) {
    const board = new Chess();
    for (let i = 0; i < game.moves.length && positions.length < maxPositions; i++) {
      const fen = board.fen();
      if (!applyUci(board, game.moves[i])) break;
      // Skip memorised opening moves; sample every other turn of yours.
      if (i >= 12 && i % 4 === (game.color === 'w' ? 0 : 1) && new Chess(fen).moves().length > 1) positions.push({ fen, uci: game.moves[i] });
    }
    if (positions.length >= maxPositions) break;
  }
  if (positions.length < 30) return null;
  const scores: { elo: number; score: number }[] = [];
  let done = 0;
  for (const elo of ELO_GRID) {
    // Concurrent calls let the model batch them, which is much faster than one at a time.
    const probs = await Promise.all(positions.map((p) => human.predict(p.fen, elo).then((m) => { onProgress?.(++done, positions.length * ELO_GRID.length); return m.get(p.uci) ?? 0; })));
    scores.push({ elo, score: probs.reduce((s, p) => s + Math.log(Math.max(1e-4, p)), 0) / positions.length });
  }
  const best = scores.reduce((a, b) => (b.score > a.score ? b : a));
  return { level: best.elo, positions: positions.length, scores };
}

/** The level your moves match best in each phase (opening, middlegame, endgame). Needs 20+ positions per phase. */
export async function fitLevelByPhase(human: HumanModel, games: Game[], perPhase = 40, around?: number) {
  // Near a known overall level, only nearby settings need testing.
  const grid = around === undefined ? ELO_GRID : ELO_GRID.filter((e) => Math.abs(e - around) <= 600);
  const buckets: Record<'opening' | 'middlegame' | 'endgame', { fen: string; uci: string }[]> = { opening: [], middlegame: [], endgame: [] };
  for (const game of [...games].sort((a, b) => b.playedAt - a.playedAt)) {
    const board = new Chess();
    for (let i = 0; i < game.moves.length; i++) {
      const fen = board.fen();
      if (!applyUci(board, game.moves[i])) break;
      // Your moves only, skipping the first few memorised ones and forced moves.
      if (i < 6 || (i % 2 === 0) !== (game.color === 'w') || new Chess(fen).moves().length < 2) continue;
      const b = buckets[phaseOf(fen)];
      if (b.length < perPhase && i % 3 !== 0) b.push({ fen, uci: game.moves[i] });
    }
    if (Object.values(buckets).every((b) => b.length >= perPhase)) break;
  }
  const out: Partial<Record<keyof typeof buckets, { level: number; positions: number }>> = {};
  for (const [phase, positions] of Object.entries(buckets) as [keyof typeof buckets, { fen: string; uci: string }[]][]) {
    if (positions.length < 20) continue;
    let best = { elo: 0, score: -Infinity };
    for (const elo of grid) {
      const probs = await Promise.all(positions.map((p) => human.predict(p.fen, elo).then((m) => m.get(p.uci) ?? 0)));
      const score = probs.reduce((s, p) => s + Math.log(Math.max(1e-4, p)), 0) / positions.length;
      if (score > best.score) best = { elo, score };
    }
    out[phase] = { level: best.elo, positions: positions.length };
  }
  return out;
}
