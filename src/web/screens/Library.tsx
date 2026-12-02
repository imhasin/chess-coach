import { useEffect, useMemo, useRef, useState } from 'react';
import { get, set } from 'idb-keyval';
import { Chess } from 'chess.js';
import { THEMES, DIFFICULTIES, difficultyFor, parseLichessPuzzle, checkPuzzleMove, themesFor, trainingUrl, type Difficulty, type LibraryPuzzle } from '../../core/library';
import { weaknesses } from '../../core/playerModel';
import { applyUci } from '../../core/chess';
import { explainMove } from '../../core/why';
import type { Color } from '../../core/types';
import { useStore } from '../store';
import { Board } from '../Board';
import { Waiting } from '../Waiting';
import { canSpeak, speak } from '../voice';

const QUEUE_KEY = 'chess-coach-puzzle-queue';
const MAX_QUEUE = 40;

/** One puzzle from the Lichess puzzle API (free, no account), checked before use. */
async function fetchPuzzle(theme: string, difficulty: Difficulty): Promise<LibraryPuzzle> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const url = `https://lichess.org/api/puzzle/next?angle=${encodeURIComponent(theme)}&difficulty=${encodeURIComponent(difficulty)}`;
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } });
    if (res.status === 429) throw new Error('Lichess asked us to slow down. Wait a minute and try again.');
    if (!res.ok) throw new Error(`Lichess answered ${res.status}.`);
    const text = await res.text();
    if (text.length > 100_000) throw new Error('The puzzle was unexpectedly large.');
    const p = parseLichessPuzzle(JSON.parse(text));
    if (!p) throw new Error('The puzzle did not pass the checks.');
    return p;
  } finally { clearTimeout(timer); }
}

type Queue = Record<string, LibraryPuzzle[]>;
const queueKey = (theme: string, d: Difficulty) => `${theme}|${d}`;

export function Library() {
  const { data, update } = useStore();
  const level = data.settings.level;
  const weak = useMemo(() => weaknesses(data.reports).map((w) => w.concept), [data.reports]);
  const forYou = useMemo(() => themesFor(weak), [weak]);
  const [theme, setTheme] = useState<string>(forYou[0] ?? 'mix');
  const [difficulty, setDifficulty] = useState<Difficulty>(difficultyFor(level));
  const [puzzle, setPuzzle] = useState<LibraryPuzzle | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const queue = useRef<Queue>({});
  const alive = useRef(true);
  useEffect(() => { alive.current = true; get(QUEUE_KEY).then((q) => { if (q && typeof q === 'object') queue.current = q as Queue; }).catch(() => {}); return () => { alive.current = false; }; }, []);
  const stats = data.library ?? { solved: 0, failed: 0, seen: [] };

  async function next() {
    setError(''); setLoading(true);
    const k = queueKey(theme, difficulty);
    try {
      const seen = new Set(stats.seen);
      let p = (queue.current[k] ?? []).find((x) => !seen.has(x.id));
      queue.current[k] = (queue.current[k] ?? []).filter((x) => x !== p && !seen.has(x.id));
      // Lichess sometimes repeats a puzzle; ask again a few times for an unseen one.
      for (let i = 0; !p && i < 4; i++) { const x = await fetchPuzzle(theme, difficulty); if (!seen.has(x.id)) p = x; }
      if (!alive.current) return;
      if (!p) throw new Error('No new puzzle came back. Try another theme.');
      setPuzzle(p);
      // Fetch one ahead so the next puzzle is ready, and keep it for offline use.
      fetchPuzzle(theme, difficulty).then((x) => {
        const list = (queue.current[k] ?? []).filter((y) => y.id !== x.id);
        queue.current[k] = [...list, x].slice(-MAX_QUEUE);
        set(QUEUE_KEY, queue.current).catch(() => {});
      }).catch(() => {});
    } catch (e) { if (alive.current) setError((e as Error).message); }
    if (alive.current) setLoading(false);
  }

  function record(solved: boolean, id: string) {
    update((d) => {
      const s = d.library ?? { solved: 0, failed: 0, seen: [] };
      return { library: { solved: s.solved + (solved ? 1 : 0), failed: s.failed + (solved ? 0 : 1), seen: [...s.seen.filter((x) => x !== id), id].slice(-500) } };
    });
  }

  if (puzzle) {
    return (
      <>
        <div className="row"><button onClick={() => setPuzzle(null)}>Back to the library</button><span className="muted">{stats.solved} solved, {stats.failed} missed</span></div>
        <LibraryTrainer key={puzzle.id} puzzle={puzzle} voice={!!data.settings.voice && canSpeak()} onResult={(ok) => record(ok, puzzle.id)} onNext={next} loadingNext={loading} />
        {error && <p className="error">{error}</p>}
      </>
    );
  }
  const chip = (t: string) => <button key={t} className={theme === t ? 'chip on' : 'chip'} onClick={() => setTheme(t)}>{THEMES[t] ?? t}</button>;
  return (
    <section>
      <p className="lede">Millions of puzzles from real games, from the free Lichess puzzle database. Pick a theme, or start with the ones picked from your mistakes.</p>
      {forYou.length > 0 && <><h3>For you</h3><div className="chips" role="radiogroup" aria-label="Themes for you">{forYou.map(chip)}</div></>}
      <h3>All themes</h3>
      <div className="chips" role="radiogroup" aria-label="Theme">{Object.keys(THEMES).filter((t) => !forYou.includes(t)).map(chip)}</div>
      <div className="row">
        <label>Difficulty <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>
          {DIFFICULTIES.map((d) => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}{d === difficultyFor(level) ? ' (your level)' : ''}</option>)}
        </select></label>
        <button className="primary" onClick={next} disabled={loading}>Start puzzles</button>
      </div>
      {loading && <Waiting label="Getting a puzzle from Lichess…" estimateMs={1500} />}
      {error && <p className="error">{error}</p>}
      <p className="muted">{stats.solved} solved, {stats.failed} missed so far. Difficulty is relative to a 1500 puzzle rating, because the app does not sign in to Lichess.</p>
    </section>
  );
}

function LibraryTrainer({ puzzle, voice, onResult, onNext, loadingNext }: { puzzle: LibraryPuzzle; voice: boolean; onResult: (ok: boolean) => void; onNext: () => void; loadingNext: boolean }) {
  const me = puzzle.fen.split(' ')[1] as Color;
  const [step, setStep] = useState(0);
  const [fen, setFen] = useState(puzzle.fen);
  const [shown, setShown] = useState(puzzle.fen);
  const [lastMove, setLastMove] = useState(puzzle.lastMove);
  const [state, setState] = useState<'try' | 'solved' | 'failed'>('try');
  const [message, setMessage] = useState(`${me === 'w' ? 'White' : 'Black'} to move. Find the best move.`);
  const [why, setWhy] = useState<string[]>([]);
  const [hint, setHint] = useState<string>();
  const missed = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  function attempt(uci: string) {
    if (state !== 'try') return;
    const expected = puzzle.solution[step];
    const g = new Chess(fen);
    const m = applyUci(g, uci);
    if (!m) return;
    if (checkPuzzleMove(fen, uci, expected) === 'wrong') {
      if (!missed.current) { missed.current = true; onResult(false); }
      setShown(g.fen()); setLastMove(uci);
      setMessage(`${m.san} is not it. Try again, or show the answer.`);
      setTimeout(() => { if (alive.current) { setShown(fen); setLastMove(undefined); } }, 700);
      return;
    }
    const reasons = explainMove(fen, uci);
    setWhy(reasons); setHint(undefined);
    if (g.isCheckmate() || step + 1 >= puzzle.solution.length) {
      setFen(g.fen()); setShown(g.fen()); setLastMove(uci); setState('solved');
      const msg = `${m.san}. Solved${missed.current ? ' (after a miss)' : ''}.`;
      setMessage(msg);
      if (!missed.current) onResult(true);
      if (voice) speak([msg, ...reasons].join(' '));
      return;
    }
    const reply = puzzle.solution[step + 1];
    const r = applyUci(g, reply)!;
    setFen(g.fen()); setShown(g.fen()); setLastMove(reply); setStep(step + 2);
    const msg = `${m.san}, good. ${r.san} was the reply. Keep going.`;
    setMessage(msg);
    if (voice) speak(msg);
  }
  function reveal() {
    if (!missed.current) { missed.current = true; onResult(false); }
    const g = new Chess(fen);
    const sans: string[] = [];
    for (const u of puzzle.solution.slice(step)) { const m = applyUci(g, u); if (m) sans.push(m.san); }
    setState('failed'); setFen(g.fen()); setShown(g.fen());
    setMessage(`The solution: ${sans.join(' ')}.`);
  }
  const url = trainingUrl(puzzle.id);
  return (
    <div className="trainer">
      <Board fen={shown} orientation={me} interactive={state === 'try'} lastMove={lastMove} onMove={attempt} arrows={hint ? [{ uci: hint, brush: 'green' }] : []} />
      <div className="trainer-panel">
        <h2>Puzzle {puzzle.rating}</h2>
        <p className="muted">{puzzle.themes.map((t) => THEMES[t] ?? t).join(', ')}</p>
        <p role="status" className={state === 'solved' ? 'good' : ''}>{message}</p>
        {why.length > 0 && <div className="why">{why.map((w) => <p key={w}>{w}</p>)}</div>}
        <div className="row">
          {state === 'try' && !hint && <button onClick={() => setHint(puzzle.solution[step].slice(0, 2) + puzzle.solution[step].slice(0, 2))}>Hint</button>}
          {state === 'try' && <button onClick={reveal}>Show answer</button>}
          {state !== 'try' && <button className="primary" onClick={onNext} disabled={loadingNext}>Next puzzle</button>}
        </div>
        {hint && <p className="muted">Hint: the piece on {hint.slice(0, 2)} moves.</p>}
        {loadingNext && <Waiting label="Getting the next puzzle…" estimateMs={1500} />}
        {url && state !== 'try' && <p className="muted"><a href={url} target="_blank" rel="noopener noreferrer">Open this puzzle on Lichess</a></p>}
      </div>
    </div>
  );
}
