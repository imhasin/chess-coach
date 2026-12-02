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

interface Props { fen: string; orientation: Color; interactive: boolean; lastMove?: string; arrows?: { uci: string; brush: 'green' | 'red' | 'blue' | 'yellow' }[]; onMove?: (uci: string) => void; /** show Stockfish's evaluation bar beside the board */ evalBar?: boolean }

export function Board({ fen, orientation, interactive, lastMove, arrows = [], onMove, evalBar = false }: Props) {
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
  }, [fen, orientation, interactive, lastMove, JSON.stringify(arrows)]);

  // Offer a promotion choice only when a pawn is about to promote.
  const promoting = interactive && new Chess(fen).moves({ verbose: true }).some((m) => m.promotion);
  return (
    <div className={evalBar ? 'board-wrap with-eval' : 'board-wrap'}>
      <div className="board-row">
        {evalBar && <EvalBar fen={fen} orientation={orientation} />}
        <div ref={el} className="board" data-testid="board" />
      </div>
      {promoting && <label className="promo">Promote to <select value={promo} onChange={(e) => setPromo(e.target.value)}><option value="q">Queen</option><option value="r">Rook</option><option value="b">Bishop</option><option value="n">Knight</option></select></label>}
    </div>
  );
}
