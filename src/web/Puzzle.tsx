import { useEffect, useState } from 'react';
import { Chess } from 'chess.js';
import { applyUci, lineToSan } from '../core/chess';
import { winChance, POLICY } from '../core/verdict';
import type { Color } from '../core/types';
import { Board } from './Board';
import { playEngine } from './engines';
import { Waiting } from './Waiting';

/** One position with a hidden answer. Any sound move is accepted for mistake drills. */
export function Puzzle({ fen, answers, title, context, strict, onDone }: { fen: string; answers: string[]; title: string; context: string; strict: boolean; onDone: (outcome: 'again' | 'hard' | 'good') => void }) {
  const [shown, setShown] = useState(fen);
  const [state, setState] = useState<'try' | 'checking' | 'solved' | 'revealed'>('try');
  const [tries, setTries] = useState(0);
  const [message, setMessage] = useState('');
  useEffect(() => { setShown(fen); setState('try'); setTries(0); setMessage(''); }, [fen]);
  const turn = fen.split(' ')[1] as Color;

  async function attempt(uci: string) {
    const g = new Chess(fen);
    const m = applyUci(g, uci);
    if (!m) return;
    setShown(g.fen()); setState('checking');
    let ok = answers.includes(uci) || g.isCheckmate();
    if (!ok && !strict) {
      try {
        const [best] = await playEngine().analyse(fen, { depth: 12 });
        const [mine] = await playEngine().analyse(fen, { depth: 12, searchMoves: [uci] });
        ok = winChance(best) - winChance(mine) < POLICY.soundLoss;
      } catch { setMessage('The engine could not check that move.'); }
    }
    if (ok) { setState('solved'); setMessage(`${m.san} works.`); }
    else { setTries((t) => t + 1); setMessage(`${m.san} is not it. Try again.`); setTimeout(() => { setShown(fen); setState('try'); }, 700); }
  }
  const answer = lineToSan(fen, [answers[0]])[0];
  const done = state === 'solved' || state === 'revealed';
  return (
    <div className="split">
      <Board fen={shown} orientation={turn} interactive={state === 'try'} onMove={attempt} arrows={state === 'revealed' ? [{ uci: answers[0], brush: 'green' }] : []} />
      <div className="panel">
        <h3>{title}</h3>
        <p>{context}</p>
        <p><strong>{turn === 'w' ? 'White' : 'Black'} to move.</strong></p>
        <p role="status">{message}</p>
        {state === 'checking' && <Waiting estimateMs={1500} />}
        {state === 'revealed' && <p>The answer was <strong>{answer}</strong>.</p>}
        {!done && <button onClick={() => { setState('revealed'); setShown(fen); setMessage(''); }}>Show answer</button>}
        {done && <button className="primary" onClick={() => onDone(state === 'revealed' ? 'again' : tries ? 'hard' : 'good')}>Next</button>}
      </div>
    </div>
  );
}
