import { describe, expect, it } from 'vitest';
import { planCourse, nextStep, courseProgress } from '../src/core/course';
import type { FacedLine } from '../src/core/train';

const line = (id: string, share: number) => ({ id, share, moves: [], san: [], color: 'w', opening: 'x', games: 0 }) as unknown as FacedLine;

describe('opening course', () => {
  const lines = [line('c', 0.1), line('a', 0.5), line('b', 0.3), line('d', 0.07), line('e', 0.03)];
  it('picks the most popular lines until they cover most of what you face', () => {
    const c = planCourse(lines);
    expect(c.lines.map((l) => l.id)).toEqual(['a', 'b', 'c']);
    expect(c.cover).toBeCloseTo(0.9);
  });
  it('respects the line limit and skips rare lines', () => {
    expect(planCourse(lines, { maxLines: 2 }).lines.map((l) => l.id)).toEqual(['a', 'b']);
    expect(planCourse(lines, { cover: 1 }).lines.map((l) => l.id)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('teaches each line, then tests all against human replies', () => {
    const c = planCourse(lines, { maxLines: 2 });
    expect(c.steps.map((s) => s.key)).toEqual(['a|watch', 'a|engine', 'b|watch', 'b|engine', 'a|human', 'b|human']);
    expect(nextStep(c, ['a|watch'])?.key).toBe('a|engine');
    expect(courseProgress(c, ['a|watch', 'x|y'])).toBe(1);
    expect(nextStep(c, c.steps.map((s) => s.key))).toBeUndefined();
  });
});
