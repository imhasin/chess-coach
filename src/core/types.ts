export type Color = 'w' | 'b';

/** One engine line. cp/mate are from the side to move in the analysed position. */
export interface EngineLine { move: string; cp?: number; mate?: number; pv: string[]; depth: number }

export interface SearchOptions { depth?: number; multipv?: number; searchMoves?: string[]; /** stop after this many ms even if the depth is not reached */ movetime?: number }

export interface Engine {
  analyse(fen: string, opts?: SearchOptions): Promise<EngineLine[]>;
}

export interface HumanModel {
  /** legal move (UCI) -> probability that a player of this rating plays it */
  predict(fen: string, elo: number): Promise<Map<string, number>>;
}

export type Concept =
  | 'allowed_mate' | 'missed_mate' | 'hanging_piece' | 'allowed_fork' | 'missed_fork'
  | 'lost_material' | 'missed_material' | 'allowed_pin' | 'opening_principle'
  | 'ignored_threat' | 'deep_tactic' | 'king_safety' | 'pawn_structure' | 'passed_pawn'
  | 'endgame_technique' | 'bad_trade' | 'time_pressure' | 'positional';

export const CONCEPT_LABELS: Record<Concept, string> = {
  allowed_mate: 'Allowing checkmate',
  missed_mate: 'Missing checkmate',
  hanging_piece: 'Leaving pieces unprotected',
  allowed_fork: 'Allowing forks',
  missed_fork: 'Missing forks',
  lost_material: 'Losing material to tactics',
  missed_material: 'Missing chances to win material',
  allowed_pin: 'Walking into pins',
  opening_principle: 'Opening principles',
  ignored_threat: "Missing your opponent's threats",
  deep_tactic: 'Longer combinations',
  king_safety: 'King safety',
  pawn_structure: 'Pawn structure',
  passed_pawn: 'Passed pawns',
  endgame_technique: 'Endgame technique',
  bad_trade: 'Trading into bad endgames',
  time_pressure: 'Time trouble',
  positional: 'Plans and piece placement (cause not identified)',
};

export interface Finding { concept: Concept; text: string }

export type VerdictKind =
  | 'habit' | 'next_step' | 'hard' | 'practical' | 'great_find' | 'fine';

export interface MoveAssessment {
  fenBefore: string;
  fenAfter: string;
  moveUci: string;
  moveSan: string;
  /** winning chances lost versus the best move, in percentage points (0-100) */
  loss: number;
  winBefore: number;
  winAfter: number;
  verdict: VerdictKind;
  severity: 'none' | 'slip' | 'mistake' | 'serious';
  bestUci: string;
  bestSan: string;
  betterSan: string[];
  refutationSan: string[];
  acceptable: string[];
  /** chance a player at your level / the next level chooses a sound move */
  pLevel: number;
  pTarget: number;
  pPlayed: number;
  findings: Finding[];
  phase: 'opening' | 'middlegame' | 'endgame';
  level: number;
}
