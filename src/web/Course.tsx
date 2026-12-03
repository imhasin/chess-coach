import { useEffect, useMemo, useRef, useState } from 'react';
import { planCourse, nextStep, courseProgress, type Course, type CourseStep } from '../core/course';
import { buildDrill, type DrillLine, type FacedLine, type OpeningGroup } from '../core/train';
import { openingIndex, identify, type OpeningIndex } from '../core/openingDb';
import { review } from '../core/drills';
import { analysisPool, bestHuman } from './engines';
import { useStore } from './store';
import { Board } from './Board';
import { Waiting } from './Waiting';
import { DrillTrainer, LessonPlayer } from './LineTrainer';
import { Coach } from './Coach';
import { canSpeak, speak, stopSpeaking } from './voice';

export const courseKey = (g: OpeningGroup, level: number) => `${g.color}|${g.name}|${Math.round(level / 100) * 100}`;
/** Drills are cached per line, kind and level; v2 drills carry grouped reasons. */
export const drillKey = (lineId: string, kind: 'engine' | 'human', level: number) => `v2|${lineId}|${kind}|${Math.round(level / 100) * 100}`;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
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
  const [names, setNames] = useState<OpeningIndex | null>(null);
  // intro: the list of lines; between: a short spoken bridge to the next step; run: the step itself
  const [stage, setStage] = useState<'intro' | 'between' | 'run'>('intro');
  const [bridge, setBridge] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; openingIndex().then((i) => alive.current && setNames(i), () => {}); return () => { alive.current = false; stopSpeaking(); }; }, []);
  /** "Scotch Game: Classical Variation" for each line, from the deepest named position it reaches. */
  const lineName = (l: FacedLine) => {
    const base = (x: FacedLine) => { const id = names ? identify(names, x.moves) : undefined; return id ? id.entry.name : group.name; };
    const name = base(l);
    // Lines that share a name are told apart by the first move where they differ from the others.
    const twins = course.lines.filter((x) => x !== l && base(x) === name);
    if (!twins.length) return name;
    let i = 0;
    while (i < l.moves.length && twins.some((x) => x.moves.slice(0, i + 1).join() === l.moves.slice(0, i + 1).join())) i++;
    return i < l.san.length ? `${name}, with ${i % 2 ? `${(i + 1) / 2}...` : `${i / 2 + 1}.`}${l.san[i]}` : name;
  };

  // Build every drill the course needs, in step order, a few at a time on the background engines.
  useEffect(() => {
    let cancelled = false;
    const need = course.steps.map((s) => ({ s, kind: s.kind === 'human' ? 'human' as const : 'engine' as const }))
      .filter((x, i, a) => a.findIndex((y) => y.s.line.id === x.s.line.id && y.kind === x.kind) === i);
    const queue = [...need];
    const engines = analysisPool().slice(0, 3);
    (async () => {
      const human = await bestHuman();
      const index = await openingIndex().catch(() => undefined);
      await Promise.all(engines.map(async (engine) => {
        while (queue.length && !cancelled) {
          const { s, kind } = queue.shift()!;
          const k = drillKey(s.line.id, kind, level);
          const cached = data.openingDrills?.[k];
          if (cached) { setDrills((d) => ({ ...d, [k]: cached })); continue; }
          try {
            setBuilding((b) => ({ ...b, [k]: { d: 0, t: 20 } }));
            const drill = await buildDrill(engine, human, s.line, kind, level, { names: index, onProgress: (d, t) => alive.current && setBuilding((b) => ({ ...b, [k]: { d, t } })) });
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
    // Say what comes next, then carry on by itself.
    const upcoming = nextStep(course, next);
    setBridge(bridgeText(s, upcoming, course, lineName, outcome));
    setStage('between');
    update((d) => ({
      courses: { ...(d.courses ?? {}), [key]: next },
      ...(outcome && s.kind !== 'watch' ? { schedule: review(d.schedule, `l:${s.line.id}|${s.kind}`, outcome) } : {}),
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
  if (stage === 'intro') {
    const intro = `${n ? "Welcome back. Let's carry on with the" : "Let's learn the"} ${group.name}. These are the ${course.lines.length} main lines players near ${level} play. ${n ? `Next: ${stepName(step, course)}.` : "We'll start with the first one."}`;
    return (
      <section className="course">{header}
        <AutoStep text={intro} voice={voice} seconds={n ? 3 : 6} go="Start" color={group.color} onGo={() => setStage('run')}>
          <h3>The main lines</h3>
          <ol className="course-lines">{course.lines.map((l, i) => (
            <li key={l.id} className={step.line.id === l.id ? 'on' : ''}>
              <strong>{lineName(l)}</strong> <span className="muted">{pct(l.share / (lines.reduce((s2, x) => s2 + x.share, 0) || 1))} of games</span>
              <div className="muted line-san">{l.san.slice(0, 10).map((m, j) => (j % 2 ? m : `${j / 2 + 1}. ${m}`)).join(' ')}{l.san.length > 10 ? ' …' : ''}</div>
              {i === 0 && n === 0 && <span className="muted">First up</span>}
            </li>
          ))}</ol>
        </AutoStep>
      </section>
    );
  }
  if (stage === 'between') {
    return (
      <section className="course">{header}
        <AutoStep text={bridge} voice={voice} seconds={4} go="Continue" color={group.color} onGo={() => setStage('run')}>
          <p className="muted">Up next: {step.kind === 'watch' ? `line ${course.lines.indexOf(step.line) + 1}, ${lineName(step.line)}` : stepName(step, course)}.</p>
        </AutoStep>
      </section>
    );
  }
  return (
    <section className="course">{header}
      {error && <p className="error">{error}</p>}
      {!drill && <Waiting label="Preparing the line with explanations…" value={b?.d} max={b?.t} estimateMs={b ? undefined : 8000} />}
      {drill && step.kind === 'watch' && <LessonPlayer key={step.key} drill={drill} voice={voice} title={lineName(step.line)} progressLabel={`Line ${course.lines.indexOf(step.line) + 1} of ${course.lines.length}: watch`} onDone={() => complete(step)} />}
      {drill && step.kind !== 'watch' && <DrillTrainer key={step.key} drill={drill} voice={voice} autoNext title={lineName(step.line)} progressLabel={`Line ${course.lines.indexOf(step.line) + 1} of ${course.lines.length}: ${step.kind === 'engine' ? 'your moves' : 'against human replies'}`} onDone={(o) => complete(step, o)} />}
    </section>
  );
}

/** The bridge between steps: "Line 1 done. Okay, let's go to line 2: the ..." */
function bridgeText(prev: CourseStep, next: CourseStep | undefined, c: Course, name: (l: FacedLine) => string, outcome?: string): string {
  const i = c.lines.indexOf(prev.line) + 1;
  const praise = outcome === 'good' ? 'Nicely done, no slips.' : outcome === 'hard' ? 'Done, with a slip or two.' : outcome === 'again' ? "Done. That one needs more practice, so it will come back soon." : '';
  if (!next) return `${praise} That completes the course. All ${c.lines.length} lines will come back for review when they are due.`.trim();
  const j = c.lines.indexOf(next.line) + 1;
  if (prev.kind === 'watch') return `Now you play line ${i} yourself. Your opponent's moves play automatically.`;
  if (next.kind === 'watch') return `${praise} Line ${i} done. Okay, let's go to line ${j}: the ${name(next.line)}.`.trim();
  if (next.kind === 'human' && prev.kind !== 'human') return `${praise} You have learned all ${c.lines.length} lines. Now let's test them against human replies, starting with line ${j}, the ${name(next.line)}.`.trim();
  return `${praise} Next, line ${j}, the ${name(next.line)}, against human replies.`.trim();
}

/** Shows a message, reads it out, and continues by itself after a countdown (with a pause button). */
function AutoStep({ text, voice, seconds, go, onGo, children, fen = START, color = 'w' }: { text: string; voice: boolean; seconds: number; go: string; onGo: () => void; children?: React.ReactNode; fen?: string; color?: 'w' | 'b' }) {
  const [left, setLeft] = useState(seconds);
  const [paused, setPaused] = useState(false);
  const [spoken, setSpoken] = useState(!voice);
  useEffect(() => { if (voice) speak(text).then(() => setSpoken(true)); }, [text]);
  useEffect(() => {
    if (paused || !spoken) return;
    if (left <= 0) { onGo(); return; }
    const t = setTimeout(() => setLeft((x) => x - 1), 1000);
    return () => clearTimeout(t);
  }, [left, paused, spoken]);
  return (
    <div className="trainer">
      <Board fen={fen} orientation={color} interactive={false} />
      <div className="coach-panel">
        <Coach message={text} />
        {children}
        <div className="big-actions">
          <button className="go half" onClick={() => { stopSpeaking(); onGo(); }}>{go}{!paused && spoken ? ` (${left})` : ''}</button>
          <button onClick={() => { setPaused(!paused); if (!paused) stopSpeaking(); }}>{paused ? 'Resume' : 'Wait'}</button>
        </div>
      </div>
    </div>
  );
}
