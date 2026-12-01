import { createEmptyCard, fsrs, Rating, type Card as FsrsCard } from 'ts-fsrs';
import type { Concept } from './types';
import type { Mistake } from './analysis';
import type { Card } from './openings';

export interface Drill {
  id: string;
  kind: 'mistake' | 'opening';
  fen: string;
  answers: string[];
  title: string;
  context: string;
  concepts: Concept[];
  weight: number;
}

export type Schedule = Record<string, FsrsCard>;

export const mistakeDrill = (m: Mistake): Drill => ({
  id: `m:${m.id}`, kind: 'mistake', fen: m.fenBefore,
  answers: [...new Set([m.bestUci, ...m.acceptable])],
  title: 'Find a better move',
  context: `From your game on ${new Date(m.playedAt).toISOString().slice(0, 10)}, move ${m.fenBefore.split(' ')[5]}. You played ${m.moveSan}.`,
  concepts: m.findings.map((f) => f.concept),
  // Mistakes your peers avoid come first; very hard positions come last.
  weight: m.verdict === 'habit' ? 3 : m.verdict === 'next_step' ? 2 : 0.5,
});

export const openingDrill = (c: Card): Drill => ({
  id: `o:${c.id}`, kind: 'opening', fen: c.fen, answers: [c.uci],
  title: 'Play your repertoire move',
  context: c.path.length ? `After ${c.path.map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`)).join(' ')}` : 'The first move',
  concepts: [], weight: c.priority,
});

/** Due reviews first (oldest due first), then new drills by importance. */
export function dueDrills(drills: Drill[], schedule: Schedule, now = new Date(), newLimit = 10): Drill[] {
  const due = drills.filter((d) => schedule[d.id] && new Date(schedule[d.id].due) <= now)
    .sort((a, b) => +new Date(schedule[a.id].due) - +new Date(schedule[b.id].due));
  const fresh = drills.filter((d) => !schedule[d.id] && d.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, newLimit);
  return [...due, ...fresh];
}

const scheduler = fsrs();
export function review(schedule: Schedule, id: string, outcome: 'again' | 'hard' | 'good', now = new Date()): Schedule {
  const card = schedule[id] ?? createEmptyCard(now);
  const rating = outcome === 'again' ? Rating.Again : outcome === 'hard' ? Rating.Hard : Rating.Good;
  return { ...schedule, [id]: scheduler.next(card, now, rating).card };
}
