import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { applyUci } from '../core/chess';
import { refutation } from '../core/why';
import type { DrillLine, DrillPly } from '../core/train';
import { Board } from './Board';
import { Coach, type CoachStatus } from './Coach';
import { Reasoning } from './Reasoning';
import { useShowEval } from './store';
import { evalEngine } from './engines';
import { speak, stopSpeaking } from './voice';
import { play as sound } from './sound';
import { useScrollIntoView, type Outcome } from './Trainers';

const PRAISE = ['Keep it up!', 'Nice.', 'Exactly.', 'Well played.', 'That is the move.'];
const sideName = (c: 'w' | 'b') => (c === 'w' ? 'White' : 'Black');

/** The reasoning for a move as one paragraph, without the numbers. */
export function reasonText(p: DrillPly): string {
  const r = p.reason;
  if (!r) return p.why.filter((t) => !/players at your level|Stockfish's (top|clear)|position is|You are/.test(t)).join(' ');
  return [r.name ? `This is the ${r.name}.` : '', ...r.idea, r.stops ?? '', r.warn ?? '', r.plan ?? ''].filter(Boolean).join(' ');
}

function fenAt(drill: DrillLine, n: number) { const g = new Chess(); for (const p of drill.plies.slice(0, n)) applyUci(g, p.uci); return g.fen(); }

function Progress({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <div className="challenge">
      <div className="challenge-label"><span>{label}</span><span className="muted">{Math.min(value, max)}/{max}</span></div>
      <div className="challenge-bar" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><span style={{ width: `${(100 * Math.min(value, max)) / max}%` }} /></div>
    </div>
  );
}

const IconBulb = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const IconEye = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="12" cy="12" r="3" fill="currentColor" /></svg>;
const IconRetry = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const IconPlay = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>;
const IconPause = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" /></svg>;

/**
 * Play your side of a line. Right moves get a tick on the board and the reason;
 * wrong moves stay on the board with a cross and the reason they fail, until you retry.
 * The opponent's moves play themselves.
 */
export function DrillTrainer({ drill, voice, onDone, autoNext, title, progressLabel }: {
  drill: DrillLine; voice: boolean; onDone: (o: Outcome) => void;
  /** finish by itself after the line is complete (courses) */ autoNext?: boolean;
  title?: string; progressLabel?: string;
}) {
  const showEval = useShowEval();
  const [ply, setPly] = useState(0);
  const [slips, setSlips] = useState(0);
  const [wrong, setWrong] = useState<{ uci: string; san: string; fen: string } | null>(null);
  const [hint, setHint] = useState(0);
  const [badge, setBadge] = useState<{ square: string; kind: 'good' | 'bad' }>();
  const [status, setStatus] = useState<CoachStatus>({ kind: 'turn', text: `${sideName(drill.color)} to move` });
  const [message, setMessage] = useState(drill.plies[0]?.yours ? `Let's play the ${title ?? drill.opening}. Find ${sideName(drill.color)}'s first move.` : `Let's play the ${title ?? drill.opening}. Your opponent starts.`);
  const speaking = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);
  const top = useScrollIntoView();
  useEffect(() => () => { alive.current = false; stopSpeaking(); }, []);
  const say = (text: string, queue = false) => { if (voice) speaking.current = speak(text, { queue }); };
  useEffect(() => { say(message); }, []);

  const fen = useMemo(() => fenAt(drill, ply), [drill, ply]);
  const cur = drill.plies[ply];
  const last = ply > 0 ? drill.plies[ply - 1] : undefined;
  const finished = ply >= drill.plies.length;
  const outcome: Outcome = slips > 2 ? 'again' : slips ? 'hard' : 'good';
  const yourMoves = drill.plies.filter((p) => p.yours).length;
  const yourDone = drill.plies.slice(0, ply).filter((p) => p.yours).length;

  // The opponent replies by itself.
  useEffect(() => {
    if (finished || !cur || cur.yours || wrong) return;
    const t = setTimeout(() => {
      if (!alive.current) return;
      sound(/x/.test(cur.san) ? 'capture' : 'move');
      setBadge(undefined);
      setPly((p) => p + 1);
      setStatus({ kind: 'turn', text: `${sideName(drill.color)} to move` });
      const next = drill.plies[ply + 1];
      const text = `They reply ${cur.san}. ${reasonText(cur)}${next ? ' What is your move?' : ''}`;
      setMessage(text);
      say(text, true);
    }, ply === 0 ? 900 : 1100);
    return () => clearTimeout(t);
  }, [ply, finished, wrong]);

  // End of the line.
  useEffect(() => {
    if (!finished) return;
    sound('done');
    setStatus({ kind: 'good', text: 'Line complete' });
    const text = slips ? `Well done. You finished the line with ${slips} slip${slips > 1 ? 's' : ''}; it will come back sooner for review.` : 'Perfect, no slips. You know this line.';
    setMessage(text); say(text, true);
    if (!autoNext) return;
    let gone = false;
    (async () => { await Promise.all([speaking.current, new Promise((r) => setTimeout(r, 2200))]); if (!gone && alive.current) onDone(outcome); })();
    return () => { gone = true; };
  }, [finished]);

  async function attempt(uci: string) {
    if (!cur?.yours || finished || wrong) return;
    const g = new Chess(fen); const m = applyUci(g, uci);
    if (!m) return;
    if (uci === cur.uci || cur.accepted.includes(uci)) {
      const alt = uci !== cur.uci;
      sound('good');
      setBadge({ square: uci.slice(2, 4), kind: 'good' }); setHint(0);
      setPly(ply + 1);
      setStatus({ kind: 'good', text: `${m.san} is correct` });
      const praise = PRAISE[(ply / 2) % PRAISE.length | 0];
      const text = alt ? `${m.san} works too: Stockfish rates it about as well. The line continues with ${cur.san}. ${reasonText(cur)}` : `${praise} ${reasonText(cur)}`;
      setMessage(text); say(text);
      return;
    }
    // Wrong: leave the piece there with a cross, and explain what goes wrong.
    sound('bad');
    setSlips((x) => x + 1);
    setWrong({ uci, san: m.san, fen: g.fen() });
    setBadge({ square: uci.slice(2, 4), kind: 'bad' });
    setStatus({ kind: 'bad', text: `${m.san} is not the move` });
    setMessage('Let me show you what goes wrong…');
    try {
      const [reply] = g.isGameOver() ? [] : await evalEngine().analyse(g.fen(), { depth: 12, movetime: 600 });
      if (!alive.current) return;
      const text = `${refutation(g.fen(), reply, m.san)} Try again.`;
      setMessage(text); say(text);
    } catch { if (alive.current) setMessage(`${m.san} is not the move to learn here. Try again.`); }
  }
  function retry() { setWrong(null); setBadge(undefined); setStatus({ kind: 'turn', text: `${sideName(drill.color)} to move` }); setMessage('Your move. Look at what your pieces need.'); }
  function showMove() {
    if (wrong) retry();
    setHint(2);
    setStatus({ kind: 'info', text: `The move is ${cur!.san}` });
    const text = `Play ${cur!.san}. ${reasonText(cur!)}`;
    setMessage(text); say(text);
  }
  function giveHint() {
    if (!cur?.yours) return;
    const pieceSq = cur.uci.slice(0, 2);
    const piece = new Chess(fen).get(pieceSq as never);
    setHint(1);
    const idea = cur.reason?.idea[0] ?? '';
    setMessage(`Hint: move the ${piece ? ({ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const)[piece.type] : 'piece'} on ${pieceSq}.${idea ? ` The idea: ${idea.charAt(0).toLowerCase()}${idea.slice(1)}` : ''}`);
  }

  const shown = wrong ? wrong.fen : fen;
  const arrows = cur?.yours && !wrong ? (hint === 2 ? [{ uci: cur.uci, brush: 'green' as const }] : hint === 1 ? [{ uci: cur.uci.slice(0, 2) + cur.uci.slice(0, 2), brush: 'green' as const }] : []) : [];
  const history = drill.plies.slice(0, ply).map((p, i) => ({ p, i })).reverse();
  return (
    <div className="trainer" ref={top}>
      <Board evalBar={showEval} fen={shown} orientation={drill.color} interactive={!!cur?.yours && !finished && !wrong} lastMove={wrong ? wrong.uci : last?.uci} onMove={attempt} arrows={arrows} badge={badge} />
      <div className="coach-panel">
        <div className="panel-head"><h2 title={title ?? drill.opening}>{title ?? drill.opening}</h2><span className="muted">{drill.kind === 'engine' ? 'Best moves' : 'Human replies'}</span></div>
        <Coach status={status} message={message} color={drill.color} />
        {last?.reason && !wrong && <p className="muted small-print">{last.reason.info.join(' ')}</p>}
        <Progress label={progressLabel ?? 'Your moves'} value={yourDone} max={yourMoves} />
        <div className="big-actions">
          {finished ? <button className="go" onClick={() => { stopSpeaking(); onDone(outcome); }}>{autoNext ? 'Next' : 'Done'}</button>
            : wrong ? <><button className="retry" onClick={retry}><IconRetry />Retry</button><button onClick={showMove}><IconEye />Show move</button></>
              : <><button onClick={giveHint} disabled={!cur?.yours || hint > 0}><IconBulb />Hint</button><button onClick={showMove} disabled={!cur?.yours}><IconEye />Show move</button></>}
        </div>
        {history.length > 0 && (
          <details className="more-why"><summary>Every move explained so far</summary>
            {history.map(({ p, i }) => <Reasoning key={i} ply={p} title={`${i % 2 ? `${(i + 1) / 2}...` : `${i / 2 + 1}.`} ${p.san}${p.yours ? ' (you)' : ''}`} />)}
          </details>
        )}
      </div>
    </div>
  );
}

/** Watch a line play itself, the coach explaining every move. */
export function LessonPlayer({ drill, voice, onDone, title, progressLabel }: { drill: DrillLine; voice: boolean; onDone: () => void; title?: string; progressLabel?: string }) {
  const showEval = useShowEval();
  const [ply, setPly] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [pace, setPace] = useState(1);
  const finished = ply >= drill.plies.length;
  const fen = useMemo(() => fenAt(drill, ply), [ply, drill]);
  const last = ply > 0 ? drill.plies[ply - 1] : undefined;
  const upcoming = drill.plies[ply];
  const text = last ? `${last.yours ? 'You play' : 'They reply'} ${last.san}. ${reasonText(last)}` : `Watch the ${title ?? drill.opening}. I will explain every move; green arrows are your moves, blue ones your opponent's.`;

  useEffect(() => {
    if (!playing || finished) return;
    let cancelled = false;
    if (last) sound(/x/.test(last.san) ? 'capture' : 'move');
    const said = voice ? speak(text) : Promise.resolve();
    const readTime = Math.min(9000, 1200 + text.length * 30) / pace;
    (async () => {
      await Promise.all([said, new Promise((r) => setTimeout(r, voice ? 700 / pace : readTime))]);
      if (!cancelled) setPly((p) => p + 1);
    })();
    return () => { cancelled = true; };
  }, [ply, playing, pace]);
  useEffect(() => {
    if (!finished) return;
    let gone = false;
    const said = voice ? speak(`${text} That is the line. Now you play it.`) : Promise.resolve();
    Promise.all([said, new Promise((r) => setTimeout(r, voice ? 600 : Math.min(9000, 1200 + text.length * 30)))]).then(() => { if (!gone) onDone(); });
    return () => { gone = true; };
  }, [finished]);
  const toggle = () => { if (playing) stopSpeaking(); setPlaying(!playing); };
  const top = useScrollIntoView();
  return (
    <div className="trainer" ref={top}>
      <Board evalBar={showEval} fen={fen} orientation={drill.color} interactive={false} lastMove={last?.uci}
        arrows={upcoming && playing ? [{ uci: upcoming.uci, brush: upcoming.yours ? 'green' : 'blue' }] : []} />
      <div className="coach-panel">
        <div className="panel-head"><h2 title={title ?? drill.opening}>{title ?? drill.opening}</h2><span className="muted">Watch</span></div>
        <Coach status={{ kind: 'info', text: finished ? 'That is the line' : last ? `Move ${Math.ceil(ply / 2)}: ${last.san}` : 'Watch and listen' }} message={text} color={drill.color} />
        {last?.reason && <p className="muted small-print">{last.reason.info.join(' ')}</p>}
        <Progress label={progressLabel ?? 'Watching'} value={ply} max={drill.plies.length} />
        <div className="big-actions">
          {finished ? <button className="go" onClick={() => { stopSpeaking(); onDone(); }}><IconPlay />Play it yourself</button>
            : <button className="go" onClick={toggle} aria-pressed={!playing}>{playing ? <><IconPause />Pause</> : <><IconPlay />Play</>}</button>}
        </div>
        <div className="small-actions">
          <button onClick={() => { stopSpeaking(); setPlaying(false); setPly((p) => Math.max(0, p - 1)); }} disabled={ply === 0}>Back</button>
          <button onClick={() => { stopSpeaking(); setPly((p) => Math.min(drill.plies.length, p + 1)); }} disabled={finished}>Forward</button>
          <label className="muted">Pace <select value={pace} onChange={(e) => setPace(Number(e.target.value))}><option value={0.7}>Slow</option><option value={1}>Normal</option><option value={1.5}>Fast</option></select></label>
        </div>
      </div>
    </div>
  );
}
