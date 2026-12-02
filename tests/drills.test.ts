import { describe, expect, it } from 'vitest';
import { review, dueDrills } from '../src/core/drills';

describe('spaced repetition', () => {
  it('schedules a new card and pushes good answers further out', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const s1 = review({}, 'x', 'good', now);
    const due1 = new Date(s1.x.due).getTime();
    expect(due1).toBeGreaterThan(now.getTime());
    const later = new Date(due1 + 1000);
    const s2 = review(s1, 'x', 'good', later);
    expect(new Date(s2.x.due).getTime() - later.getTime()).toBeGreaterThan(due1 - now.getTime());
    const s3 = review(s2, 'x', 'again', later);
    expect(new Date(s3.x.due).getTime()).toBeLessThan(new Date(s2.x.due).getTime());
  });
  it('accepts cards restored from a JSON backup (dates as strings)', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const restored = JSON.parse(JSON.stringify(review({}, 'x', 'good', now)));
    const s = review(restored, 'x', 'hard', new Date('2026-12-05T10:00:00Z'));
    expect(Number.isFinite(new Date(s.x.due).getTime())).toBe(true);
    expect(dueDrills([{ id: 'x', kind: 'mistake', fen: '', answers: [], title: '', context: '', concepts: [], weight: 1 }], restored, new Date('2027-01-01')).length).toBe(1);
  });
});
