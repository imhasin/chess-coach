import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { applyUci } from '../../core/chess';
import { assessMove } from '../../core/verdict';
import { chooseBotMove } from '../../core/bot';
import { VERDICT_TITLE, templateComment, validateReview } from '../../core/explain';
import { buildTree, botOpeningWeights } from '../../core/openings';
import { weaknesses, historyNote, focusTheme } from '../../core/playerModel';
import { CONCEPT_LABELS, type Color, type MoveAssessment } from '../../core/types';
import type { Mistake } from '../../core/analysis';
import { Board } from '../Board';
import { playEngine, bestHuman as human, preloadStrongEngine } from '../engines';
import { comment, askAI, aiSource, startDevice, type Comment } from '../coach';
import { useStore, useShowEval } from '../store';
import { cardAt, openingSummary } from '../../core/pipeline';
import { suggestIdeas, parseIdea, judgeIdea, type Idea, type IdeaVerdict, type Arrow } from '../../core/idea';
import { endgameNote } from '../../core/phaseNote';
import { speak, stopSpeaking, canSpeak, canListen, listen } from '../voice';
import { Waiting } from '../Waiting';

export type Mode = 'teach' | 'spar' | 'exam';
interface Entry { ply: number; a: MoveAssessment; c: Comment; disagreed?: boolean; plan?: string; verdict?: IdeaVerdict }
const TONE: Record<IdeaVerdict['tone'], string> = { good: 'Your idea works', partly: 'Partly right', flawed: 'The idea has a hole' };
const toUciArrow = (a: Arrow) => ({ uci: a.from + a.to, brush: a.brush });
const MODE_HELP: Record<Mode, string> = {
  teach: 'The coach stops you at important mistakes and lets you try again.',
  spar: 'The coach stays quiet until the game ends, then reviews it.',
  exam: 'No help. The result is reviewed afterwards and counts toward your progress.',
};

export function Play() {
  const { data } = useStore();
  const [mode, setMode] = useState<Mode>('teach');
  const [side, setSide] = useState<Color>('w');
  const [opponent, setOpponent] = useState<'human' | 'engine'>('human');
  const [started, setStarted] = useState(0);
  const level = data.settings.level;
  const weak = useMemo(() => weaknesses(data.reports), [data.reports]);
  if (started) return <PlayGame key={started} mode={mode} side={side} opponent={opponent} onExit={() => setStarted(0)} />;
  return (
    <div className="card narrow">
      <h2>Play with your coach</h2>
      {data.games.some((g) => g.source !== 'coach') && (() => {
        const faced = openingSummary(data.games, side).slice(0, 3);
        return <p data-testid="coach-profile">Set up from {data.games.filter((g) => g.source !== 'coach').length} of your games ({data.reports.length} analysed). Level {level}.{faced.length ? ` With ${side === 'w' ? 'White' : 'Black'} you most often play: ${faced.map((o) => o.name).join(', ')}.` : ''}</p>;
      })()}
      <label>Mode <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}><option value="teach">Teach</option><option value="spar">Spar</option><option value="exam">Exam</option></select></label>
      <p className="muted">{MODE_HELP[mode]}</p>
      <label>You play <select value={side} onChange={(e) => setSide(e.target.value as Color)}><option value="w">White</option><option value="b">Black</option></select></label>
      <label>Opponent <select value={opponent} onChange={(e) => setOpponent(e.target.value as 'human' | 'engine')}><option value="human">Human-like, around {level}</option><option value="engine">Stockfish at full strength</option></select></label>
      <p className="muted">{weak.length ? 'The human-like opponent leans toward your openings and weak spots. The theme stays hidden until the game ends.' : 'Import and analyse games to have the opponent target your weak spots.'}</p>
      <button className="primary" onClick={() => setStarted(Date.now())}>Start game</button>
    </div>
  );
}

/**
 * A game against the coach. It can start from a position reached in a drill
 * (`startMoves` from move 1): then only the moves after it are coached and reviewed,
 * and the coach says when the game reaches the endgame.
 */
export function PlayGame({ mode, side, opponent, startMoves, intro, onExit, exitLabel = 'New game' }: {
  mode: Mode; side: Color; opponent: 'human' | 'engine'; startMoves?: string[];
  /** said and shown when the game starts */ intro?: string;
  onExit: () => void; exitLabel?: string;
}) {
  const showEval = useShowEval();
  const { data, update } = useStore();
  const started = true;
  const startLen = startMoves?.length ?? 0;
  const [moves, setMoves] = useState<string[]>(startMoves ?? []);
  const [log, setLog] = useState<Entry[]>([]);
  const [held, setHeld] = useState<Entry | null>(null);
  const [reveal, setReveal] = useState<0 | 1 | 2>(0);
  const [idea, setIdea] = useState('');
  const [view, setView] = useState<'mine' | 'better'>('mine');
  const [focusEntry, setFocusEntry] = useState<Entry | null>(null);
  const [listening, setListening] = useState<(() => void) | null>(null);
  const [heard, setHeard] = useState('');
  const voiceOn = !!data.settings.voice && canSpeak();
  const toggleVoice = () => { if (voiceOn) stopSpeaking(); update((d) => ({ settings: { ...d.settings, voice: !d.settings.voice } })); };
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [resigned, setResigned] = useState(false);
  const [summary, setSummary] = useState('');
  const [retry, setRetry] = useState(0);
  /** Bumped on every new game or takeback so late engine replies are ignored. */
  const generation = useRef(0);
  const gameId = useRef('');
  const level = data.settings.level;

  const game = useMemo(() => { const g = new Chess(); moves.forEach((m) => applyUci(g, m)); return g; }, [moves]);
  const over = started && (resigned || game.isGameOver());
  const myTurn = started && !over && game.turn() === side;
  const weak = useMemo(() => weaknesses(data.reports), [data.reports]);
  const openingWeights = useMemo(() => botOpeningWeights([buildTree(data.games.filter((g) => g.source !== 'coach'), side)]), [data.games, side]);

  // A new game each time this mounts.
  useEffect(() => {
    if (data.settings.useClaude) startDevice().catch(() => {});
    preloadStrongEngine(); human().catch(() => {});
    generation.current++;
    gameId.current = `coach-${Date.now()}`;
    if (intro && voiceOn) speak(intro);
    return () => { generation.current++; stopSpeaking(); };
  }, []);

  // When the game reaches the endgame, say what is left on the board.
  const [note, setNote] = useState('');
  useEffect(() => {
    if (moves.length <= startLen) return;
    const before = new Chess(); moves.slice(0, -1).forEach((m) => applyUci(before, m));
    const text = endgameNote(before.fen(), game.fen(), side);
    if (text) { setNote(text); if (voiceOn) speak(text, { queue: true }); }
  }, [moves.length]);

  // Opponent's turn.
  useEffect(() => {
    if (!started || over || held || game.turn() === side || busy === 'coach') return;
    const gen = generation.current;
    setBusy('bot'); setError('');
    (async () => {
      try {
        let uci: string;
        if (opponent === 'engine') uci = (await playEngine().analyse(game.fen(), { depth: 18 }))[0].move;
        else uci = await chooseBotMove(playEngine(), await human(), game.fen(), { level, weaknesses: weak.map((w) => w.concept), openingWeights });
        await new Promise((r) => setTimeout(r, 250));
        if (gen === generation.current) { setMoves((m) => [...m, uci]); setBusy(''); }
      } catch (e) {
        if (gen === generation.current) { setError(`The opponent could not move: ${(e as Error).message}`); setBusy(''); }
      }
    })();
  }, [moves, started, held, over, retry, busy === 'coach']);

  async function onMove(uci: string) {
    if (!myTurn || busy) return;
    const gen = generation.current;
    const fen = game.fen(), priorSan = game.history(), ply = moves.length;
    const next = [...moves, uci];
    setBusy('coach'); setError(''); setMoves(next);
    // Exam games are analysed only once they are over.
    if (mode === 'exam') { setBusy(''); return; }
    try {
      const a = await assessMove(playEngine(), await human(), fen, uci, { level, priorSan });
      const note = historyNote(data.reports, a.findings.map((f) => f.concept));
      const stop = mode === 'teach' && a.loss >= 10 && a.verdict !== 'hard';
      const c = await comment(a, data.settings.useClaude && mode === 'teach', note);
      if (gen !== generation.current) return;
      // Point out a move that leaves your repertoire.
      const card = mode === 'teach' ? cardAt(data.repertoire, fen, side) : undefined;
      const entry = { ply, a, c, plan: card && card.uci !== uci ? card.san : undefined };
      setLog((l) => [...l, entry]);
      if (stop) { setHeld(entry); setReveal(0); setIdea(''); }
    } catch (e) {
      if (gen === generation.current) setError(`The coach could not analyse that move: ${(e as Error).message}`);
    } finally {
      if (gen === generation.current) setBusy('');
    }
  }

  function takeBack() {
    if (!held) return;
    generation.current++;
    setMoves((m) => m.slice(0, held.ply));
    setLog((l) => l.filter((e) => e.ply < held.ply));
    // The first attempt is what shows how you really play, so it is still recorded.
    firstTries.current.push(held);
    setHeld(null); setBusy('');
  }
  const firstTries = useRef<Entry[]>([]);

  /** Checks the player's idea against the position, then words the checked facts. */
  async function explainIdea(chosen: Idea) {
    if (!held) return;
    listening?.(); setListening(null);
    setBusy('idea');
    const verdict = judgeIdea(chosen, held.a);
    const said = chosen.kind === 'other' && !chosen.text ? undefined : (chosen.text ?? chosen.label);
    const c = await comment(held.a, data.settings.useClaude, historyNote(data.reports, held.a.findings.map((f) => f.concept)), said, verdict.points);
    // Without AI wording, the checked points themselves are the coach's answer.
    const text = c.source === 'built-in' ? verdict.points.join(' ') : c.text;
    const entry = { ...held, c: { ...c, text }, verdict };
    setHeld(entry); setReveal(2); setView('mine'); setLog((l) => l.map((e) => (e.ply === entry.ply ? entry : e))); setBusy('');
    if (voiceOn) speak(`${TONE[verdict.tone]}. ${text}`);
  }
  function toggleListen() {
    if (listening) { listening(); setListening(null); return; }
    setHeard('');
    const stop = listen((t) => { setIdea(t); }, (err) => { setListening(null); if (err) setHeard(err); });
    setListening(() => stop);
  }
  function showOnBoard(e: Entry) {
    setFocusEntry({ ...e, verdict: e.verdict ?? judgeIdea({ kind: 'other', label: '' }, e.a) }); setView('mine');
  }
  // Speak the pause question, and the coach's comment on each move when the voice coach is on.
  useEffect(() => { if (held && reveal === 0 && voiceOn) speak(`Wait. Why did you play ${held.a.moveSan}?`); }, [held?.ply]);
  useEffect(() => {
    const e = log[log.length - 1];
    if (voiceOn && e && !held && mode === 'teach' && e.a.loss >= 5) speak(e.c.text);
  }, [log.length]);
  useEffect(() => { if (voiceOn && summary) speak(summary); }, [summary]);

  // When a game ends: analyse anything not yet analysed, then save it.
  const saved = useRef('');
  useEffect(() => {
    if (!over || held || busy || saved.current === gameId.current || !moves.length) return;
    saved.current = gameId.current;
    const gen = generation.current, id = gameId.current;
    const resignedNow = resigned;
    (async () => {
      setBusy('review');
      const entries: Entry[] = [...log];
      try {
        const replay = new Chess();
        for (let ply = 0; ply < moves.length; ply++) {
          const fen = replay.fen(), priorSan = replay.history();
          applyUci(replay, moves[ply]);
          if (ply < startLen || (ply % 2 === 0) !== (side === 'w') || entries.some((e) => e.ply === ply)) continue;
          const a = await assessMove(playEngine(), await human(), fen, moves[ply], { level, priorSan, depth: 12 });
          entries.push({ ply, a, c: await comment(a, false) });
        }
      } catch (e) { setError(`Review stopped early: ${(e as Error).message}`); }
      if (gen !== generation.current) return;
      entries.sort((a, b) => a.ply - b.ply);
      setLog(entries);
      const mistakes: Mistake[] = [...firstTries.current, ...entries].filter((e) => e.a.loss >= 10)
        .map((e, i) => ({ ...e.a, id: `${id}:${e.ply}:${i}`, gameId: id, ply: e.ply, playedAt: Date.now() }));
      const result = resignedNow ? 'loss' : resultOf(moves, side);
      update((d) => ({
        games: [...d.games, { id, source: 'coach', playedAt: Date.now(), color: side, result, timeClass: 'coach', opponent: opponent === 'engine' ? 'Stockfish' : `Maia ${level}`, moves }],
        reports: [...d.reports, { gameId: id, playedAt: Date.now(), mistakes, movesChecked: entries.length }],
      }));
      firstTries.current = [];
      setBusy('');
      if (data.settings.useClaude && mistakes.length && (await aiSource())) {
        try {
          const moments = [...mistakes].sort((a, b) => b.loss - a.loss).slice(0, 3).map((m) => ({ your_move: m.moveSan, better: m.betterSan, facts: m.findings.map((f) => f.text) }));
          const { text } = await askAI('review', { level, max_words: 100, moments });
          // Same fact check as move comments; a failed summary is simply not shown.
          const ok = validateReview(text, moments.map((m, i) => ({ ...m, fenBefore: [...mistakes].sort((a, b) => b.loss - a.loss)[i].fenBefore })), 100).ok;
          if (ok && gen === generation.current) setSummary(text);
        } catch { /* the key moments below still show */ }
      }
    })();
  }, [over, held, busy]);

  const quiet = mode !== 'teach' && !over;
  const latest = log[log.length - 1];
  const focus = focusTheme(weak);
  const key = [...log].filter((e) => e.a.loss >= 10).sort((a, b) => b.a.loss - a.a.loss).slice(0, 3).sort((a, b) => a.ply - b.ply);
  const disagree = (e: Entry) => {
    update((d) => ({ disagreements: [...d.disagreements, { at: Date.now(), fen: e.a.fenBefore, packet: e.c.packet, comment: e.c.text, note: idea }] }));
    setLog((l) => l.map((x) => (x.ply === e.ply ? { ...x, disagreed: true } : x)));
  };
  const entryView = (e: Entry) => (
    <div className={`entry ${e.a.verdict}`}>
      <div className="tag">{VERDICT_TITLE[e.a.verdict]}: {Math.floor(e.ply / 2) + 1}{e.ply % 2 ? '…' : '.'} {e.a.moveSan}</div>
      <p>{e.c.text}</p>
      {e.plan && <p className="muted">Your opening plan here is {e.plan}.</p>}
      <details><summary>Why?</summary>
        <ul>{e.a.findings.map((f) => <li key={f.text}>{f.text}</li>)}</ul>
        {e.a.refutationSan.length > 0 && <p>Engine reply line: {e.a.refutationSan.join(' ')}</p>}
        <p className="muted">Winning chances lost: {e.a.loss.toFixed(0)} points. Chance a {Math.round(e.a.level)} player picks a sound move: {Math.round(e.a.pLevel * 100)}%.</p>
      </details>
      <div className="meta">{e.c.source === 'claude' ? 'Worded by Claude' : e.c.source === 'device' ? 'Worded by on-device AI' : 'Built-in comment'}{e.c.note ? `. ${e.c.note}` : ''}
        <button className="link" disabled={e.disagreed} onClick={() => disagree(e)}>{e.disagreed ? 'Saved' : 'I disagree'}</button></div>
    </div>
  );

  return (
    <div className="split">
      {(() => {
        const shown = held?.verdict ? held : !held && focusEntry ? focusEntry : null;
        const better = view === 'better' && shown?.verdict?.betterArrow;
        const fen = shown ? (better ? shown.a.fenBefore : shown.a.fenAfter) : game.fen();
        const arrows = shown?.verdict ? (better ? [toUciArrow(shown.verdict.betterArrow!)] : shown.verdict.arrows.map(toUciArrow)) : [];
        return <Board evalBar={showEval} fen={fen} orientation={side} interactive={!shown && myTurn && !busy && !held} lastMove={shown ? (better ? undefined : shown.a.moveUci) : moves[moves.length - 1]} onMove={onMove} arrows={arrows} />;
      })()}
      <div className="panel">
        <div className="row">
          <button onClick={() => { generation.current++; firstTries.current = []; onExit(); }}>{exitLabel}</button>
          {!over && <button onClick={() => setResigned(true)} disabled={moves.length <= startLen || !!busy || !!held}>Resign</button>}
          {canSpeak() && <button aria-pressed={voiceOn} className={voiceOn ? 'toggle on' : 'toggle'} onClick={toggleVoice}>{voiceOn ? 'Voice coach on' : 'Voice coach off'}</button>}
        </div>
        {intro && <p className="play-intro">{intro}</p>}
        {mode === 'teach' && focus && !over && !intro && <p className="muted">Focus theme: {focus.label}</p>}
        {note && !over && <div className="entry note" data-testid="phase-note"><div className="tag">Coach</div><p>{note}</p></div>}
        <p role="status" data-testid="status">{error ? '' : busy === 'coach' ? 'Coach is looking…' : busy === 'bot' ? 'Opponent is thinking…' : busy === 'review' ? 'Reviewing your game…' : over ? 'Game over.' : held ? 'Take another look.' : 'Your move.'}</p>
        {!error && busy === 'coach' && <Waiting estimateMs={2500} testId="wait-coach" />}
        {!error && busy === 'bot' && <Waiting estimateMs={1500} testId="wait-bot" />}
        {!error && busy === 'review' && <Waiting estimateMs={Math.max(4000, moves.length * 600)} testId="wait-review" />}
        {error && <p className="error">{error} {!over && <button onClick={() => setRetry((r) => r + 1)}>Retry</button>}</p>}
        {held && (
          <div className="entry habit pause" data-testid="pause">
            <div className="tag">Pause: {held.a.moveSan}</div>
            {reveal < 2 && <>
              <p>Why did you play <strong>{held.a.moveSan}</strong>? Pick what you were going for, or describe it in your own words.</p>
              <div className="chips" role="group" aria-label="Suggested ideas">
                {suggestIdeas(held.a.fenBefore, held.a.moveUci).filter((i) => i.kind !== 'other').map((i) => <button key={i.label} className="chip" disabled={busy === 'idea'} onClick={() => explainIdea(i)}>{i.label}</button>)}
              </div>
              <div className="idea-input">
                <textarea aria-label="Describe your idea" placeholder="Or type it: I wanted to…" value={idea} onChange={(e) => setIdea(e.target.value)} />
                <div className="row">
                  {canListen() && <button onClick={toggleListen} aria-pressed={!!listening} title="Uses your browser's speech recognition, which may send the audio to its provider.">{listening ? 'Stop listening' : 'Say it'}</button>}
                  <button disabled={!idea.trim() || busy === 'idea'} onClick={() => explainIdea(parseIdea(idea, held.a.fenBefore, held.a.moveUci))}>Check my idea</button>
                </div>
                {heard && <p className="muted">{heard}</p>}
              </div>
              {reveal === 1 && <p className="hint">Hint: think about {held.a.findings[0] && held.a.findings[0].concept !== 'positional' ? CONCEPT_LABELS[held.a.findings[0].concept].toLowerCase() : 'what your opponent can do next, and what each of your pieces is doing'}.</p>}
            </>}
            {reveal === 2 && held.verdict && <IdeaFeedback entry={held} view={view} setView={setView} />}
            {busy === 'idea' && <Waiting label="Checking your idea…" estimateMs={2000} />}
            <div className="row">
              <button className="primary" onClick={() => { stopSpeaking(); setView('mine'); takeBack(); }}>Try again</button>
              {reveal === 0 && <button onClick={() => setReveal(1)}>Hint</button>}
              {reveal < 2 && <button onClick={() => explainIdea({ kind: 'other', label: '' })} disabled={busy === 'idea'}>Just show me</button>}
              <button onClick={() => { stopSpeaking(); setView('mine'); setHeld(null); }}>Keep my move</button>
            </div>
            {reveal === 2 && <details><summary>Engine details</summary>{entryView(log.find((e) => e.ply === held.ply) ?? held)}</details>}
          </div>
        )}
        {!held && focusEntry && (
          <div className="entry pause">
            <div className="tag">Move {Math.floor(focusEntry.ply / 2) + 1}: {focusEntry.a.moveSan}</div>
            <IdeaFeedback entry={focusEntry} view={view} setView={setView} />
            <button onClick={() => { setFocusEntry(null); setView('mine'); }}>Back to the game</button>
          </div>
        )}
        {!held && !quiet && !over && latest && entryView(latest)}
        {quiet && <p className="muted">{MODE_HELP[mode]}</p>}
        {over && (
          <>
            {summary && <p className="summary">{summary}</p>}
            <h3>{key.length ? 'Moments that mattered' : busy ? '' : 'No big mistakes found'}</h3>
            {key.map((e) => <div key={e.ply}>{entryView(e.c.text ? e : { ...e, c: { ...e.c, text: templateComment(e.a) } })}<button className="link" onClick={() => showOnBoard(e)}>Show on the board</button></div>)}
            {focus && opponent === 'human' && <p className="muted">The opponent was leaning toward: {focus.label.toLowerCase()}.</p>}
          </>
        )}
        <p className="moves">{game.history().map((s, i) => (i % 2 ? `${s} ` : `${i / 2 + 1}. ${s} `)).join('')}</p>
      </div>
    </div>
  );
}

function resultOf(moves: string[], side: Color): 'win' | 'loss' | 'draw' {
  const g = new Chess();
  moves.forEach((m) => applyUci(g, m));
  return g.isCheckmate() ? (g.turn() === side ? 'loss' : 'win') : 'draw';
}

/** The checked verdict on an idea, with a key for the arrows on the board. */
function IdeaFeedback({ entry, view, setView }: { entry: Entry; view: 'mine' | 'better'; setView: (v: 'mine' | 'better') => void }) {
  const v = entry.verdict!;
  const brushes = new Set(v.arrows.map((a) => a.brush));
  return (
    <div className="idea-feedback">
      <p className={`verdict ${v.tone}`}>{TONE[v.tone]}</p>
      <p>{entry.c.text}</p>
      {entry.c.source !== 'built-in' && <ul className="checked">{v.points.map((p) => <li key={p}>{p}</li>)}</ul>}
      {v.betterArrow && (
        <div className="segmented small" role="radiogroup" aria-label="Board view">
          <button role="radio" aria-checked={view === 'mine'} className={view === 'mine' ? 'on' : ''} onClick={() => setView('mine')}>After your move</button>
          <button role="radio" aria-checked={view === 'better'} className={view === 'better' ? 'on' : ''} onClick={() => setView('better')}>The better move</button>
        </div>
      )}
      <ul className="arrow-key">
        {view === 'mine' && brushes.has('blue') && <li><span className="akey blue" />your idea</li>}
        {view === 'mine' && brushes.has('red') && <li><span className="akey red" />their best answer</li>}
        {view === 'mine' && brushes.has('yellow') && <li><span className="akey yellow" />your piece in danger</li>}
        {view === 'better' && <li><span className="akey green" />better move</li>}
      </ul>
    </div>
  );
}
