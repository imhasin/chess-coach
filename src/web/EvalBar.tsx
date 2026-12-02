import { useEffect, useState } from 'react';
import { Chess } from 'chess.js';
import { whiteEval, finalEval, type WhiteEval } from '../core/evalbar';
import type { Color } from '../core/types';
import { evalEngine } from './engines';

/** Evaluations already worked out, by position. */
const cache = new Map<string, WhiteEval>();
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** Stockfish's view of a position for the bar. Quick searches on a separate engine, so nothing else waits. */
export function useEval(fen: string, on: boolean): WhiteEval | null {
  const [ev, setEv] = useState<WhiteEval | null>(() => cache.get(key(fen)) ?? null);
  useEffect(() => {
    if (!on) return;
    const k = key(fen);
    const hit = cache.get(k);
    if (hit) { setEv(hit); return; }
    const g = new Chess(fen);
    if (g.isGameOver()) {
      const done = g.isCheckmate() ? finalEval(g.turn() === 'w' ? 'b' : 'w') : finalEval('draw');
      cache.set(k, done); setEv(done); return;
    }
    let live = true;
    // Short wait so stepping quickly through moves does not queue searches.
    const t = setTimeout(async () => {
      try {
        const [line] = await evalEngine().analyse(fen, { depth: 16, movetime: 600 });
        if (!line) return;
        const v = whiteEval(line, g.turn() as Color);
        if (cache.size > 3000) cache.clear();
        cache.set(k, v);
        if (live) setEv(v);
      } catch { /* the bar just keeps its last value */ }
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [fen, on]);
  return on ? ev : null;
}

/** A vertical bar beside the board: White's share from White's side of the board. */
export function EvalBar({ fen, orientation }: { fen: string; orientation: Color }) {
  const ev = useEval(fen, true);
  const white = ev?.forWhite ?? 50;
  // The bar fills from the bottom with the colour of the side at the bottom of the board.
  const bottom = orientation === 'w' ? white : 100 - white;
  const labelAtBottom = ev?.leader ? ev.leader === orientation : true;
  return (
    <div className={`eval-bar ${orientation === 'w' ? 'white-bottom' : 'black-bottom'}`} role="meter" aria-label="Evaluation" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(white)} aria-valuetext={ev ? ev.label : 'working'}>
      <div className="eval-fill" style={{ height: `${bottom}%` }} />
      <span className={`eval-label ${labelAtBottom ? 'at-bottom' : 'at-top'}`}>{ev ? ev.label : ''}</span>
    </div>
  );
}
