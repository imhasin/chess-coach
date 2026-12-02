import type { Color, EngineLine } from './types';
import { winChance } from './verdict';

export interface WhiteEval {
  /** White's winning chances, 0-100 (50 is equal) */
  forWhite: number;
  /** the number shown on the bar: "+1.3", "-0.4", "0.0", "M3" or "-M2" */
  label: string;
  /** who the label favours, for placing it at that end of the bar */
  leader: Color | null;
}

/** Converts an engine line (from the side to move's view) into White's view for an evaluation bar. */
export function whiteEval(line: Pick<EngineLine, 'cp' | 'mate'>, turn: Color): WhiteEval {
  const sign = turn === 'w' ? 1 : -1;
  if (line.mate !== undefined) {
    const m = line.mate * sign;
    if (m === 0) return { forWhite: turn === 'w' ? 0 : 100, label: '#', leader: turn === 'w' ? 'b' : 'w' };
    return { forWhite: m > 0 ? 100 : 0, label: `${m > 0 ? '' : '-'}M${Math.abs(m)}`, leader: m > 0 ? 'w' : 'b' };
  }
  const cp = (line.cp ?? 0) * sign;
  const pawns = Math.round(cp / 10) / 10;
  const label = pawns === 0 ? '0.0' : `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
  return { forWhite: winChance({ cp }), label, leader: pawns > 0 ? 'w' : pawns < 0 ? 'b' : null };
}

/** The result of a finished game as a bar position. */
export function finalEval(result: 'w' | 'b' | 'draw'): WhiteEval {
  return result === 'draw' ? { forWhite: 50, label: '½', leader: null } : { forWhite: result === 'w' ? 100 : 0, label: result === 'w' ? '1-0' : '0-1', leader: result };
}
