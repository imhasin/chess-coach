import { Chess } from 'chess.js';
import { applyUci, positionKey } from './chess';
import type { Color } from './types';

/** One named line from the Lichess opening list (CC0). */
export interface OpeningEntry { eco: string; name: string; family: string; variation: string; uci: string[]; san: string[] }
export interface OpeningIndex {
  entries: OpeningEntry[];
  /** position after the line's last move (transpositions share a key) */
  byPos: Map<string, OpeningEntry>;
}
export type RawOpening = [eco: string, name: string, uci: string];

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** Builds the lookup tables. Rows that do not replay legally are skipped. */
export function buildIndex(raw: RawOpening[]): OpeningIndex {
  const entries: OpeningEntry[] = [];
  const byPos = new Map<string, OpeningEntry>();
  for (const row of raw) {
    if (!Array.isArray(row) || row.length !== 3) continue;
    const [eco, name, line] = row;
    if (typeof eco !== 'string' || typeof name !== 'string' || typeof line !== 'string') continue;
    const uci = line.split(' ');
    if (!uci.every((u) => UCI.test(u))) continue;
    const g = new Chess();
    const san: string[] = [];
    if (!uci.every((u) => { const m = applyUci(g, u); if (m) san.push(m.san); return !!m; })) continue;
    const [family, ...rest] = name.split(':');
    const e: OpeningEntry = { eco, name, family: family.trim(), variation: rest.join(':').trim(), uci, san };
    entries.push(e);
    const key = positionKey(g.fen());
    // Keep the shortest line for a position, so a transposition shows its usual name.
    const had = byPos.get(key);
    if (!had || had.uci.length > uci.length) byPos.set(key, e);
  }
  return { entries, byPos };
}

let loaded: Promise<OpeningIndex> | undefined;
/** The opening list is a separate download, fetched on first use. */
export const openingIndex = () => (loaded ??= import('../data/openings.json').then((m) => buildIndex(m.default as RawOpening[])));

/** The most specific named position reached in the first `maxPlies` moves of a game. */
export function identify(index: OpeningIndex, moves: string[], maxPlies = 36): { entry: OpeningEntry; ply: number } | undefined {
  const g = new Chess();
  let found: { entry: OpeningEntry; ply: number } | undefined;
  for (let i = 0; i < Math.min(moves.length, maxPlies); i++) {
    if (!applyUci(g, moves[i])) break;
    const e = index.byPos.get(positionKey(g.fen()));
    if (e) found = { entry: e, ply: i + 1 };
  }
  return found;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’]/g, '');

/** Name search, accent and apostrophe insensitive; "e4 c5" style move searches also work. */
export function searchOpenings(index: OpeningIndex, query: string, limit = 60): OpeningEntry[] {
  const q = fold(query.trim());
  if (!q) return [];
  const words = q.split(/\s+/);
  const scored: { e: OpeningEntry; s: number }[] = [];
  for (const e of index.entries) {
    const name = fold(e.name);
    const san = fold(e.san.join(' '));
    if (words.every((w) => name.includes(w) || e.eco.toLowerCase() === w)) scored.push({ e, s: (name.startsWith(q) ? 0 : 1) + e.uci.length / 100 });
    else if (san.startsWith(q.replace(/\d+\.\s*/g, ''))) scored.push({ e, s: 2 + e.uci.length / 100 });
  }
  return scored.sort((a, b) => a.s - b.s).slice(0, limit).map((x) => x.e);
}

/** Named lines that continue the given one (its sub-variations). */
export const continuations = (index: OpeningIndex, uci: string[]) =>
  index.entries.filter((e) => e.uci.length > uci.length && uci.every((u, i) => e.uci[i] === u));

/** Who chooses this opening: the side that makes the line's last move. */
export const chooser = (uci: string[]): Color => (uci.length % 2 === 1 ? 'w' : 'b');
