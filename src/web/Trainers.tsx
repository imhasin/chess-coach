import { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { applyUci, lineToSan } from '../core/chess';
import { winChance, POLICY } from '../core/verdict';
import { acceptedMoves, teachMove, hasClearBest, CONCEPT_TIPS, type DrillMode, type OpeningLine, type PuzzleItem } from '../core/train';
import { CONCEPT_LABELS, type Color, type EngineLine } from '../core/types';
import { Board } from './Board';
import { playEngine, bestHuman } from './engines';
import { Waiting } from './Waiting';

export type Outcome = 'again' | 'hard' | 'good';
const MAX_STEPS = 3;
const sanOf = (fen: string, uci: string) => lineToSan(fen, [uci])[0] ?? uci;

/**
 * A puzzle from one of your mistakes, played out for up to three of your moves.
 * Every answer is checked by the strongest engine when the puzzle opens.
 */
function useScrollIntoView() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'start', behavior: 'auto' }); }, []);
  return ref;
}

export function PuzzleTrainer({ item, mode, level, onDone }: { item: PuzzleItem; mode: DrillMode; level: number; onDone: (o: Outcome) => void }) {
  const m = item.mistake;
  const me = m.fenBefore.split(' ')[1] as Color;
  const [fen, setFen] = useState(m.fenBefore);
  const [shown, setShown] = useState(m.fenBefore);
  const [lines, setLines] = useState<EngineLine[] | null>(null);
  const [state, setState] = useState<'loading' | 'try' | 'checking' | 'solved' | 'revealed'>('loading');
  const [message, setMessage] = useState('Checking the position with the engine…');
  const [played, setPlayed] = useState<string[]>([]);
  const [tries, setTries] = useState(0);
  const [hint, setHint] = useState<string>();
  const [lastMove, setLastMove] = useState<string>();
  const steps = useRef(0);
  const top = useScrollIntoView();
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  async function load(at: string) {
    setState('loading');
    try {
      const l = await playEngine().analyse(at, { depth: 18, multipv: 3, movetime: 2500 });
      if (!alive.current) return;
      setLines(l); setState('try'); setMessage(steps.current ? 'Keep going. What is your next move?' : 'Find a better move than the one you played.');
    } catch (e) { setMessage(`The engine could not check this position: ${(e as Error).message}`); }
  }
  useEffect(() => { load(m.fenBefore); }, []);

  async function attempt(uci: string) {
    if (state !== 'try' || !lines) return;
    const g = new Chess(fen);
    const move = applyUci(g, uci);
    if (!move) return;
    setShown(g.fen()); setLastMove(uci); setState('checking');
    let ok = g.isCheckmate() || acceptedMoves(lines, mode).includes(uci);
    // Human mode accepts any sound move, even one outside the engine's top three.
    if (!ok && mode === 'human') {
      const [mine] = await playEngine().analyse(fen, { depth: 16, searchMoves: [uci], movetime: 2000 });
      ok = !!mine && winChance(lines[0]) - winChance(mine) < POLICY.soundLoss;
    }
    if (!alive.current) return;
    if (!ok) {
      setTries((t) => t + 1);
      setMessage(`${move.san} is not it. ${tries >= 1 ? 'Use a hint if you are stuck.' : 'Try again.'}`);
      setTimeout(() => { if (alive.current) { setShown(fen); setLastMove(undefined); setState('try'); } }, 700);
      return;
    }
    const sans = [...played, move.san];
    setPlayed(sans); setHint(undefined);
    steps.current++;
    if (g.isGameOver() || steps.current >= MAX_STEPS) { setFen(g.fen()); setState('solved'); setMessage(`${move.san}. Solved.`); return; }
    // The opponent answers with the engine's best reply, then the puzzle continues if one move stands out.
    setMessage(`${move.san}. Good. Your opponent replies…`);
    const [reply] = await playEngine().analyse(g.fen(), { depth: 16, movetime: 1500 });
    if (!alive.current) return;
    if (!reply) { setFen(g.fen()); setState('solved'); setMessage(`${move.san}. Solved.`); return; }
    const rm = applyUci(g, reply.move)!;
    setPlayed([...sans, rm.san]); setLastMove(reply.move);
    const next = await playEngine().analyse(g.fen(), { depth: 18, multipv: 3, movetime: 2500 });
    if (!alive.current) return;
    setFen(g.fen()); setShown(g.fen()); setLines(next);
    if (g.isGameOver() || !hasClearBest(next)) { setState('solved'); setMessage(`${move.san}, and ${rm.san} was the reply. The rest is up to you: solved.`); return; }
    setState('try'); setMessage(`${rm.san} was the reply. What now?`);
  }

  async function showHint() {
    if (!lines) return;
    const natural = mode === 'human' ? await (await bestHuman()).predict(fen, level + POLICY.targetStep) : undefined;
    const best = teachMove(lines, mode, natural);
    if (best) setHint(best);
  }
  async function reveal() {
    if (!lines) return;
    const natural = mode === 'human' ? await (await bestHuman()).predict(fen, level + POLICY.targetStep) : undefined;
    const best = teachMove(lines, mode, natural);
    setHint(best); setShown(fen); setState('revealed');
    setMessage(best ? `The ${mode === 'engine' ? "engine's best move" : 'move to learn'} was ${sanOf(fen, best)}.` : 'No single answer here.');
  }
  const done = state === 'solved' || state === 'revealed';
  return (
    <div className="trainer" ref={top}>
      <Board fen={shown} orientation={me} interactive={state === 'try'} lastMove={lastMove} onMove={attempt} arrows={hint ? [{ uci: hint, brush: 'green' }] : []} />
      <div className="trainer-panel">
        <p className="eyebrowless">From your game on {new Date(m.playedAt).toLocaleDateString()}. You played <strong>{m.moveSan}</strong> and lost {Math.round(m.loss)} points of winning chances.</p>
        <h2>{me === 'w' ? 'White' : 'Black'} to move</h2>
        <p role="status" className={state === 'solved' ? 'good' : ''}>{message}</p>
        {(state === 'loading' || state === 'checking') && <Waiting estimateMs={2500} />}
        {played.length > 0 && <p className="moves">{played.join(' ')}</p>}
        <div className="row">
          {state === 'try' && !hint && <button onClick={showHint}>Hint</button>}
          {!done && state !== 'loading' && <button onClick={reveal}>Show answer</button>}
          {done && <button className="primary" onClick={() => onDone(state === 'revealed' ? 'again' : tries ? 'hard' : 'good')}>Next puzzle</button>}
        </div>
        {done && (
          <div className="improve">
            <h3>How to improve</h3>
            {m.findings.filter((f) => f.concept !== 'positional').slice(0, 2).map((f) => <p key={f.text}>In the game: {f.text}.</p>)}
            {item.concepts.slice(0, 2).map((c) => <p key={c}><strong>{CONCEPT_LABELS[c]}.</strong> {CONCEPT_TIPS[c]}</p>)}
            {m.betterSan.length > 0 && <p className="muted">Better in the game: {m.betterSan.join(' or ')}.</p>}
          </div>
        )}
      </div>
    </div>
  );
}

/** Plays through one opening line: the board makes the other side's moves, you make yours. */
export function LineTrainer({ line, index, total, onDone }: { line: OpeningLine; index: number; total: number; onDone: (o: Outcome) => void }) {
  const [ply, setPly] = useState(line.start);
  const [mistakes, setMistakes] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [message, setMessage] = useState('');
  const [flash, setFlash] = useState<string>();
  const top = useScrollIntoView();
  const board = (n: number) => { const g = new Chess(); for (const u of line.moves.slice(0, n)) applyUci(g, u); return g; };
  const g = board(ply);
  const fen = g.fen();
  const yours = g.turn() === line.color;
  const finished = ply >= line.moves.length;
  const san = lineToSan(new Chess().fen(), line.moves, 40);

  // The other side's moves are played automatically.
  useEffect(() => {
    if (finished || yours) return;
    const t = setTimeout(() => setPly((p) => p + 1), ply === line.start ? 500 : 450);
    return () => clearTimeout(t);
  }, [ply, yours, finished]);

  function attempt(uci: string) {
    if (!yours || finished) return;
    const expected = line.moves[ply];
    if (uci === expected) { setWrong(0); setMessage(''); setFlash(undefined); setPly(ply + 1); return; }
    setMistakes((x) => x + 1); setWrong((w) => w + 1);
    setFlash(uci);
    setMessage(wrong >= 1 ? `The line continues ${san[ply]}.` : 'Not this line. Try again.');
    setTimeout(() => setFlash(undefined), 600);
  }
  const shown = flash ? (() => { const x = new Chess(fen); applyUci(x, flash); return x.fen(); })() : fen;
  const numbered = san.map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`));
  return (
    <div className="trainer" ref={top}>
      <Board fen={shown} orientation={line.color} interactive={yours && !finished && !flash} lastMove={ply > 0 ? line.moves[ply - 1] : undefined} onMove={attempt}
        arrows={wrong >= 2 && !finished ? [{ uci: line.moves[ply], brush: 'green' }] : []} />
      <div className="trainer-panel">
        <p className="eyebrowless">Line {index + 1} of {total}: {line.kind === 'human' ? `most played${line.probability ? ` (about ${Math.max(1, Math.round(line.probability * 100))}% of games at your level)` : ''}` : 'engine best play'}</p>
        <h2>{line.opening}</h2>
        <p className="moves line-moves">{numbered.map((s, i) => <span key={i} className={i < ply ? 'played' : i === ply ? 'next' : 'todo'}>{i < ply || finished ? s : i === ply ? '?' : '…'} </span>)}</p>
        <p role="status">{finished ? (mistakes ? `Line complete with ${mistakes} slip${mistakes > 1 ? 's' : ''}.` : 'Line complete, no slips.') : yours ? message || 'Your move.' : 'Opponent to move…'}</p>
        {finished && <button className="primary" onClick={() => onDone(mistakes > 2 ? 'again' : mistakes ? 'hard' : 'good')}>{index + 1 < total ? 'Next line' : 'Finish'}</button>}
      </div>
    </div>
  );
}
