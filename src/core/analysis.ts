import { Chess } from 'chess.js';
import { applyUci } from './chess';
import { assessMove, winChance, POLICY } from './verdict';
import type { Engine, HumanModel, MoveAssessment } from './types';
import type { Game } from './games';

export interface Mistake extends MoveAssessment {
  id: string;
  gameId: string;
  ply: number;
  playedAt: number;
}

export interface GameReport { gameId: string; playedAt: number; mistakes: Mistake[]; movesChecked: number }

export interface AnalyseOptions { level: number; fastDepth?: number; deepDepth?: number; onProgress?: (done: number, total: number) => void }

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
  let checked = 0;
  for (let i = 0; i < plies.length; i++) {
    if ((i % 2 === 0) !== (game.color === 'w')) continue;
    checked++;
    const drop = wins[i] - (100 - wins[i + 1]);
    if (drop < POLICY.mistakeLoss - 2) continue;
    const a = await assessMove(engine, human, plies[i].fen, plies[i].uci, {
      level: o.level, depth: o.deepDepth ?? 14, priorSan: plies.slice(0, i).map((p) => p.san),
    });
    // The deeper search has the final word.
    if (a.loss >= POLICY.mistakeLoss) mistakes.push({ ...a, id: `${game.id}:${i}`, gameId: game.id, ply: i, playedAt: game.playedAt });
  }
  return { gameId: game.id, playedAt: game.playedAt, mistakes, movesChecked: checked };
}
