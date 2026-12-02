import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { planCourse, nextStep, courseProgress, type Course, type CourseStep } from '../core/course';
import { buildDrill, type DrillLine, type FacedLine, type OpeningGroup } from '../core/train';
import { applyUci } from '../core/chess';
import { review } from '../core/drills';
import { analysisPool, bestHuman } from './engines';
import { useStore, useShowEval } from './store';
import { Board } from './Board';
import { Waiting } from './Waiting';
import { DrillTrainer } from './Trainers';
import { canSpeak, speak, stopSpeaking } from './voice';

export const courseKey = (g: OpeningGroup, level: number) => `${g.color}|${g.name}|${Math.round(level / 100) * 100}`;
export const drillKey = (lineId: string, kind: 'engine' | 'human', level: number) => `${lineId}|${kind}|${Math.round(level / 100) * 100}`;
const pct = (p: number) => `${Math.max(1, Math.round(p * 100))}%`;

/** The course card on an opening page: what will be taught, and one button to start or continue. */
export function CourseCard({ group, lines, onStart }: { group: OpeningGroup; lines: FacedLine[]; onStart: () => void }) {
  const { data } = useStore();
  const level = data.settings.level;
  const course = useMemo(() => planCourse(lines), [lines]);
  const done = data.courses?.[courseKey(group, level)] ?? [];
  const n = courseProgress(course, done), total = course.steps.length;
  const next = nextStep(course, done);
  return (
    <div className="course-card">
      <div>
        <h3>{n === 0 ? 'Learn this opening' : next ? 'Continue the course' : 'Course complete'}</h3>
        <p>The {course.lines.length} most popular line{course.lines.length > 1 ? 's' : ''} at your level, covering {pct(course.cover)} of what players near {level} play against it. Each line is shown with explanations, then you play it with the best moves, and finally against human replies. Your opponent's moves play themselves.</p>
        <Waiting value={n} max={total} />
        <p className="muted">{n} of {total} steps done{next ? `. Next: ${stepName(next, course)}.` : '. Lines come back for review when they are due.'}</p>
      </div>
      <button className="primary" onClick={onStart}>{n === 0 ? 'Start learning' : next ? 'Continue' : 'Go through it again'}</button>
    </div>
  );
}

const stepName = (s: CourseStep, c: Course) => {
  const i = c.lines.indexOf(s.line) + 1;
  return s.kind === 'watch' ? `watch line ${i}` : s.kind === 'engine' ? `play line ${i} with the best moves` : `line ${i} against human replies`;
};

/** Runs the course: builds the drills ahead of time and moves from step to step by itself. */
export function CourseRunner({ group, lines, onExit }: { group: OpeningGroup; lines: FacedLine[]; onExit: () => void }) {
  const { data, update } = useStore();
  const level = data.settings.level;
  const voice = !!data.settings.voice && canSpeak();
  const course = useMemo(() => planCourse(lines), [lines]);
  const key = courseKey(group, level);
  const savedDone = data.courses?.[key] ?? [];
  // A finished course starts over from the beginning.
  const [done, setDone] = useState<string[]>(() => (nextStep(course, savedDone) ? savedDone : []));
  const step = nextStep(course, done);
  const [drills, setDrills] = useState<Record<string, DrillLine>>({});
  const [building, setBuilding] = useState<Record<string, { d: number; t: number }>>({});
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; stopSpeaking(); }; }, []);

  // Build every drill the course needs, in step order, a few at a time on the background engines.
  useEffect(() => {
    let cancelled = false;
    const need = course.steps.map((s) => ({ s, kind: s.kind === 'human' ? 'human' as const : 'engine' as const }))
      .filter((x, i, a) => a.findIndex((y) => y.s.line.id === x.s.line.id && y.kind === x.kind) === i);
    const queue = [...need];
    const engines = analysisPool().slice(0, 3);
    (async () => {
      const human = await bestHuman();
      await Promise.all(engines.map(async (engine) => {
        while (queue.length && !cancelled) {
          const { s, kind } = queue.shift()!;
          const k = drillKey(s.line.id, kind, level);
          const cached = data.openingDrills?.[k];
          if (cached) { setDrills((d) => ({ ...d, [k]: cached })); continue; }
          try {
            setBuilding((b) => ({ ...b, [k]: { d: 0, t: 20 } }));
            const drill = await buildDrill(engine, human, s.line, kind, level, { onProgress: (d, t) => alive.current && setBuilding((b) => ({ ...b, [k]: { d, t } })) });
            if (!alive.current) return;
            setDrills((d) => ({ ...d, [k]: drill }));
            update((d) => ({ openingDrills: { ...(d.openingDrills ?? {}), [k]: drill } }));
          } catch (e) { if (alive.current) setError(`Could not prepare a line: ${(e as Error).message}`); }
          finally { setBuilding((b) => { const { [k]: _, ...rest } = b; return rest; }); }
        }
      }));
    })();
    return () => { cancelled = true; };
  }, [course, level]);

  function complete(s: CourseStep, outcome?: 'again' | 'hard' | 'good') {
    const next = [...new Set([...done, s.key])];
    setDone(next);
    update((d) => ({
      courses: { ...(d.courses ?? {}), [key]: next },
      ...(outcome && s.kind !== 'watch' ? { schedule: review(d.schedule, `l:${drillKey(s.line.id, s.kind, level)}`, outcome) } : {}),
    }));
  }

  const n = courseProgress(course, done);
  const header = (
    <div className="course-head">
      <div className="row"><button onClick={() => { stopSpeaking(); onExit(); }}>Back to {group.name}</button></div>
      <h2>{group.name}: the course</h2>
      <ol className="course-steps" aria-label="Course progress">
        {course.lines.map((l, i) => {
          const keys = ['watch', 'engine', 'human'].map((k) => `${l.id}|${k}`);
          const mark = keys.map((k) => (done.includes(k) ? '●' : step?.key === k ? '◐' : '○')).join('');
          return <li key={l.id} className={step?.line.id === l.id ? 'on' : ''}><span aria-hidden="true">{mark}</span> Line {i + 1} <span className="muted">{pct(l.share / (lines.reduce((s, x) => s + x.share, 0) || 1))}</span></li>;
        })}
      </ol>
      <Waiting value={n} max={course.steps.length} />
    </div>
  );
  if (!step) {
    return (
      <section className="course">{header}
        <div className="course-done"><h3>Course complete</h3><p>You have watched and played all {course.lines.length} lines, with best moves and against human replies. They will come back in Due reviews when it is time to refresh them.</p>
          <div className="row"><button className="primary" onClick={() => { setDone([]); update((d) => ({ courses: { ...(d.courses ?? {}), [key]: [] } })); }}>Go through it again</button><button onClick={onExit}>Back to the opening</button></div></div>
      </section>
    );
  }
  const kind = step.kind === 'human' ? 'human' : 'engine';
  const k = drillKey(step.line.id, kind, level);
  const drill = drills[k];
  const b = building[k];
  return (
    <section className="course">{header}
      <p className="course-now"><strong>{stepName(step, course)[0].toUpperCase() + stepName(step, course).slice(1)}.</strong> {step.kind === 'watch' ? 'Sit back: the moves play by themselves with the reasons. Pause any time.' : step.kind === 'engine' ? 'Now you play your side. Your opponent replies by itself.' : 'Now your opponent plays like real players at your level, including moves that leave the book.'}</p>
      {error && <p className="error">{error}</p>}
      {!drill && <Waiting label="Preparing the line with explanations…" value={b?.d} max={b?.t} estimateMs={b ? undefined : 8000} />}
      {drill && step.kind === 'watch' && <LessonPlayer key={step.key} drill={drill} voice={voice} onDone={() => complete(step)} />}
      {drill && step.kind !== 'watch' && <DrillTrainer key={step.key} drill={drill} voice={voice} onDone={(o) => complete(step, o)} />}
    </section>
  );
}

/** Plays a line by itself, move by move, with each move's reasons written and (optionally) spoken. */
export function LessonPlayer({ drill, voice, onDone }: { drill: DrillLine; voice: boolean; onDone: () => void }) {
  const showEval = useShowEval();
  const [ply, setPly] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [pace, setPace] = useState(1);
  const finished = ply >= drill.plies.length;
  const fen = useMemo(() => { const g = new Chess(); for (const p of drill.plies.slice(0, ply)) applyUci(g, p.uci); return g.fen(); }, [ply, drill]);
  const last = ply > 0 ? drill.plies[ply - 1] : undefined;
  const upcoming = drill.plies[ply];
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, []);

  // Advance by itself: show the next move's arrow, play it, read the reasons, then go on.
  useEffect(() => {
    if (!playing || finished) return;
    let cancelled = false;
    const said = last && voice ? speak(`${last.yours ? 'You play' : 'They reply'} ${last.san}. ${last.why.join(' ')}`) : Promise.resolve();
    const readTime = last ? Math.min(7000, 1400 + last.why.join(' ').length * 28) / pace : 900;
    (async () => {
      await Promise.all([said, new Promise((r) => setTimeout(r, voice ? 900 / pace : readTime))]);
      if (!cancelled) setPly((p) => p + 1);
    })();
    return () => { cancelled = true; };
  }, [ply, playing, pace]);
  useEffect(() => { if (finished && voice && last) speak(`${last.yours ? 'You play' : 'They reply'} ${last.san}. ${last.why.join(' ')} That's the line. Now you play it.`); }, [finished]);
  const toggle = () => { if (playing) stopSpeaking(); setPlaying(!playing); };
  const numbered = drill.plies.map((p, i) => (i % 2 ? p.san : `${i / 2 + 1}. ${p.san}`));
  return (
    <div className="trainer" ref={top}>
      <Board evalBar={showEval} fen={fen} orientation={drill.color} interactive={false} lastMove={last?.uci}
        arrows={upcoming && playing ? [{ uci: upcoming.uci, brush: upcoming.yours ? 'green' : 'blue' }] : []} />
      <div className="trainer-panel">
        <p className="eyebrowless">Watch the line: move {Math.min(drill.plies.length, ply)} of {drill.plies.length}</p>
        <h2>{drill.opening}</h2>
        <Waiting value={ply} max={drill.plies.length} />
        <p className="moves line-moves">{numbered.map((s, i) => <span key={i} className={i < ply ? 'played' : 'todo'}>{i < ply ? s : '…'} </span>)}</p>
        {last ? (
          <div className="why" aria-live="polite">
            <h3>{last.yours ? 'You play' : 'They reply'} {last.san}</h3>
            <ul>{last.why.map((w) => <li key={w}>{w}</li>)}</ul>
          </div>
        ) : <p>The line starts from move 1. The green arrow is your move, blue is your opponent's.</p>}
        <div className="row">
          {!finished && <button onClick={toggle} aria-pressed={!playing}>{playing ? 'Pause' : 'Play'}</button>}
          <button onClick={() => { stopSpeaking(); setPlaying(false); setPly((p) => Math.max(0, p - 1)); }} disabled={ply === 0}>Back</button>
          <button onClick={() => { stopSpeaking(); setPly((p) => Math.min(drill.plies.length, p + 1)); }} disabled={finished}>Forward</button>
          <label className="muted">Pace <select value={pace} onChange={(e) => setPace(Number(e.target.value))}><option value={0.7}>Slow</option><option value={1}>Normal</option><option value={1.5}>Fast</option></select></label>
        </div>
        {finished && <div className="row"><button className="primary" onClick={() => { stopSpeaking(); onDone(); }}>Now play it yourself</button><button onClick={() => { setPly(0); setPlaying(true); }}>Watch again</button></div>}
      </div>
    </div>
  );
}
