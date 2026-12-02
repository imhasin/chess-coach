import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  GROUP_LABELS, endgamePlan, endgameProfile, judgeEndgameMove, defence, drillFinished, play, pieceCount, randomPosition, rng,
  outcome, type EndgameDrill, type EndgameGroup, type TbResult,
} from '../../core/endgames';
import { explainMove } from '../../core/why';
import { winChance } from '../../core/verdict';
import { allMistakes } from '../../core/playerModel';
import { review } from '../../core/drills';
import type { Color } from '../../core/types';
import { useStore, useShowEval } from '../store';
import { Board } from '../Board';
import { Waiting } from '../Waiting';
import { tablebase } from '../tablebase';
import { playEngine } from '../engines';
import { canSpeak, speak, stopSpeaking } from '../voice';
import type { Outcome } from '../Trainers';

export function Endgames() {
  const { data, update } = useStore();
  const level = data.settings.level;
  const [active, setActive] = useState<EndgameDrill | null>(null);
  const profile = useMemo(() => endgameProfile(allMistakes(data.reports.filter((r) => !r.gameId.startsWith('coach-')))), [data.reports]);
  const plan = useMemo(() => endgamePlan(level, profile), [level, profile]);
  const status = (id: string) => { const s = data.schedule[`e:${id}`]; return !s ? '' : new Date(s.due) <= new Date() ? 'Due' : 'Learned'; };

  if (active) {
    return (
      <>
        <div className="row"><button onClick={() => setActive(null)}>All endgames</button></div>
        <EndgameTrainer key={active.id} drill={active} voice={!!data.settings.voice && canSpeak()} onDone={(o) => {
          update((d) => ({ schedule: review(d.schedule, `e:${active.id}`, o) }));
        }} />
      </>
    );
  }
  const worst = [...profile].sort((a, b) => b[1].loss - a[1].loss)[0];
  const table = (list: EndgameDrill[]) => (
    <div className="table-wrap"><table className="list">
      <thead><tr><th>Endgame</th><th className="hide-sm">Kind</th><th>Goal</th><th className="num hide-sm">From</th><th className="hide-sm">Status</th><th /></tr></thead>
      <tbody>{list.map((d) => (
        <tr key={d.id}>
          <td><strong>{d.name}</strong><div className="muted">{d.summary}</div></td>
          <td className="hide-sm">{GROUP_LABELS[d.group]}</td>
          <td>{d.goal === 'win' ? 'Win' : 'Hold the draw'}</td>
          <td className="num hide-sm">{d.minElo}</td>
          <td className="hide-sm">{status(d.id)}</td>
          <td><button className="link" onClick={() => setActive(d)}>Train</button></td>
        </tr>
      ))}</tbody>
    </table></div>
  );
  return (
    <section>
      <p className="lede">The endgames worth knowing at {level}, checked move by move against the tablebase, which knows the perfect result of every position with up to seven pieces. Your opponent defends perfectly.</p>
      {worst && <p>From your games: {[...profile].sort((a, b) => b[1].loss - a[1].loss).map(([g, x]) => `${x.mistakes} mistake${x.mistakes === 1 ? '' : 's'} in ${GROUP_LABELS[g as EndgameGroup].toLowerCase()}`).join(', ')}. Those come first.</p>}
      <h2>For your level</h2>
      {table(plan.now)}
      {plan.later.length > 0 && <><h2>Later</h2>{table(plan.later)}</>}
      <p className="muted">Tablebase: Lichess (Syzygy). Positions with more than seven pieces are judged by Stockfish until pieces come off.</p>
    </section>
  );
}

type Phase = 'loading' | 'try' | 'checking' | 'reply' | 'done' | 'over' | 'error';

/** Plays one endgame drill: you move, the tablebase judges, the tablebase defends. */
export function EndgameTrainer({ drill, voice, onDone }: { drill: EndgameDrill; voice: boolean; onDone: (o: Outcome) => void }) {
  const showEval = useShowEval();
  const [round, setRound] = useState(0);
  const [start, setStart] = useState<string | null>(null);
  const [fen, setFen] = useState<string>(drill.fens[0]);
  const [shown, setShown] = useState<string>(drill.fens[0]);
  const [phase, setPhase] = useState<Phase>('loading');
  const [tb, setTb] = useState<TbResult | null>(null);
  const [feedback, setFeedback] = useState<string[]>([]);
  const [why, setWhy] = useState<string[]>([]);
  const [moves, setMoves] = useState<string[]>([]);
  const [mistakes, setMistakes] = useState(0);
  const [yourMoves, setYourMoves] = useState(0);
  const [lastMove, setLastMove] = useState<string>();
  const [hint, setHint] = useState<string>();
  const [error, setError] = useState('');
  const alive = useRef(true);
  const prev = useRef<{ uci: string; captured: boolean } | undefined>(undefined);
  useEffect(() => { alive.current = true; return () => { alive.current = false; stopSpeaking(); }; }, []);
  useEffect(() => { if (voice) speak(`${drill.name}. ${drill.lesson.join(' ')}`); }, [drill.id]);

  /** Tablebase for up to seven pieces; above that, Stockfish judges until pieces come off. */
  async function judgeFrom(at: string): Promise<TbResult | null> {
    if (pieceCount(at) > 7) return null;
    return tablebase(at);
  }

  async function begin(n: number) {
    setPhase('loading'); setError(''); setFeedback([]); setWhy([]); setMoves([]); setMistakes(0); setYourMoves(0); setLastMove(undefined); setHint(undefined);
    prev.current = undefined;
    try {
      // Rounds go through the classic positions, then fresh random ones where the drill allows.
      let pos = drill.fens[n % drill.fens.length];
      if (drill.random && n >= drill.fens.length) {
        const r = rng(Date.now() + n);
        for (let i = 0; i < 12; i++) {
          const cand = randomPosition(drill.random.white, drill.random.black, r);
          if (!cand) continue;
          const t = await tablebase(cand);
          if (outcome(t.category) === drill.goal && (t.dtm === null || Math.abs(t.dtm) >= 8)) { pos = cand; break; }
        }
      }
      const t = await judgeFrom(pos);
      if (!alive.current) return;
      setStart(pos); setFen(pos); setShown(pos); setTb(t); setPhase('try');
    } catch (e) { if (alive.current) { setError((e as Error).message); setPhase('error'); } }
  }
  useEffect(() => { begin(round); }, [round]);

  async function engineJudge(at: string, uci: string) {
    const eng = playEngine();
    const [best] = await eng.analyse(at, { depth: 18, movetime: 2500 });
    const [mine] = uci === best?.move ? [best] : await eng.analyse(at, { depth: 18, searchMoves: [uci], movetime: 2000 });
    const forYou = mine ? winChance(mine) : 0;
    const need = drill.goal === 'win' ? 85 : 40;
    const san = new Chess(at).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] as 'q' | undefined })?.san ?? uci;
    const bestSan = best ? new Chess(at).move({ from: best.move.slice(0, 2), to: best.move.slice(2, 4), promotion: best.move[4] as 'q' | undefined })?.san : undefined;
    const ok = forYou >= need;
    return { ok, text: ok ? [`${san} keeps the ${drill.goal} (Stockfish; too many pieces for the tablebase).`] : [`Stockfish says ${san} spoils it.${bestSan ? ` ${bestSan} was the move.` : ''}`], good: bestSan ? [bestSan] : [] };
  }

  async function attempt(uci: string) {
    if (phase !== 'try') return;
    const step = play(fen, uci);
    if (!step) return;
    setShown(step.fen); setLastMove(uci); setPhase('checking'); setHint(undefined);
    try {
      const j = tb ? judgeEndgameMove(tb, uci, drill.goal) : await engineJudge(fen, uci);
      if (!alive.current) return;
      setFeedback(j.text);
      if (voice) speak(j.text.join(' '));
      if (!j.ok) {
        setMistakes((m) => m + 1);
        setTimeout(() => { if (alive.current) { setShown(fen); setLastMove(undefined); setPhase('try'); } }, 900);
        return;
      }
      const captured = /x/.test(step.san);
      setWhy(explainMove(fen, uci, prev.current));
      prev.current = { uci, captured };
      const mine = yourMoves + 1;
      setYourMoves(mine);
      setMoves((ms) => [...ms, step.san]);
      const end = drillFinished(drill, step.fen, mine, step.promoted);
      if (end) { setFen(step.fen); finish(end); return; }
      // The defence: the tablebase's best move, or Stockfish above seven pieces.
      setPhase('reply');
      const t = await judgeFrom(step.fen);
      let reply = t ? defence(t)?.uci : (await playEngine().analyse(step.fen, { depth: 18, movetime: 2000 }))[0]?.move;
      if (!alive.current) return;
      if (!reply) { setFen(step.fen); finish('done'); return; }
      const r = play(step.fen, reply)!;
      prev.current = { uci: reply, captured: /x/.test(r.san) };
      setMoves((ms) => [...ms, r.san]);
      setFen(r.fen); setShown(r.fen); setLastMove(reply);
      const end2 = drillFinished(drill, r.fen, mine, false);
      if (end2) { finish(end2); return; }
      const next = await judgeFrom(r.fen);
      if (!alive.current) return;
      setTb(next); setPhase('try');
    } catch (e) { if (alive.current) { setError((e as Error).message); setPhase('error'); } }
  }

  function finish(end: 'done' | 'over') {
    setPhase(end);
    const msg = end === 'done'
      ? (drill.goal === 'win' ? 'Done: you converted it.' : `Done: you held the draw for ${drill.holdMoves ?? 15} moves.`)
      : 'The drill is over: the goal was lost.';
    setFeedback((f) => [...f, msg]);
    if (voice) speak(msg);
  }
  function showHint() {
    if (!tb) return;
    const best = tb.moves.find((m) => judgeEndgameMove(tb, m.uci, drill.goal).ok);
    if (best) setHint(best.uci);
  }
  const side: Color = drill.side;
  const finished = phase === 'done' || phase === 'over';
  return (
    <div className="trainer">
      <Board evalBar={showEval} fen={shown} orientation={side} interactive={phase === 'try'} lastMove={lastMove} onMove={attempt} arrows={hint ? [{ uci: hint, brush: 'green' }] : []} />
      <div className="trainer-panel">
        <h2>{drill.name}</h2>
        <p className="muted">{drill.summary} You play {side === 'w' ? 'White' : 'Black'}; goal: {drill.goal === 'win' ? 'win' : 'hold the draw'}.</p>
        <ol className="lesson">{drill.lesson.map((l) => <li key={l}>{l}</li>)}</ol>
        {phase === 'loading' && <Waiting label="Setting up the position…" estimateMs={1200} />}
        {(phase === 'checking' || phase === 'reply') && <Waiting label={phase === 'checking' ? 'Checking your move…' : 'Your opponent is defending…'} estimateMs={800} />}
        {error && <p className="error">{error}</p>}
        <div role="status" className={phase === 'done' ? 'good' : ''}>{feedback.map((t) => <p key={t}>{t}</p>)}</div>
        {why.length > 0 && <div className="why"><h3>About your last move</h3>{why.map((w) => <p key={w}>{w}</p>)}</div>}
        {moves.length > 0 && <p className="moves">{moves.join(' ')}</p>}
        <p className="muted">Your moves: {yourMoves}{drill.goal === 'draw' ? ` of ${drill.holdMoves ?? 15}` : ''}. Slips: {mistakes}.</p>
        <div className="row">
          {phase === 'try' && tb && !hint && <button onClick={showHint}>Hint</button>}
          {voice && <button onClick={() => speak(drill.lesson.join(' '))}>Read the method</button>}
          {(finished || phase === 'error') && <button onClick={() => { setRound((r) => r); begin(round); }}>Try again</button>}
          {finished && <button className="primary" onClick={() => { onDone(phase === 'over' ? 'again' : mistakes ? 'hard' : 'good'); setRound((r) => r + 1); }}>{drill.random || drill.fens.length > 1 ? 'Next position' : 'Again from the start'}</button>}
        </div>
        {start && pieceCount(start) > 7 && <p className="muted">This position has more than seven pieces, so Stockfish judges until pieces come off.</p>}
      </div>
    </div>
  );
}
