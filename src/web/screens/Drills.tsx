import { useMemo, useRef, useState } from 'react';
import { dueDrills, mistakeDrill, openingDrill, review, type Drill } from '../../core/drills';
import { allMistakes } from '../../core/playerModel';
import { openingGroups, puzzleList, buildOpeningLines, type DrillMode, type OpeningGroup, type OpeningLine, type PuzzleItem } from '../../core/train';
import { CONCEPT_LABELS, type Concept } from '../../core/types';
import { useStore, type Data } from '../store';
import { useNav } from '../main';
import { Puzzle } from '../Puzzle';
import { PuzzleTrainer, LineTrainer } from '../Trainers';
import { playEngine, bestHuman } from '../engines';
import { Waiting } from '../Waiting';

export const allDrills = (d: Data): Drill[] => [...allMistakes(d.reports).map(mistakeDrill), ...d.repertoire.map(openingDrill)];
const MODE_HELP: Record<DrillMode, string> = {
  human: 'Any sound move counts, and you learn the moves strong human players actually choose. Best for practical play.',
  engine: "Only Stockfish's top moves count (within 2 points of winning chances). Best for learning precise lines.",
};
const lineKey = (g: OpeningGroup, mode: DrillMode, level: number) => `${g.color}|${g.name}|${mode}|${Math.round(level / 100) * 100}`;

export function Drills({ start }: { start?: string }) {
  const { data, update } = useStore();
  const { go } = useNav();
  const [view, setView] = useState<string>(start === 'openings' || start === 'review' ? start : 'puzzles');
  const mode: DrillMode = data.settings.drillMode ?? 'human';
  const setMode = (m: DrillMode) => update((d) => ({ settings: { ...d.settings, drillMode: m } }));
  const hasGames = data.games.some((g) => g.source !== 'coach');

  return (
    <div className="drills">
      <header className="page-head">
        <h1>Drills</h1>
        <div className="mode">
          <span>Train with</span>
          <div className="segmented" role="radiogroup" aria-label="Drill style">
            <button role="radio" aria-checked={mode === 'human'} className={mode === 'human' ? 'on' : ''} onClick={() => setMode('human')}>Human moves</button>
            <button role="radio" aria-checked={mode === 'engine'} className={mode === 'engine' ? 'on' : ''} onClick={() => setMode('engine')}>Computer moves</button>
          </div>
        </div>
        <p className="muted">{MODE_HELP[mode]}</p>
        <div className="tabs" role="tablist">
          {[['puzzles', 'My puzzles'], ['openings', 'My openings'], ['review', 'Due reviews']].map(([k, label]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{label}</button>)}
        </div>
      </header>
      {!hasGames && <section className="empty"><p>Drills are built from your own games.</p><button className="primary" onClick={() => go('Games')}>Import my games</button></section>}
      {hasGames && view === 'puzzles' && <Puzzles mode={mode} />}
      {hasGames && view === 'openings' && <Openings mode={mode} />}
      {view === 'review' && <Review />}
    </div>
  );
}

function Puzzles({ mode }: { mode: DrillMode }) {
  const { data, update } = useStore();
  const [theme, setTheme] = useState<Concept | 'all'>('all');
  const [active, setActive] = useState<PuzzleItem | null>(null);
  const [solvedNow, setSolvedNow] = useState(0);
  const items = useMemo(() => puzzleList(allMistakes(data.reports.filter((r) => !r.gameId.startsWith('coach-')))), [data.reports]);
  const counts = new Map<Concept, number>();
  for (const i of items) for (const c of i.concepts) counts.set(c, (counts.get(c) ?? 0) + 1);
  const shown = items.filter((i) => theme === 'all' || i.concepts.includes(theme));
  const status = (id: string) => { const s = data.schedule[id]; return !s ? 'New' : new Date(s.due) <= new Date() ? 'Due' : 'Learned'; };
  // Unsolved and due puzzles first, keeping the priority order.
  const queue = [...shown].sort((a, b) => Number(status(a.id) === 'Learned') - Number(status(b.id) === 'Learned'));

  if (active) {
    const i = queue.findIndex((x) => x.id === active.id);
    return (
      <>
        <div className="row"><button onClick={() => setActive(null)}>Back to the list</button><span className="muted">{solvedNow} done this session</span></div>
        <PuzzleTrainer key={`${active.id}|${mode}`} item={active} mode={mode} level={data.settings.level} onDone={(o) => {
          update((d) => ({ schedule: review(d.schedule, active.id, o) }));
          setSolvedNow((n) => n + 1);
          setActive(queue[i + 1] ?? null);
        }} />
      </>
    );
  }
  if (!items.length) return <p className="muted">No puzzles yet. They appear as your games are analysed.</p>;
  return (
    <section>
      <div className="row between">
        <p className="lede">{items.length} positions where you went wrong, avoidable ones first.</p>
        <button className="primary" onClick={() => setActive(queue[0])}>Start puzzles</button>
      </div>
      <div className="chips" role="radiogroup" aria-label="Theme">
        <button className={theme === 'all' ? 'chip on' : 'chip'} onClick={() => setTheme('all')}>All themes ({items.length})</button>
        {[...counts].sort((a, b) => b[1] - a[1]).map(([c, n]) => <button key={c} className={theme === c ? 'chip on' : 'chip'} onClick={() => setTheme(c)}>{CONCEPT_LABELS[c]} ({n})</button>)}
      </div>
      <div className="table-wrap"><table className="list">
        <thead><tr><th>Game</th><th>You played</th><th>Theme</th><th className="num">Cost</th><th>Status</th><th /></tr></thead>
        <tbody>{queue.slice(0, 60).map((i) => (
          <tr key={i.id}>
            <td>{new Date(i.mistake.playedAt).toLocaleDateString()}, move {i.mistake.fenBefore.split(' ')[5]}</td>
            <td>{i.mistake.moveSan}</td>
            <td>{i.concepts.map((c) => CONCEPT_LABELS[c]).join(', ')}</td>
            <td className="num">{Math.round(i.mistake.loss)}</td>
            <td>{status(i.id)}</td>
            <td><button className="link" onClick={() => setActive(i)}>Solve</button></td>
          </tr>
        ))}</tbody>
      </table></div>
      {queue.length > 60 && <p className="muted">Showing 60 of {queue.length}. Start puzzles to work through all of them.</p>}
    </section>
  );
}

function Openings({ mode }: { mode: DrillMode }) {
  const { data, update } = useStore();
  const groups = useMemo(() => openingGroups(data.games), [data.games]);
  const [building, setBuilding] = useState<string>();
  const [progress, setProgress] = useState('');
  const [built, setBuilt] = useState<{ d: number; t: number }>();
  const [session, setSession] = useState<{ group: OpeningGroup; lines: OpeningLine[]; i: number } | null>(null);
  const alive = useRef(true);
  const level = data.settings.level;

  async function start(g: OpeningGroup) {
    const key = lineKey(g, mode, level);
    let lines = data.openingLines?.[key];
    if (!lines?.length) {
      setBuilding(key); setBuilt(undefined); setProgress('Loading the strongest engines…');
      try {
        lines = await buildOpeningLines(playEngine(), await bestHuman(), g, { level, mode, onProgress: (d, t) => { setBuilt({ d, t }); setProgress(`Building lines: ${Math.min(99, Math.round((100 * d) / t))}%`); } });
        update((d) => ({ openingLines: { ...(d.openingLines ?? {}), [key]: lines! } }));
      } catch (e) { setProgress(`Could not build lines: ${(e as Error).message}`); setBuilding(undefined); return; }
      setBuilding(undefined);
    }
    if (alive.current && lines.length) setSession({ group: g, lines, i: 0 });
  }

  if (session) {
    const line = session.lines[session.i];
    return (
      <>
        <div className="row"><button onClick={() => setSession(null)}>Back to openings</button></div>
        <LineTrainer key={`${line.id}|${session.i}`} line={line} index={session.i} total={session.lines.length} onDone={(o) => {
          update((d) => ({ schedule: review(d.schedule, `l:${line.id}`, o) }));
          setSession(session.i + 1 < session.lines.length ? { ...session, i: session.i + 1 } : null);
        }} />
      </>
    );
  }
  if (!groups.length) return <p className="muted">No opening has come up in two or more of your games yet.</p>;
  const side = (c: 'w' | 'b') => groups.filter((g) => g.color === c);
  const list = (c: 'w' | 'b') => (
    <section key={c}>
      <h2>As {c === 'w' ? 'White' : 'Black'}</h2>
      <div className="table-wrap"><table className="list">
        <thead><tr><th>Opening</th><th>Starts with</th><th className="num">Games</th><th className="num">Score</th><th /></tr></thead>
        <tbody>{side(c).map((g) => {
          const key = lineKey(g, mode, level);
          return (
            <tr key={key}>
              <td>{g.name}</td>
              <td className="muted">{g.rootSan.map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`)).join(' ')}</td>
              <td className="num">{g.games}</td>
              <td className="num">{g.score}%</td>
              <td>{building === key ? <Waiting label={progress} value={built?.d} max={built?.t} estimateMs={built ? undefined : 8000} /> : <button className="link" disabled={!!building} onClick={() => start(g)}>{data.openingLines?.[key] ? 'Drill' : 'Build and drill'}</button>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </section>
  );
  return (
    <>
      <p className="lede">Each drill teaches the lines most often played against you at your level (predicted by Maia-3, which learned from Lichess games), then a few lines of best play from Stockfish. Your own moves follow the style chosen above.</p>
      {side('w').length > 0 && list('w')}
      {side('b').length > 0 && list('b')}
    </>
  );
}

function Review() {
  const { data, update } = useStore();
  const [current, setCurrent] = useState<Drill | null>(() => dueDrills(allDrills(data), data.schedule)[0] ?? null);
  const [solved, setSolved] = useState(0);
  if (!current) return <p className="muted">{solved ? `Done for now: ${solved} reviewed.` : 'Nothing is due. Solve puzzles or drill openings and they come back here on a schedule.'}</p>;
  return (
    <>
      <p className="muted">Quick single-move reviews, scheduled by spaced repetition. Reviewed this session: {solved}</p>
      <Puzzle key={`${current.id}:${solved}`} fen={current.fen} answers={current.answers} title={current.title} strict={current.kind === 'opening'} context={current.context}
        onDone={(o) => {
          const schedule = review(data.schedule, current.id, o);
          update(() => ({ schedule }));
          setSolved((s) => s + 1);
          setCurrent(dueDrills(allDrills(data), schedule).find((d) => d.id !== current.id) ?? null);
        }} />
    </>
  );
}
