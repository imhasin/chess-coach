import { useEffect, useMemo, useRef, useState } from 'react';
import { dueDrills, mistakeDrill, review, type Drill } from '../../core/drills';
import { allMistakes } from '../../core/playerModel';
import { openingGroups, puzzleList, facedLines, buildDrill, type DrillMode, type OpeningGroup, type FacedLine, type DrillLine, type PuzzleItem } from '../../core/train';
import { CONCEPT_LABELS, type Concept } from '../../core/types';
import { useStore, type Data } from '../store';
import { useNav } from '../main';
import { Puzzle } from '../Puzzle';
import { PuzzleTrainer } from '../Trainers';
import { DrillTrainer } from '../LineTrainer';
import { canSpeak } from '../voice';
import { playEngine, bestHuman, bestMoveEngine } from '../engines';
import { Waiting } from '../Waiting';
import { NewOpenings } from './NewOpenings';
import { OpeningMap } from '../OpeningMap';
import { CourseCard, CourseRunner, drillKey } from '../Course';
import { Endgames } from './Endgames';
import { Library } from './Library';
import { openingIndex } from '../../core/openingDb';

// Quick reviews are your mistakes only; openings are trained as whole lines on the openings page.
export const allDrills = (d: Data): Drill[] => allMistakes(d.reports).map(mistakeDrill);
const MODE_HELP: Record<DrillMode, string> = {
  human: 'Any sound move counts, and you learn the moves strong human players actually choose. Best for practical play.',
  engine: "Only Stockfish's top moves count (within 2 points of winning chances). Best for learning precise lines.",
};
const TABS = [['puzzles', 'My puzzles'], ['library', 'Puzzle library'], ['openings', 'My openings'], ['new', 'New openings'], ['endgames', 'Endgames'], ['review', 'Due reviews']] as const;
const NEEDS_GAMES = new Set(['puzzles', 'openings']);

export function Drills({ start }: { start?: string }) {
  const { data, update } = useStore();
  const { go } = useNav();
  const [view, setView] = useState<string>(start && TABS.some(([k]) => k === start) ? start : 'puzzles');
  const mode: DrillMode = data.settings.drillMode ?? 'human';
  const setMode = (m: DrillMode) => update((d) => ({ settings: { ...d.settings, drillMode: m } }));
  const hasGames = data.games.some((g) => g.source !== 'coach');

  return (
    <div className="drills">
      <header className="page-head">
        <h1>Drills</h1>
        {view === 'puzzles' && <><div className="mode">
          <span>Train with</span>
          <div className="segmented" role="radiogroup" aria-label="Drill style">
            <button role="radio" aria-checked={mode === 'human'} className={mode === 'human' ? 'on' : ''} onClick={() => setMode('human')}>Human moves</button>
            <button role="radio" aria-checked={mode === 'engine'} className={mode === 'engine' ? 'on' : ''} onClick={() => setMode('engine')}>Computer moves</button>
          </div>
        </div>
        <p className="muted">{MODE_HELP[mode]}</p></>}
        <div className="tabs" role="tablist">
          {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{label}</button>)}
        </div>
      </header>
      {!hasGames && NEEDS_GAMES.has(view) && <section className="empty"><p>Drills are built from your own games.</p><button className="primary" onClick={() => go('Games')}>Import my games</button></section>}
      {hasGames && view === 'puzzles' && <Puzzles mode={mode} />}
      {hasGames && view === 'openings' && <Openings />}
      {view === 'library' && <Library />}
      {view === 'new' && <NewOpenings />}
      {view === 'endgames' && <Endgames />}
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

function Openings() {
  const { data } = useStore();
  const groups = useMemo(() => openingGroups(data.games), [data.games]);
  const [open, setOpen] = useState<OpeningGroup | null>(null);
  if (open) return <OpeningPage group={open} onBack={() => setOpen(null)} />;
  if (!groups.length) return <p className="muted">No opening has come up in two or more of your games yet.</p>;
  const side = (c: 'w' | 'b') => groups.filter((g) => g.color === c);
  return (
    <>
      <p className="lede">Pick an opening to see the lines you face in it, ranked by how often, and drill each one from move 1: with Stockfish's best moves, or against the moves human opponents actually play.</p>
      {(['w', 'b'] as const).filter((c) => side(c).length).map((c) => (
        <section key={c}>
          <h2>As {c === 'w' ? 'White' : 'Black'}</h2>
          <div className="table-wrap"><table className="list">
            <thead><tr><th>Opening</th><th>Starts with</th><th className="num">Your games</th><th className="num">Score</th><th /></tr></thead>
            <tbody>{side(c).map((g) => (
              <tr key={`${g.color}|${g.name}`}>
                <td>{g.name}</td>
                <td className="muted">{g.rootSan.map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`)).join(' ')}</td>
                <td className="num">{g.games}</td>
                <td className="num">{g.score}%</td>
                <td><button className="link" onClick={() => setOpen(g)}>Open</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      ))}
    </>
  );
}


/** One opening: the lines you face, ranked, each with two kinds of drill. */
export function OpeningPage({ group, onBack }: { group: OpeningGroup; onBack: () => void }) {
  const { data, update } = useStore();
  const level = data.settings.level;
  const [lines, setLines] = useState<FacedLine[] | null>(null);
  const [error, setError] = useState('');
  const [building, setBuilding] = useState<{ key: string; d: number; t: number } | null>(null);
  const [active, setActive] = useState<DrillLine | null>(null);
  const [inCourse, setInCourse] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    (async () => {
      try { const ls = await facedLines(data.games, group, await bestHuman(), level, { engine: bestMoveEngine() }); if (alive.current) setLines(ls); }
      catch (e) { if (alive.current) setError(`Could not work out the lines: ${(e as Error).message}`); }
    })();
  }, [group.name, group.color, level]);

  async function start(line: FacedLine, kind: 'engine' | 'human') {
    const key = drillKey(line.id, kind, level);
    let drill = data.openingDrills?.[key];
    if (!drill) {
      setBuilding({ key, d: 0, t: 20 });
      try {
        drill = await buildDrill(playEngine(), await bestHuman(), line, kind, level, { names: await openingIndex().catch(() => undefined), onProgress: (d, t) => alive.current && setBuilding({ key, d, t }) });
        update((d) => ({ openingDrills: { ...(d.openingDrills ?? {}), [key]: drill! } }));
      } catch (e) { setError(`Could not build the drill: ${(e as Error).message}`); setBuilding(null); return; }
      setBuilding(null);
    }
    if (alive.current) setActive(drill);
  }

  if (inCourse && lines) return <CourseRunner group={group} lines={lines} onExit={() => setInCourse(false)} />;
  if (active) {
    return (
      <>
        <div className="row"><button onClick={() => setActive(null)}>Back to {group.name}</button></div>
        <DrillTrainer key={active.id} drill={active} voice={!!data.settings.voice && canSpeak()} onDone={(o) => {
          update((d) => ({ schedule: review(d.schedule, `l:${active.id}`, o) }));
          setActive(null);
        }} />
      </>
    );
  }
  const status = (id: string) => { const s = data.schedule[`l:${id}`]; return !s ? '' : new Date(s.due) <= new Date() ? 'due' : 'learned'; };
  return (
    <section className="opening-page">
      <div className="row"><button onClick={onBack}>Back</button></div>
      <h2>{group.name} as {group.color === 'w' ? 'White' : 'Black'}</h2>
      {group.forced
        ? <p className="lede">A new opening for you. The lines branch on what your opponents near {level} play (Maia-3, plus any of your games that started this way), and your moves are Stockfish's best. Arrows show where the lines go; thicker branches happen more often.</p>
        : <p className="lede">{group.games} of your games, {group.score}% score. The lines branch on the replies you meet (your games, filled in with what players near {level} play), and after the opening's own moves your moves are Stockfish's best. Thicker branches happen more often.</p>}
      <div className="row">
        <span className="muted">Voice explanations</span>
        {canSpeak() ? <button aria-pressed={!!data.settings.voice} className={data.settings.voice ? 'toggle on' : 'toggle'} onClick={() => update((d) => ({ settings: { ...d.settings, voice: !d.settings.voice } }))}>{data.settings.voice ? 'Voice coach on' : 'Voice coach off'}</button> : <span className="muted">not available in this browser</span>}
      </div>
      {error && <p className="error">{error}</p>}
      {!lines && !error && <Waiting label="Finding the lines you face, with Stockfish's best moves for you…" estimateMs={15000} />}
      {lines && lines.length > 0 && <CourseCard group={group} lines={lines} onStart={() => setInCourse(true)} />}
      {lines && lines.length > 0 && <h3 className="map-title">Explore the lines yourself</h3>}
      {lines && lines.length > 0 && (
        <OpeningMap lines={lines} color={group.color} level={level} voice={!!data.settings.voice && canSpeak()} drillButtons={(l) => {
          const kEngine = drillKey(l.id, 'engine', level), kHuman = drillKey(l.id, 'human', level);
          return building && (building.key === kEngine || building.key === kHuman)
            ? <Waiting label="Preparing the line with explanations…" value={building.d} max={building.t} />
            : <>
              <button disabled={!!building} onClick={() => start(l, 'engine')} title="Your moves are Stockfish's best; your opponent plays what players near your level play most.">Drill the main line{status(`${l.id}|engine`) === 'due' ? ' (due)' : status(`${l.id}|engine`) ? ' ✓' : ''}</button>
              <button disabled={!!building} onClick={() => start(l, 'human')} title="Your moves are Stockfish's best; your opponent tries another common reply from players near your level.">Drill another reply{status(`${l.id}|human`) === 'due' ? ' (due)' : status(`${l.id}|human`) ? ' ✓' : ''}</button>
            </>;
        }} />
      )}
      {lines && !lines.length && <p className="muted">No lines found for this opening yet.</p>}
      <p className="muted">In every drill your moves are Stockfish's best and your opponent plays like players near {level}: the main line follows their most common replies, the other drill tries another common reply. Moves that leave the best line are flagged so you learn how to punish them. Every move comes with its reasons and arrows, and each line ends with middlegame plans.</p>
    </section>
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
