import type { FacedLine } from './train';

/**
 * A ready-made course for one opening: the most popular lines at your level,
 * chosen for you, each taught in three steps (you always make your own moves): learn it with
 * each move shown and explained ('watch' in saved progress),
 * play it with Stockfish's best moves, then play it against human replies.
 */
export type StepKind = 'watch' | 'engine' | 'human';
export interface CourseStep { line: FacedLine; kind: StepKind; key: string }
export interface Course { lines: FacedLine[]; steps: CourseStep[]; cover: number }

export interface CourseOptions { maxLines?: number; cover?: number; minShare?: number }

/** Picks the most popular lines until they cover `cover` of what you face (at most maxLines). */
export function planCourse(lines: FacedLine[], o: CourseOptions = {}): Course {
  const maxLines = o.maxLines ?? 6, target = o.cover ?? 0.85, minShare = o.minShare ?? 0.04;
  const total = lines.reduce((s, l) => s + l.share, 0) || 1;
  const sorted = [...lines].sort((a, b) => b.share - a.share);
  const chosen: FacedLine[] = [];
  let covered = 0;
  for (const l of sorted) {
    if (chosen.length >= maxLines || (chosen.length && covered >= target)) break;
    if (chosen.length && l.share / total < minShare) break;
    chosen.push(l); covered += l.share / total;
  }
  // First learn each line (guided, then from memory); then test all of them against human replies.
  const steps: CourseStep[] = [];
  for (const line of chosen) for (const kind of ['watch', 'engine'] as const) steps.push({ line, kind, key: `${line.id}|${kind}` });
  for (const line of chosen) steps.push({ line, kind: 'human', key: `${line.id}|human` });
  return { lines: chosen, steps, cover: covered };
}

/** The first step not done yet (or undefined when the course is finished). */
export const nextStep = (c: Course, done: Iterable<string>) => { const d = new Set(done); return c.steps.find((s) => !d.has(s.key)); };
export const courseProgress = (c: Course, done: Iterable<string>) => { const d = new Set(done); return c.steps.filter((s) => d.has(s.key)).length; };
