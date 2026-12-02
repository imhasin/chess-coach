import { Chess } from 'chess.js';
import { applyUci, phaseOf } from './chess';
import { assessMove, winChance, POLICY } from './verdict';
import { timePressureFinding } from './classify';
import type { Engine, HumanModel, MoveAssessment } from './types';
import type { Game } from './games';

export interface Mistake extends MoveAssessment {
  id: string;
  gameId: string;
  ply: number;
  playedAt: number;
}

export const REPORT_VERSION = 2;

export interface GameReport {
  gameId: string; playedAt: number; mistakes: Mistake[]; movesChecked: number;
  /** REPORT_VERSION when the per-move data below is present */
  v?: number;
  /** White's winning chances (0-100) before each ply, plus the final position */
  evals?: number[];
  /** your moves: ply index, winning chances lost (rounded), and phase (o, m or e) */
  myPlies?: number[];
  losses?: number[];
  phases?: string;
}

export interface AnalyseOptions {
  level: number; fastDepth?: number; deepDepth?: number; onProgress?: (done: number, total: number) => void;
  /** a stronger engine for the deep check of suspected mistakes (defaults to the screening engine) */
  deep?: Engine;
}

/** Seconds on your clock when you started thinking about ply i (your clock after your previous move). */
export function clockBefore(game: Pick<Game, 'clocks' | 'base'>, i: number): number | null {
  const c = i >= 2 ? game.clocks?.[i - 2] : game.base;
  return typeof c === 'number' && Number.isFinite(c) ? c : null;
}
/** Under this many seconds counts as time trouble: a tenth of the starting time, between 10 and 60 seconds. */
export const pressureLimit = (game: Pick<Game, 'base'>) => Math.min(60, Math.max(10, (game.base ?? 300) / 10));

/** Fast pass over every position, then a deep look only where winning chances dropped. */
export async function analyseGame(engine: Engine, human: HumanModel, game: Game, o: AnalyseOptions): Promise<GameReport> {
  const fast = o.fastDepth ?? 10;
  const board = new Chess();
  const plies: { fen: string; uci: string; san: string }[] = [];
  for (const uci of game.moves) {
    const fen = board.fen();
    const m = applyUci(board, uci);
    if (!m) break;
    plies.push({ fen, uci, san: m.san });
  }
  // Win chance from the side to move at each position (and the final one).
  const wins: number[] = [];
  const fens = [...plies.map((p) => p.fen), board.fen()];
  for (let i = 0; i < fens.length; i++) {
    const pos = new Chess(fens[i]);
    if (pos.isGameOver()) wins.push(pos.isCheckmate() ? 0 : 50);
    else wins.push(winChance((await engine.analyse(fens[i], { depth: fast }))[0] ?? {}));
    o.onProgress?.(i + 1, fens.length);
  }
  const mistakes: Mistake[] = [];
  const myPlies: number[] = [], losses: number[] = [];
  let phases = '';
  let checked = 0;
  for (let i = 0; i < plies.length; i++) {
    if ((i % 2 === 0) !== (game.color === 'w')) continue;
    checked++;
    const drop = wins[i] - (100 - wins[i + 1]);
    myPlies.push(i); losses.push(Math.max(0, Math.round(drop))); phases += phaseOf(plies[i].fen)[0];
    if (drop < POLICY.mistakeLoss - 2) continue;
    const a = await assessMove(o.deep ?? engine, human, plies[i].fen, plies[i].uci, {
      level: o.level, depth: o.deepDepth ?? 14, priorSan: plies.slice(0, i).map((p) => p.san),
    });
    // The deeper search has the final word.
    const left = clockBefore(game, i);
    if (left !== null && left <= pressureLimit(game)) a.findings.push(timePressureFinding(left));
    if (a.loss >= POLICY.mistakeLoss) mistakes.push({ ...a, id: `${game.id}:${i}`, gameId: game.id, ply: i, playedAt: game.playedAt });
  }
  const evals = wins.map((w, i) => Math.round(i % 2 === 0 ? w : 100 - w));
  return { gameId: game.id, playedAt: game.playedAt, mistakes, movesChecked: checked, v: REPORT_VERSION, evals, myPlies, losses, phases };
}
