import { useEffect, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Key } from '@lichess-org/chessground/types';
import type { Color } from '../core/types';
import { EvalBar } from './EvalBar';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';

interface Props { fen: string; orientation: Color; interactive: boolean; lastMove?: string; arrows?: { uci: string; brush: 'green' | 'red' | 'blue' | 'yellow' }[]; onMove?: (uci: string) => void; /** show Stockfish's evaluation bar beside the board */ evalBar?: boolean;
  /** a check or cross badge on a square after a move, as feedback */ badge?: { square: string; kind: 'good' | 'bad' } }

export function Board({ fen, orientation, interactive, lastMove, arrows = [], onMove, evalBar = false, badge }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api>(null);
  const handler = useRef(onMove);
  handler.current = onMove;
  const [promo, setPromo] = useState('q');
  const promoRef = useRef(promo);
  promoRef.current = promo;

  useEffect(() => { api.current = Chessground(el.current!, {}); return () => api.current?.destroy(); }, []);
  useEffect(() => {
    const game = new Chess(fen);
    const dests = new Map<Key, Key[]>();
    for (const m of game.moves({ verbose: true })) dests.set(m.from as Key, [...(dests.get(m.from as Key) ?? []), m.to as Key]);
    const turn = game.turn() === 'w' ? 'white' : 'black';
    api.current?.set({
      fen, orientation: orientation === 'w' ? 'white' : 'black', turnColor: turn, check: game.inCheck(),
      lastMove: lastMove ? [lastMove.slice(0, 2) as Key, lastMove.slice(2, 4) as Key] : undefined,
      highlight: { lastMove: true, check: true, custom: badge ? new Map([[badge.square as Key, badge.kind === 'good' ? 'square-good' : 'square-bad']]) : new Map() },
      movable: {
        free: false, color: interactive ? turn : undefined, dests: interactive ? dests : new Map(),
        events: {
          after: (from, to) => {
            const piece = game.get(from as Square);
            const promotes = piece?.type === 'p' && (to[1] === '8' || to[1] === '1');
            handler.current?.(from + to + (promotes ? promoRef.current : ''));
          },
        },
      },
    });
    api.current?.setAutoShapes(arrows.map((a) => ({ orig: a.uci.slice(0, 2) as Key, dest: a.uci.slice(2, 4) as Key, brush: a.brush })));
  }, [fen, orientation, interactive, lastMove, JSON.stringify(arrows), badge?.square, badge?.kind]);

  // Offer a promotion choice only when a pawn is about to promote.
  const promoting = interactive && new Chess(fen).moves({ verbose: true }).some((m) => m.promotion);
  return (
    <div className={evalBar ? 'board-wrap with-eval' : 'board-wrap'}>
      <div className="board-row">
        {evalBar && <EvalBar fen={fen} orientation={orientation} />}
        <div className="board-holder">
          <div ref={el} className="board" data-testid="board" />
          {badge && <BadgeMark square={badge.square} kind={badge.kind} orientation={orientation} />}
        </div>
      </div>
      {promoting && <label className="promo">Promote to <select value={promo} onChange={(e) => setPromo(e.target.value)}><option value="q">Queen</option><option value="r">Rook</option><option value="b">Bishop</option><option value="n">Knight</option></select></label>}
    </div>
  );
}

/** A round badge at the top-right corner of a square: a tick for a good move, a cross for a wrong one. */
function BadgeMark({ square, kind, orientation }: { square: string; kind: 'good' | 'bad'; orientation: Color }) {
  const f = square.charCodeAt(0) - 97, r = Number(square[1]) - 1;
  const col = orientation === 'w' ? f : 7 - f, row = orientation === 'w' ? 7 - r : r;
  return (
    <span className={`square-badge ${kind}`} style={{ left: `${(col + 1) * 12.5}%`, top: `${row * 12.5}%` }} role="img" aria-label={kind === 'good' ? 'Correct move' : 'Wrong move'}>
      <svg viewBox="0 0 20 20" aria-hidden="true">{kind === 'good'
        ? <path d="M5 10.5l3.2 3.2L15 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        : <path d="M6.2 6.2l7.6 7.6M13.8 6.2l-7.6 7.6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />}</svg>
    </span>
  );
}
