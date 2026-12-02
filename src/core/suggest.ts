import { Chess } from 'chess.js';
import { applyUci, lineToSan, positionKey } from './chess';
import { winChance, POLICY } from './verdict';
import { continuations, identify, type OpeningIndex } from './openingDb';
import type { Color, Engine, HumanModel } from './types';
import type { Game } from './games';

/**
 * Openings worth learning. Each candidate is a short defining line; the user
 * chooses their own moves in it, the opponent's moves have to happen.
 * minElo keeps theory-heavy choices away from players who would not use them.
 */
export interface Candidate { color: Color; san: string; minElo?: number; maxElo?: number; note: string }
export const CANDIDATES: Candidate[] = [
  // White
  { color: 'w', san: 'e4 e5 Nf3 Nc6 Bc4', note: 'quick development and pressure on f7' },
  { color: 'w', san: 'e4 e5 Nf3 Nc6 Bb5', minElo: 1300, note: 'long-term pressure on the e5 pawn' },
  { color: 'w', san: 'e4 e5 Nf3 Nc6 d4', note: 'opens the centre at once with simple plans' },
  { color: 'w', san: 'e4 e5 Nc3', note: 'flexible, often followed by f4' },
  { color: 'w', san: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4', minElo: 1100, note: 'a pawn for fast development and attack' },
  { color: 'w', san: 'e4 e5 d4 exd4 c3', maxElo: 1700, note: 'a gambit full of traps for unprepared opponents' },
  { color: 'w', san: 'e4 c5 c3', note: 'avoids the main Sicilian theory' },
  { color: 'w', san: 'e4 c5 d4 cxd4 c3', maxElo: 2000, note: 'a gambit against the Sicilian with quick piece play' },
  { color: 'w', san: 'e4 c5 Nf3 d6 d4', minElo: 1600, note: 'the main Open Sicilian' },
  { color: 'w', san: 'e4 c6 d4 d5 e5', note: 'space against the Caro-Kann' },
  { color: 'w', san: 'e4 e6 d4 d5 e5', note: 'space against the French' },
  { color: 'w', san: 'e4 d5 exd5 Qxd5 Nc3', note: 'gains time against the Scandinavian queen' },
  { color: 'w', san: 'd4 d5 Bf4', note: 'the same simple setup against almost everything' },
  { color: 'w', san: 'd4 d5 c4', note: 'classical pressure on the centre' },
  { color: 'w', san: 'd4 d5 Nf3 Nf6 e3', note: 'a solid system with a kingside attack plan' },
  { color: 'w', san: 'd4 Nf6 c4 e6 g3', minElo: 1800, note: 'long-term pressure on the long diagonal' },
  { color: 'w', san: 'c4', minElo: 1400, note: 'flexible play on the flank' },
  { color: 'w', san: 'Nf3 d5 g3', note: 'a setup system with few forcing lines to learn' },
  // Black against 1.e4
  { color: 'b', san: 'e4 c6', note: 'solid, with a sound pawn structure' },
  { color: 'b', san: 'e4 e6', note: 'solid, with counterplay against the centre' },
  { color: 'b', san: 'e4 d5', note: 'forces the game into your territory from move 1' },
  { color: 'b', san: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6', minElo: 1400, note: 'active Sicilian with fewer forcing lines than the Dragon' },
  { color: 'b', san: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6', minElo: 1600, note: 'sharp, with opposite-side attacks' },
  { color: 'b', san: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6', minElo: 1900, note: 'the richest and most theoretical Sicilian' },
  { color: 'b', san: 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6', minElo: 1500, note: 'flexible Sicilian with little forced theory' },
  { color: 'b', san: 'e4 e5 Nf3 Nc6 Bc4 Nf6', note: 'active counterattack in the open games' },
  { color: 'b', san: 'e4 e5 Nf3 Nf6', minElo: 1400, note: 'very solid symmetry' },
  { color: 'b', san: 'e4 d6 d4 Nf6', minElo: 1400, note: 'hypermodern: let White build a centre, then attack it' },
  { color: 'b', san: 'e4 Nf6', minElo: 1300, note: 'provokes White into overextending' },
  { color: 'b', san: 'e4 g6', note: 'a flexible setup that works against most first moves' },
  // Black against 1.d4 and others
  { color: 'b', san: 'd4 d5 c4 e6', note: 'the classical, solid answer' },
  { color: 'b', san: 'd4 d5 c4 c6', note: 'solid, keeping the light-squared bishop free' },
  { color: 'b', san: 'd4 d5 c4 dxc4', note: 'takes the pawn and frees your pieces' },
  { color: 'b', san: 'd4 d5 c4 e5', maxElo: 1800, note: 'a gambit with a dangerous pawn on d4' },
  { color: 'b', san: 'd4 Nf6 c4 g6 Nc3 Bg7', minElo: 1500, note: 'counterattack on the kingside' },
  { color: 'b', san: 'd4 Nf6 c4 e6 Nc3 Bb4', minElo: 1600, note: 'pressure on the centre with pieces' },
  { color: 'b', san: 'd4 Nf6 c4 g6 Nc3 d5', minElo: 1900, note: 'hits the white centre directly' },
  { color: 'b', san: 'd4 Nf6 c4 e6 Nf3 b6', minElo: 1600, note: 'solid control of e4' },
  { color: 'b', san: 'd4 f5', minElo: 1300, note: 'unbalancing, with kingside play' },
  { color: 'b', san: 'd4 Nf6 Bf4 d5', note: 'a sound answer to the London System' },
  { color: 'b', san: 'c4 e5', note: 'a reversed Sicilian against the English' },
  { color: 'b', san: 'Nf3 d5', note: 'claims the centre against flexible first moves' },
];

/** Opponent move probabilities at one position: your own games blended with Maia at your level. */
async function opponentShare(human: HumanModel, level: number, fen: string, counts: Map<string, number> | undefined): Promise<Map<string, number>> {
  const prior = await human.predict(fen, level);
  const n = counts ? [...counts.values()].reduce((a, b) => a + b, 0) : 0;
  const K = 8;
  const out = new Map<string, number>();
  for (const u of new Set([...prior.keys(), ...(counts?.keys() ?? [])])) out.set(u, ((counts?.get(u) ?? 0) + K * (prior.get(u) ?? 0)) / (n + K));
  return out;
}

export interface Suggestion {
  color: Color; name: string; eco: string; uci: string[]; san: string[]; note: string;
  /** chance that opponents at your level allow the line, in games where you play your moves */
  reach: number;
  /** what you need to play first, e.g. "1.e4" when that is not your usual first move */
  needsFirst?: string;
  /** Stockfish: your winning chances at the end of the line (0-100) */
  forYou: number;
  /** chance that a player at your level makes a clear mistake in the next four moves along the most likely path */
  trapChance: number;
  /** named sub-variations in the opening list */
  theory: number;
  /** your record in the situation this replaces, e.g. your score against 1.e4 */
  current?: { label: string; games: number; score: number };
  score: number;
}

const pts = (g: Game) => (g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : 0);

export interface SuggestOptions { maxPerColor?: number; onProgress?: (done: number, total: number) => void; depth?: number }

/**
 * Ranks the candidate openings for a player at `level`. Every number shown with a
 * suggestion is computed here from your games, Maia and Stockfish; nothing is guessed.
 */
export async function suggestOpenings(engines: Engine[], human: HumanModel, index: OpeningIndex, games: Game[], level: number, o: SuggestOptions = {}): Promise<Suggestion[]> {
  const depth = o.depth ?? 12;
  const own = games.filter((g) => g.source !== 'coach');
  // Opponent move counts per position, from your games with each colour.
  const counts = { w: new Map<string, Map<string, number>>(), b: new Map<string, Map<string, number>>() };
  for (const g of own) {
    const b = new Chess();
    for (let i = 0; i < Math.min(g.moves.length, 12); i++) {
      const theirs = (i % 2 === 0) !== (g.color === 'w');
      const key = positionKey(b.fen());
      if (theirs) {
        const m = counts[g.color].get(key) ?? new Map<string, number>();
        m.set(g.moves[i], (m.get(g.moves[i]) ?? 0) + 1);
        counts[g.color].set(key, m);
      }
      if (!applyUci(b, g.moves[i])) break;
    }
  }
  const firstMove = new Map<string, number>();
  for (const g of own) if (g.color === 'w' && g.moves[0]) firstMove.set(g.moves[0], (firstMove.get(g.moves[0]) ?? 0) + 1);
  const usualFirst = [...firstMove].sort((a, b) => b[1] - a[1])[0]?.[0];
  const familyCount = (color: Color, family: string) => own.filter((g) => g.color === color && g.opening === family).length;

  const todo = CANDIDATES.filter((c) => level >= (c.minElo ?? 0) && level <= (c.maxElo ?? 9999)).map((c) => {
    const g = new Chess();
    const uci: string[] = [];
    for (const s of c.san.split(' ')) { const m = g.move(s); uci.push(m.from + m.to + (m.promotion ?? '')); }
    return { c, uci, entry: identify(index, uci, uci.length)?.entry };
  }).filter((x) => x.entry && familyCount(x.c.color, x.entry.family) < 3);

  let done = 0;
  const queue = [...todo];
  const results: Suggestion[] = [];
  await Promise.all(engines.map(async (engine) => {
    while (queue.length) {
      const { c, uci, entry } = queue.shift()!;
      try {
        const s = await evaluate(engine, c, uci, entry!.name, entry!.eco);
        if (s) results.push(s);
      } catch { /* one failed candidate does not stop the rest */ }
      o.onProgress?.(++done, todo.length);
    }
  }));

  async function evaluate(engine: Engine, c: Candidate, uci: string[], name: string, eco: string): Promise<Suggestion | null> {
    const g = new Chess();
    let reach = 1;
    for (const u of uci) {
      if (g.turn() !== c.color) {
        const share = await opponentShare(human, level, g.fen(), counts[c.color].get(positionKey(g.fen())));
        reach *= share.get(u) ?? 0;
      }
      applyUci(g, u);
    }
    if (reach < 0.02) return null;
    const end = g.fen();
    const top = (await engine.analyse(end, { depth, movetime: 2500 }))[0];
    if (!top) return null;
    const forYou = g.turn() === c.color ? winChance(top) : 100 - winChance(top);
    // Gambits are fine; positions the engine clearly dislikes are not suggested.
    if (forYou < 38) return null;

    // Along the most likely path, how often do players at your level go clearly wrong?
    let pOk = 1;
    const path = new Chess(end);
    for (let ply = 0, theirMoves = 0; ply < 8 && theirMoves < 4 && !path.isGameOver(); ply++) {
      const fen = path.fen();
      const probs = await human.predict(fen, level);
      const likely = [...probs].sort((a, b) => b[1] - a[1]);
      if (path.turn() !== c.color) {
        theirMoves++;
        const lines = await engine.analyse(fen, { depth: depth - 2, multipv: 4, movetime: 1500 });
        if (!lines.length) break;
        const best = winChance(lines[0]);
        let wrong = 0;
        for (const [u, p] of likely.filter(([, p]) => p >= 0.05).slice(0, 5)) {
          const known = lines.find((l) => l.move === u) ?? (await engine.analyse(fen, { depth: depth - 2, searchMoves: [u], movetime: 1000 }))[0];
          if (known && best - winChance(known) >= POLICY.mistakeLoss) wrong += p;
        }
        pOk *= 1 - Math.min(1, wrong);
      }
      const next = likely[0]?.[0];
      if (!next || !applyUci(path, next)) break;
    }
    const trapChance = 1 - pOk;

    let current: Suggestion['current'];
    let needsFirst: string | undefined;
    if (c.color === 'b') {
      const vs = own.filter((x) => x.color === 'b' && x.moves[0] === uci[0]);
      if (vs.length) current = { label: `against 1.${lineToSan(new Chess().fen(), [uci[0]])[0]}`, games: vs.length, score: Math.round((100 * vs.reduce((s, x) => s + pts(x), 0)) / vs.length) };
    } else {
      const sameStart = own.filter((x) => x.color === 'w' && x.moves[0] === uci[0]);
      if (sameStart.length) current = { label: `with 1.${lineToSan(new Chess().fen(), [uci[0]])[0]}`, games: sameStart.length, score: Math.round((100 * sameStart.reduce((s, x) => s + pts(x), 0)) / sameStart.length) };
      if (usualFirst && usualFirst !== uci[0]) needsFirst = `1.${lineToSan(new Chess().fen(), [uci[0]])[0]}`;
    }
    const theory = continuations(index, uci).length;
    const fit = needsFirst ? 0.6 : 1;
    // Square root: a line you can always reach should not drown out better lines that need a little cooperation.
    const score = Math.sqrt(reach) * (forYou / 50) * (1 + 2 * trapChance) * fit / (1 + Math.log10(1 + theory) / 2);
    return { color: c.color, name, eco, uci, san: lineToSan(new Chess().fen(), uci, 40), note: c.note, reach, needsFirst, forYou, trapChance, theory, current, score };
  }

  const per = o.maxPerColor ?? 6;
  const pick = (color: Color) => results.filter((s) => s.color === color).sort((a, b) => b.score - a.score).slice(0, per);
  return [...pick('w'), ...pick('b')];
}

/** Plain words for an engine evaluation from your side. */
export function balance(forYou: number): string {
  if (forYou >= 60) return 'clearly better for you';
  if (forYou >= 53) return 'slightly better for you';
  if (forYou > 47) return 'about equal';
  if (forYou > 40) return 'slightly worse for you (you get play for it)';
  return 'worse for you on paper (a gamble)';
}
