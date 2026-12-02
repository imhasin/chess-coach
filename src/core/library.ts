import { Chess } from 'chess.js';
import { applyUci } from './chess';
import type { Concept } from './types';

/** Lichess puzzle themes offered in the library (the names are Lichess's own API values). */
export const THEMES: Record<string, string> = {
  mix: 'Healthy mix', fork: 'Forks', pin: 'Pins', skewer: 'Skewers', hangingPiece: 'Hanging pieces', trappedPiece: 'Trapped pieces',
  discoveredAttack: 'Discovered attacks', doubleCheck: 'Double check', deflection: 'Deflection', attraction: 'Attraction', sacrifice: 'Sacrifices',
  intermezzo: 'In-between moves', quietMove: 'Quiet moves', defensiveMove: 'Defensive moves', zugzwang: 'Zugzwang',
  mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', backRankMate: 'Back-rank mate', smotheredMate: 'Smothered mate',
  kingsideAttack: 'Kingside attack', exposedKing: 'Exposed king', advancedPawn: 'Advanced pawns', promotion: 'Promotion',
  opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame', pawnEndgame: 'Pawn endgames', rookEndgame: 'Rook endgames',
  short: 'Short (1-2 moves)', long: 'Long (3 moves)', veryLong: 'Very long (4+ moves)',
};

/** A readable name for any Lichess theme, including ones not offered as a choice. */
export const themeName = (t: string) => THEMES[t] ?? ({ oneMove: 'One move', crushing: 'Crushing', advantage: 'Advantage', equality: 'Equality', mate: 'Checkmate', mateIn4: 'Mate in 4', mateIn5: 'Mate in 5', master: 'Master game', masterVsMaster: 'Masters', superGM: 'Super GM game' } as Record<string, string>)[t]
  ?? t.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/** Which library themes train each kind of mistake found in your games. */
export const CONCEPT_THEMES: Record<Concept, string[]> = {
  allowed_mate: ['mateIn2', 'backRankMate', 'defensiveMove'],
  missed_mate: ['mateIn1', 'mateIn2', 'mateIn3'],
  hanging_piece: ['hangingPiece', 'trappedPiece'],
  allowed_fork: ['fork', 'defensiveMove'],
  missed_fork: ['fork'],
  lost_material: ['defensiveMove', 'hangingPiece'],
  missed_material: ['hangingPiece', 'discoveredAttack', 'skewer'],
  allowed_pin: ['pin'],
  opening_principle: ['opening'],
  ignored_threat: ['defensiveMove', 'intermezzo'],
  deep_tactic: ['long', 'veryLong'],
  king_safety: ['kingsideAttack', 'exposedKing'],
  pawn_structure: ['pawnEndgame', 'quietMove'],
  passed_pawn: ['advancedPawn', 'promotion'],
  endgame_technique: ['endgame', 'pawnEndgame', 'rookEndgame'],
  bad_trade: ['endgame', 'pawnEndgame'],
  time_pressure: ['short'],
  positional: ['quietMove', 'zugzwang'],
};

/** Lichess picks puzzles relative to a 1500 rating for visitors who are not signed in. */
export type Difficulty = 'easiest' | 'easier' | 'normal' | 'harder' | 'hardest';
export const DIFFICULTIES: Difficulty[] = ['easiest', 'easier', 'normal', 'harder', 'hardest'];
export function difficultyFor(level: number): Difficulty {
  if (level < 1050) return 'easiest';
  if (level < 1350) return 'easier';
  if (level < 1700) return 'normal';
  if (level < 2000) return 'harder';
  return 'hardest';
}

export interface LibraryPuzzle {
  id: string; rating: number; themes: string[];
  /** the position you solve from (the opponent's last move already played) */
  fen: string; lastMove?: string;
  /** your move, their reply, ... ending on your move */
  solution: string[];
}

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** Checks a Lichess puzzle answer: a legal position and a legal solution line. Returns null otherwise. */
export function parseLichessPuzzle(raw: unknown): LibraryPuzzle | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = (raw as { puzzle?: Record<string, unknown> }).puzzle;
  if (!p || typeof p !== 'object') return null;
  const { id, rating, themes, fen, solution, lastMove } = p;
  if (typeof id !== 'string' || !/^[A-Za-z0-9]{5,8}$/.test(id)) return null;
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 0 || rating > 4000) return null;
  if (typeof fen !== 'string' || fen.length > 100) return null;
  if (!Array.isArray(solution) || !solution.length || solution.length > 30 || solution.length % 2 === 0 || !solution.every((u) => typeof u === 'string' && UCI.test(u))) return null;
  try {
    const g = new Chess(fen);
    for (const u of solution) if (!applyUci(g, u)) return null;
  } catch { return null; }
  const th = Array.isArray(themes) ? themes.filter((t): t is string => typeof t === 'string' && /^[a-zA-Z0-9]{2,30}$/.test(t)).slice(0, 12) : [];
  return { id, rating: Math.round(rating), themes: th, fen, lastMove: typeof lastMove === 'string' && UCI.test(lastMove) ? lastMove : undefined, solution: solution as string[] };
}

/**
 * Your move at step `ply` (an even index into the solution). The solution move is
 * right; so is any other move that gives checkmate, as on Lichess.
 */
export function checkPuzzleMove(fen: string, uci: string, expected: string): 'right' | 'wrong' {
  if (uci === expected) return 'right';
  const g = new Chess(fen);
  const m = applyUci(g, uci);
  return m && g.isCheckmate() ? 'right' : 'wrong';
}

/** Themes to train first: the ones linked to your most costly mistake types. */
export function themesFor(weak: Concept[]): string[] {
  const out: string[] = [];
  for (const c of weak) for (const t of CONCEPT_THEMES[c] ?? []) if (!out.includes(t)) out.push(t);
  return out.slice(0, 6);
}

export const trainingUrl = (id: string) => (/^[A-Za-z0-9]{5,8}$/.test(id) ? `https://lichess.org/training/${id}` : undefined);
