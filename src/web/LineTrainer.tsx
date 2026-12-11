import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { applyUci } from '../core/chess';
import { refutation } from '../core/why';
import type { DrillLine, DrillPly, Mark } from '../core/train';
import { describePlan } from '../core/plans';
import { briefLine, playedMove, promptMove, saidMove, type Brief } from '../core/brief';
import { Board } from './Board';
import { Coach, type CoachStatus } from './Coach';
import { Reasoning } from './Reasoning';
import { useShowEval, useStore } from './store';
import { PlayGame } from './screens/Play';
import { evalEngine } from './engines';
import { speak, stopSpeaking } from './voice';
import { play as sound } from './sound';
import { useScrollIntoView, type Outcome } from './Trainers';

/** Arrow colours: red for their threats, blue for your move's ideas, yellow for a threat your move stopped. */
const MARK_BRUSH: Record<Mark['kind'], 'red' | 'blue' | 'yellow'> = { threat: 'red', idea: 'blue', stopped: 'yellow' };
const pctText = (p: number) => `${Math.max(1, Math.round(p * 100))}%`;

/** The plans after a line, in a few words: the likely reply, then how many plans. */
export function plansIntro(d: DrillLine): string {
  const a = d.after;
  if (!a) return '';
  const n = a.plans.length;
  return `${a.reply ? `They usually answer ${a.reply.san}. ` : ''}${n > 1 ? `${['', 'One', 'Two', 'Three', 'Four'][n] ?? n} plans` : 'A plan'} from there.`;
}

/** The small print under the coach's words: the opening's name when it changes, how common the move is, and the evaluation. */
function infoLine(p: DrillPly): string {
  const r = p.reason;
  if (!r) return '';
  const evalText = r.info[r.info.length - 1] ?? '';
  const common = !p.yours && p.share !== undefined ? `${pctText(p.share)} of players at your level play ${p.san}. ` : '';
  return `${r.name ? `${r.name}. ` : ''}${common}${evalText}`;
}

const PRAISE = ['Keep it up!', 'Nice.', 'Exactly.', 'Well played.', 'That is the move.'];
const sideName = (c: 'w' | 'b') => (c === 'w' ? 'White' : 'Black');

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

/**
 * Play your side of a line. Right moves get a tick on the board and the reason;
 * wrong moves stay on the board with a cross and the reason they fail, until you retry.
 * The opponent's moves play themselves. You always make your own moves.
 */
export function DrillTrainer({ drill, voice, onDone, autoNext, guided, playOnAuto, title, progressLabel }: {
  drill: DrillLine; voice: boolean; onDone: (o: Outcome) => void;
  /** finish by itself after the line is complete (courses) */ autoNext?: boolean;
  /** after the line and its plans, go straight into playing the game out against the coach (courses, new lines) */ playOnAuto?: boolean;
  /** learning a new line: each of your moves is shown with an arrow and explained before you play it */ guided?: boolean;
  title?: string; progressLabel?: string;
}) {
  const showEval = useShowEval();
  const { data } = useStore();
  const [ply, setPly] = useState(0);
  /** Playing the game out from the end of the line, against the coach at your level. */
  const [playOn, setPlayOn] = useState(false);
  const [slips, setSlips] = useState(0);
  const [wrong, setWrong] = useState<{ uci: string; san: string; fen: string } | null>(null);
  const [hint, setHint] = useState(0);
  const [badge, setBadge] = useState<{ square: string; kind: 'good' | 'bad' }>();
  const [status, setStatus] = useState<CoachStatus>({ kind: 'turn', text: `${sideName(drill.color)} to move` });
  /** One short explanation per move: the main point, and whether it answers their last move. */
  const briefs = useMemo<Brief[]>(() => briefLine(drill.plies), [drill]);
  // Plans are described again from their stored moves, so drills built earlier get the current wording.
  const after = useMemo(() => drill.after && { ...drill.after, plans: drill.after.plans.map((p) => describePlan(drill.after!.fen, p.moves.map((m) => m.uci), drill.color) ?? p) }, [drill]);
  const [message, setMessage] = useState(guided
    ? `Play the green arrows; I'll play your opponent. ${drill.plies[0]?.yours ? promptMove(briefs[0]) : 'They start.'}`
    : drill.plies[0]?.yours ? `From memory now: ${sideName(drill.color)}'s first move?` : 'From memory now. They start.');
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
      const text = `${saidMove(briefs[ply])}${next ? (guided && next.yours ? ` ${promptMove(briefs[ply + 1])}` : ' Your move.') : ''}`;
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
    const done = slips ? `Line done, with ${slips} slip${slips > 1 ? 's' : ''}; it comes back sooner for review.` : 'Line done, no slips!';
    // New lines end with the middlegame plans, read out; a review just says how it went.
    const teach = !!after && (guided || drill.kind === 'human');
    const text = teach ? `${done} ${plansIntro(drill)} ${planSpeech(0)}` : done;
    const then = playOnAuto && after ? ' Then we play the game out from here.' : '';
    setMessage(teach ? `${done} ${plansIntro(drill)}${then}` : done); say(`${text}${then}`, true);
    if (teach) setPlanIdx(0);
    if (!autoNext) return;
    let gone = false;
    (async () => {
      await Promise.all([speaking.current, new Promise((r) => setTimeout(r, teach ? 8000 : 2200))]);
      if (!gone && alive.current && !looking.current) { if (playOnAuto && after) setPlayOn(true); else onDone(outcome); }
    })();
    return () => { gone = true; };
  }, [finished]);

  // ---- Plans after the line ----
  const [planIdx, setPlanIdx] = useState<number | null>(null);
  const [planStep, setPlanStep] = useState(0);
  /** Once you look at the plans yourself, the course waits for you to press Next. */
  const looking = useRef(false);
  const plan = planIdx !== null ? after?.plans[planIdx] : undefined;
  function planSpeech(i: number) { const p = after?.plans[i]; return p ? `${p.title}: ${p.steps.join(' ')}` : ''; }
  function choosePlan(i: number) {
    looking.current = true;
    setPlanIdx(i); setPlanStep(0);
    const t = planSpeech(i);
    setMessage(t); say(t);
  }
  // Playing a plan through moves its pieces one at a time, then stops on the last position.
  const [playingPlan, setPlayingPlan] = useState(false);
  useEffect(() => {
    if (!playingPlan || !plan) return;
    if (planStep >= plan.moves.length) { setPlayingPlan(false); return; }
    const t = setTimeout(() => { sound(/x/.test(plan.moves[planStep].san) ? 'capture' : 'move'); setPlanStep((x) => x + 1); }, 1000);
    return () => clearTimeout(t);
  }, [playingPlan, planStep, plan]);
  const planFen = useMemo(() => {
    if (!after) return undefined;
    const g = new Chess(after.fen);
    for (const m of plan?.moves.slice(0, planStep) ?? []) applyUci(g, m.uci);
    return g.fen();
  }, [after, plan, planStep]);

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
      const text = alt ? `${m.san} works too. The line goes ${cur.san}: ${briefs[ply].what}.` : guided ? praise : `${praise} ${playedMove(briefs[ply])}`;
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
  function retry() {
    setWrong(null); setBadge(undefined); setStatus({ kind: 'turn', text: `${sideName(drill.color)} to move` });
    setMessage(guided && cur ? promptMove(briefs[ply]) : 'Your move. What does your position need?');
  }
  function showMove() {
    if (wrong) retry();
    setHint(2);
    setStatus({ kind: 'info', text: `The move is ${cur!.san}` });
    const text = `Play ${cur!.san}: ${briefs[ply].what}.`;
    setMessage(text); say(text);
  }
  function giveHint() {
    if (!cur?.yours) return;
    const pieceSq = cur.uci.slice(0, 2);
    const piece = new Chess(fen).get(pieceSq as never);
    setHint(1);
    setMessage(`Hint: move the ${piece ? ({ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const)[piece.type] : 'piece'} on ${pieceSq}. The idea: it ${briefs[ply].what}.`);
  }

  const inPlans = finished && plan && planFen;
  const shown = inPlans ? planFen : wrong ? wrong.fen : fen;
  const guide = cur?.yours && !wrong ? (hint === 2 || guided ? [{ uci: cur.uci, brush: 'green' as const }] : hint === 1 ? [{ uci: cur.uci.slice(0, 2) + cur.uci.slice(0, 2), brush: 'green' as const }] : []) : [];
  // The last move's reasons as arrows: their threats in red, your ideas in blue, a parried threat in yellow.
  const marks = !wrong && !inPlans ? (last?.reason?.marks ?? []) : [];
  const planArrows = inPlans ? plan.moves.slice(planStep).filter((m) => m.yours).map((m) => ({ uci: m.uci, brush: 'green' as const })) : [];
  const arrows = inPlans ? planArrows : [...marks.map((m) => ({ uci: m.arrow, brush: MARK_BRUSH[m.kind] })), ...guide];
  const planLast = inPlans ? (planStep > 0 ? plan.moves[planStep - 1].uci : after?.reply?.uci) : undefined;
  const history = drill.plies.slice(0, ply).map((p, i) => ({ p, i })).reverse();
  if (playOn) {
    const startMoves = [...drill.plies.map((p) => p.uci), ...(after?.reply ? [after.reply.uci] : [])];
    const plans = after?.plans.map((p) => p.title) ?? [];
    const intro = `Now play the game out from here against a player around ${data.settings.level}. I'll stop you at serious mistakes and tell you when the endgame starts.${plans.length ? ` Plans to try: ${plans.join('; ')}.` : ''}`;
    return <PlayGame mode="teach" side={drill.color} opponent="human" startMoves={startMoves} intro={intro}
      exitLabel={autoNext ? 'Continue the course' : 'Back to the line'}
      onExit={() => { setPlayOn(false); if (autoNext) onDone(outcome); }} />;
  }
  return (
    <div className="trainer" ref={top}>
      <div className="board-col">
        <Board evalBar={showEval} fen={shown} orientation={drill.color} interactive={!!cur?.yours && !finished && !wrong} lastMove={inPlans ? planLast : wrong ? wrong.uci : last?.uci} onMove={attempt} arrows={arrows} badge={inPlans ? undefined : badge} />
        {marks.length > 0 && (
          <p className="arrow-key muted">
            {marks.some((m) => m.kind === 'threat') && <span><i className="key red" />their threat or pin</span>}
            {marks.some((m) => m.kind === 'idea') && <span><i className="key blue" />your move's threat or idea</span>}
            {marks.some((m) => m.kind === 'stopped') && <span><i className="key yellow" />{last?.yours ? 'threat you stopped' : 'your threat they stopped'}</span>}
            {guide.length > 0 && <span><i className="key green" />your move</span>}
          </p>
        )}
      </div>
      <div className="coach-panel">
        <div className="panel-head"><h2 title={title ?? drill.opening}>{title ?? drill.opening}</h2><span className="muted">{guided ? 'Learning' : drill.kind === 'engine' ? 'Best moves' : 'Human replies'}</span></div>
        <Coach status={status} message={message} color={drill.color} />
        {last?.reason && !wrong && !finished && <p className="muted small-print">{infoLine(last)}</p>}
        <Progress label={progressLabel ?? 'Your moves'} value={yourDone} max={yourMoves} />
        <div className="big-actions">
          {finished ? <>
            <button className="go" onClick={() => { stopSpeaking(); looking.current = true; setPlayOn(true); }}>Play the game out from here</button>
            <button onClick={() => { stopSpeaking(); onDone(outcome); }}>{autoNext ? 'Skip to the next step' : 'Done'}</button>
          </>
            : wrong ? <><button className="retry" onClick={retry}><IconRetry />Retry</button><button onClick={showMove}><IconEye />Show move</button></>
              : guided ? null
                : <><button onClick={giveHint} disabled={!cur?.yours || hint > 0}><IconBulb />Hint</button><button onClick={showMove} disabled={!cur?.yours}><IconEye />Show move</button></>}
        </div>
        {finished && after && (
          <PlansPanel after={after} open={planIdx !== null} chosen={planIdx} step={planStep} playing={playingPlan}
            onOpen={() => choosePlan(planIdx ?? 0)} onChoose={choosePlan}
            onPlay={() => { looking.current = true; stopSpeaking(); if (plan && planStep >= plan.moves.length) setPlanStep(0); setPlayingPlan(true); }}
            onReset={() => { setPlayingPlan(false); setPlanStep(0); }} />
        )}
        {history.length > 0 && (
          <details className="more-why"><summary>Moves so far, in short (open one for the full detail)</summary>
            <ol className="move-briefs">
              {history.map(({ p, i }) => (
                <li key={i} className={p.yours ? 'yours' : ''}>
                  <details><summary>{i % 2 ? `${(i + 1) / 2}...` : `${i / 2 + 1}.`} {saidMove(briefs[i])}</summary><Reasoning ply={p} /></details>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </div>
  );
}

/** Middlegame plans after the line: pick one to see its arrows and reasons, or play it through on the board. */
function PlansPanel({ after, open, chosen, step, playing, onOpen, onChoose, onPlay, onReset }: {
  after: NonNullable<DrillLine['after']>; open: boolean; chosen: number | null; step: number; playing: boolean;
  onOpen: () => void; onChoose: (i: number) => void; onPlay: () => void; onReset: () => void;
}) {
  if (!open) return <button className="plans-open" onClick={onOpen}>Show the middlegame plans from here</button>;
  const plan = chosen !== null ? after.plans[chosen] : undefined;
  return (
    <section className="plans" aria-label="Plans after the line">
      <h3>Plans from here</h3>
      {after.reply && <p className="muted">After their most common reply, {after.reply.san}{after.reply.share ? ` (${pctText(after.reply.share)} at your level)` : ''}.</p>}
      <div className="plan-tabs" role="tablist">
        {after.plans.map((p, i) => <button key={i} role="tab" aria-selected={chosen === i} className={chosen === i ? 'on' : ''} onClick={() => onChoose(i)}>{p.title}</button>)}
      </div>
      {plan && (
        <>
          <ol className="plan-steps">{plan.steps.map((t, i) => <li key={i}>{t}</li>)}</ol>
          <p className="muted small-print">Stockfish's line: {plan.moves.map((m, i) => <span key={i} className={i < step ? 'played' : ''}>{m.san} </span>)}</p>
          <div className="row">
            <button onClick={onPlay} disabled={playing}>{step >= plan.moves.length ? 'Play it again' : step ? 'Carry on' : 'Play it through'}</button>
            <button onClick={onReset} disabled={!step}>Back to the start</button>
          </div>
        </>
      )}
    </section>
  );
}
