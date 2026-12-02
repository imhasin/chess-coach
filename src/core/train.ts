import { Chess } from 'chess.js';
import { applyUci, lineToSan, positionKey } from './chess';
import { winChance, POLICY } from './verdict';
import type { Color, Concept, Engine, EngineLine, HumanModel } from './types';
import type { Game } from './games';
import type { Mistake } from './analysis';
import { explainMove, evalPhrase } from './why';

/** human: any sound move counts and the most natural one is taught. engine: only Stockfish's top choices count. */
export type DrillMode = 'human' | 'engine';
/** In engine mode, moves within this many winning-chance points of the best also count. */
export const ENGINE_TOLERANCE = 2;

export function acceptedMoves(lines: EngineLine[], mode: DrillMode): string[] {
  if (!lines.length) return [];
  const top = winChance(lines[0]);
  const limit = mode === 'engine' ? ENGINE_TOLERANCE : POLICY.soundLoss;
  return lines.filter((l) => top - winChance(l) <= limit).map((l) => l.move);
}

/** The move to teach: Stockfish's best, or the sound move stronger humans play most. */
export function teachMove(lines: EngineLine[], mode: DrillMode, natural?: Map<string, number>): string | undefined {
  if (mode === 'engine' || !natural) return lines[0]?.move;
  return [...acceptedMoves(lines, 'human')].sort((a, b) => (natural.get(b) ?? 0) - (natural.get(a) ?? 0))[0] ?? lines[0]?.move;
}

// ---------- Opening drills ----------

export interface OpeningGroup { name: string; color: Color; games: number; score: number; root: string[]; rootSan: string[] }

/** The openings you play, with the moves that usually start them in your games. */
export function openingGroups(games: Game[], minGames = 2): OpeningGroup[] {
  const groups = new Map<string, Game[]>();
  for (const g of games) {
    if (!g.opening || g.source === 'coach') continue;
    const k = `${g.color}|${g.opening}`;
    groups.set(k, [...(groups.get(k) ?? []), g]);
  }
  const out: OpeningGroup[] = [];
  for (const [k, list] of groups) {
    if (list.length < minGames) continue;
    const [color, name] = k.split('|') as [Color, string];
    // Extend the shared start while most of these games still agree on the next move.
    const root: string[] = [];
    while (root.length < 10) {
      const next = new Map<string, number>();
      let following = 0;
      for (const g of list) if (root.every((m, i) => g.moves[i] === m) && g.moves[root.length]) { following++; next.set(g.moves[root.length], (next.get(g.moves[root.length]) ?? 0) + 1); }
      const [move, n] = [...next].sort((a, b) => b[1] - a[1])[0] ?? [];
      if (!move || n < Math.max(2, 0.6 * following) || n < 0.5 * list.length) break;
      root.push(move);
    }
    const pts = list.reduce((s, g) => s + (g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : 0), 0);
    out.push({ name, color, games: list.length, score: Math.round((100 * pts) / list.length), root, rootSan: lineToSan(new Chess().fen(), root, 20) });
  }
  return out.sort((a, b) => b.games - a.games);
}

export interface OpeningLine {
  id: string; kind: 'human' | 'engine'; color: Color; opening: string;
  /** full line from the starting position, in UCI */
  moves: string[];
  /** index of the first move the drill asks for (moves before it are played automatically) */
  start: number;
  /** chance a game reaches the end of this line, for human lines */
  probability: number;
}

export interface LineOptions {
  level: number; mode: DrillMode; humanLines?: number; engineLines?: number; plies?: number; depth?: number;
  /** a reply needs at least this share of players to get its own line */
  minShare?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Most played lines first: replies follow what players at your level play
 * (Maia-3), your moves follow the drill mode. Then a few lines where both sides
 * play Stockfish's best moves.
 */
export async function buildOpeningLines(engine: Engine, human: HumanModel, group: OpeningGroup, o: LineOptions): Promise<OpeningLine[]> {
  const plies = o.plies ?? 12, depth = o.depth ?? 16, minShare = o.minShare ?? 0.12;
  const wanted = (o.humanLines ?? 3) + (o.engineLines ?? 2);
  let done = 0;
  const tick = () => o.onProgress?.(++done, wanted * plies);
  const end = group.root.length + plies;
  const yours = (fen: string) => new Chess(fen).turn() === group.color;
  const fenAfter = (moves: string[]) => { const g = new Chess(); for (const m of moves) if (!applyUci(g, m)) return null; return g; };

  const userMove = new Map<string, string | undefined>();
  async function pickYours(fen: string, mode: DrillMode) {
    const key = `${mode}|${positionKey(fen)}`;
    if (!userMove.has(key)) {
      const lines = await engine.analyse(fen, { depth, multipv: 4 });
      userMove.set(key, teachMove(lines, mode, mode === 'human' ? await human.predict(fen, o.level + POLICY.targetStep) : undefined));
      tick();
    }
    return userMove.get(key);
  }

  // Human lines: best-first by how likely the opponent's replies are.
  const complete: OpeningLine[] = [];
  const frontier: { moves: string[]; p: number }[] = [{ moves: group.root, p: 1 }];
  while (frontier.length && complete.length < (o.humanLines ?? 3)) {
    frontier.sort((a, b) => b.p - a.p);
    const cur = frontier.shift()!;
    const g = fenAfter(cur.moves);
    if (!g) continue;
    if (cur.moves.length >= end || g.isGameOver()) {
      complete.push({ id: `${group.color}|${group.name}|h|${cur.moves.join('')}`, kind: 'human', color: group.color, opening: group.name, moves: cur.moves, start: group.root.length, probability: cur.p });
      continue;
    }
    const fen = g.fen();
    if (yours(fen)) {
      const m = await pickYours(fen, o.mode);
      if (m) frontier.push({ moves: [...cur.moves, m], p: cur.p });
    } else {
      const probs = [...(await human.predict(fen, o.level))].sort((a, b) => b[1] - a[1]);
      tick();
      const replies = probs.filter(([, p], i) => i === 0 || p >= minShare).slice(0, 3);
      for (const [m, p] of replies) frontier.push({ moves: [...cur.moves, m], p: cur.p * p });
    }
  }

  // Engine lines: best play by both sides, then the second-best reply at the first branch point.
  const engineLines: OpeningLine[] = [];
  for (let variant = 0; variant < (o.engineLines ?? 2); variant++) {
    const moves = [...group.root];
    let branched = variant === 0;
    while (moves.length < end) {
      const g = fenAfter(moves);
      if (!g || g.isGameOver()) break;
      const lines = await engine.analyse(g.fen(), { depth, multipv: 2 });
      tick();
      if (!lines.length) break;
      let move = lines[0].move;
      if (!branched && !yours(g.fen()) && lines[1] && winChance(lines[0]) - winChance(lines[1]) <= POLICY.soundLoss) { move = lines[1].move; branched = true; }
      moves.push(move);
    }
    if (!branched) continue;
    const id = `${group.color}|${group.name}|e|${moves.join('')}`;
    if (!engineLines.some((l) => l.id === id)) engineLines.push({ id, kind: 'engine', color: group.color, opening: group.name, moves, start: group.root.length, probability: 0 });
  }
  return [...complete, ...engineLines];
}

// ---------- Puzzles from your mistakes ----------

export const CONCEPT_TIPS: Record<Concept, string> = {
  allowed_mate: 'Before each move, ask what checks your opponent has next, especially near your king.',
  missed_mate: 'Look at every check first. Forcing moves come before quiet ones.',
  hanging_piece: 'Before you let go of a piece, count its attackers and defenders, and check the piece that just moved.',
  allowed_fork: 'Look for squares where one enemy piece could hit two of yours, especially knight jumps and queen checks.',
  missed_fork: 'Scan for moves that attack two things at once, especially with a check.',
  lost_material: 'Check what your move allows: captures and threats your opponent gets next move.',
  missed_material: 'Before a quiet move, look for captures and threats that win material.',
  allowed_pin: 'Notice pieces lined up with your king or queen; a bishop or rook can pin them.',
  opening_principle: 'In the opening: develop knights and bishops, control the centre, castle early, and avoid moving the same piece twice.',
  ignored_threat: "After every opponent move, ask what it threatens before you look at your own plans.",
  deep_tactic: 'When the position is sharp, follow forcing lines two or three moves deeper before deciding.',
  king_safety: 'Keep the pawns in front of your castled king where they are unless you have a clear reason, and watch for open lines to your king.',
  pawn_structure: 'Pawn moves cannot be taken back. Before a pawn move or capture, check whether it leaves doubled or isolated pawns.',
  passed_pawn: 'Passed pawns must be pushed, and enemy passed pawns must be blocked, ideally by a piece directly in front.',
  endgame_technique: 'In endgames the king becomes a fighting piece: bring it towards the centre and the pawns.',
  bad_trade: 'Before trading into an endgame, compare the pawns and king positions. Only trade when the endgame is good for you.',
  time_pressure: 'Spend less time early so you are not short later; in time trouble, play safe moves that keep pieces protected.',
  positional: 'No simple tactic explains this one. Compare the better move with yours and ask what it improves: piece activity, king safety or pawn structure.',
};

export interface PuzzleItem { mistake: Mistake; id: string; priority: number; concepts: Concept[] }

/** Your mistakes as puzzles: avoidable ones first, recent ones first, repeated themes first. */
export function puzzleList(mistakes: Mistake[], now = Date.now()): PuzzleItem[] {
  const themeCount = new Map<Concept, number>();
  for (const m of mistakes) for (const c of new Set(m.findings.map((f) => f.concept))) themeCount.set(c, (themeCount.get(c) ?? 0) + 1);
  return mistakes.map((m) => {
    const concepts = [...new Set(m.findings.map((f) => f.concept))];
    const verdict = m.verdict === 'habit' ? 3 : m.verdict === 'next_step' ? 2 : 0.7;
    const age = Math.pow(0.5, Math.max(0, now - m.playedAt) / (90 * 864e5));
    const repeat = 1 + Math.log1p(Math.max(0, ...concepts.map((c) => themeCount.get(c) ?? 0)));
    return { mistake: m, id: `p:${m.id}`, concepts, priority: verdict * (0.5 + age) * repeat * Math.min(2, m.loss / 20 + 0.5) };
  }).sort((a, b) => b.priority - a.priority);
}

/** A puzzle continues while there is one clearly best move for you. */
export const hasClearBest = (lines: EngineLine[], gap = 8) =>
  lines.length > 0 && (lines.length < 2 || winChance(lines[0]) - winChance(lines[1]) >= gap || lines[0].mate !== undefined && lines[0].mate > 0);

// ---------- Opening trainer: lines you face, drilled from move 1 ----------

export interface FacedLine {
  id: string; color: Color; opening: string;
  /** the line from move 1 (UCI): your usual moves, and the replies you face */
  moves: string[]; san: string[];
  /** share of your games in this opening (at your level) that reach the end of the line */
  share: number;
  /** how many of your own games went this way (up to the last reply seen in them) */
  games: number;
}

/** How strongly your own games count against Maia's prediction for players at your level. */
const GAME_WEIGHT = 8;

/**
 * The lines you meet in one opening, from move 1. At your turns the line follows
 * the move you usually play; at the opponent's turns it branches on replies you
 * face, counting your games and filling gaps with what players at your level play.
 */
export async function facedLines(games: Game[], group: OpeningGroup, human: HumanModel, level: number, o: { plies?: number; maxLines?: number; minShare?: number } = {}): Promise<FacedLine[]> {
  const plies = o.plies ?? 12, maxLines = o.maxLines ?? 8, minShare = o.minShare ?? 0.08;
  const mine = games.filter((g) => g.opening === group.name && g.color === group.color && g.source !== 'coach');
  const out: FacedLine[] = [];
  const frontier: { moves: string[]; p: number; seen: number }[] = [{ moves: [], p: 1, seen: mine.length }];
  while (frontier.length && out.length < maxLines) {
    frontier.sort((a, b) => b.p - a.p);
    const cur = frontier.shift()!;
    const g = new Chess();
    for (const u of cur.moves) applyUci(g, u);
    const following = mine.filter((x) => cur.moves.every((u, i) => x.moves[i] === u));
    if (cur.moves.length >= plies || g.isGameOver()) {
      const san = lineToSan(new Chess().fen(), cur.moves, 40);
      out.push({ id: `${group.color}|${group.name}|${cur.moves.join('')}`, color: group.color, opening: group.name, moves: cur.moves, san, share: cur.p, games: cur.seen });
      continue;
    }
    const counts = new Map<string, number>();
    for (const x of following) { const u = x.moves[cur.moves.length]; if (u) counts.set(u, (counts.get(u) ?? 0) + 1); }
    if (g.turn() === group.color) {
      // Your usual move; where your games run out, the move players a bit above your level prefer.
      const usual = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? [...(await human.predict(g.fen(), level + POLICY.targetStep))].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (usual) frontier.push({ moves: [...cur.moves, usual], p: cur.p, seen: Math.min(cur.seen, following.filter((x) => x.moves[cur.moves.length] === usual).length || cur.seen) });
      continue;
    }
    const prior = await human.predict(g.fen(), level);
    const n = following.length;
    const share = new Map<string, number>();
    for (const u of new Set([...prior.keys(), ...counts.keys()])) share.set(u, ((counts.get(u) ?? 0) * GAME_WEIGHT + (prior.get(u) ?? 0) * GAME_WEIGHT) / (n * GAME_WEIGHT + GAME_WEIGHT));
    const replies = [...share].sort((a, b) => b[1] - a[1]).filter(([, s], i) => i === 0 || s >= minShare).slice(0, 3);
    // Your games stop counting once the line leaves them; the count is how many went this way that far.
    for (const [u, s] of replies) frontier.push({ moves: [...cur.moves, u], p: cur.p * s, seen: counts.get(u) ?? (following.length ? 0 : cur.seen) });
  }
  return out.sort((a, b) => b.share - a.share);
}

export interface DrillPly {
  uci: string; san: string; yours: boolean;
  /** moves that also count as correct for you (within the engine tolerance) */
  accepted: string[];
  bestSan: string; loss: number;
  /** share of players at your level who play this (opponent moves) */
  share?: number;
  /** an opponent move that leaves the engine's best line by a clear margin */
  outOfPrep?: boolean;
  why: string[];
}
export interface DrillLine { id: string; kind: 'engine' | 'human'; color: Color; opening: string; faced: string; plies: DrillPly[] }

const pct = (p: number) => `${Math.max(1, Math.round(p * 100))}%`;

/**
 * A full line from move 1, with a reason for every move.
 * engine: you face the line's replies, then both sides play Stockfish's best moves.
 * human: your moves are Stockfish's best; the opponent plays what players at your
 * level most often play, so the drill shows what to do when they leave theory.
 */
export async function buildDrill(engine: Engine, human: HumanModel, line: FacedLine, kind: 'engine' | 'human', level: number, o: { plies?: number; depth?: number; onProgress?: (d: number, t: number) => void } = {}): Promise<DrillLine> {
  const total = o.plies ?? 20, depth = o.depth ?? 14;
  const g = new Chess();
  const plies: DrillPly[] = [];
  let onLine = true;
  // A drill always ends on your move, so an opponent's last move never goes unanswered.
  for (let i = 0; (i < total || g.turn() === line.color) && i < total + 1 && !g.isGameOver(); i++) {
    const fen = g.fen();
    const yours = g.turn() === line.color;
    const lines = await engine.analyse(fen, { depth, multipv: 3, movetime: 2000 });
    if (!lines.length) break;
    const best = lines[0];
    let uci: string;
    let share: number | undefined;
    let keptYours = false;
    if (yours) {
      // Inside your line, keep your repertoire move when it is sound, so the drill stays in your opening.
      const planned = onLine && i < line.moves.length ? line.moves[i] : undefined;
      uci = best.move;
      if (planned && planned !== best.move) {
        const mine = lines.find((l) => l.move === planned) ?? (await engine.analyse(fen, { depth, searchMoves: [planned], movetime: 1500 }))[0];
        if (mine && winChance(best) - winChance(mine) < POLICY.soundLoss) { uci = planned; keptYours = true; }
      }
    } else {
      const probs = await human.predict(fen, level);
      const faced = onLine && i < line.moves.length ? line.moves[i] : undefined;
      if (faced) uci = faced;
      else if (kind === 'engine') uci = best.move;
      else uci = [...probs].sort((a, b) => b[1] - a[1])[0]?.[0] ?? best.move;
      share = probs.get(uci);
    }
    if (onLine && line.moves[i] !== undefined && line.moves[i] !== uci) onLine = false;
    let loss = 0;
    if (uci !== best.move) {
      const known = lines.find((l) => l.move === uci) ?? (await engine.analyse(fen, { depth, searchMoves: [uci], movetime: 1500 }))[0];
      loss = known ? Math.max(0, winChance(best) - winChance(known)) : 0;
    }
    const san = lineToSan(fen, [uci])[0];
    const bestSan = lineToSan(fen, [best.move])[0];
    const prev = plies[plies.length - 1];
    const why = explainMove(fen, uci, prev ? { uci: prev.uci, captured: /x/.test(prev.san) } : undefined);
    // Engine context, from your side of the board.
    const after = new Chess(fen); applyUci(after, uci);
    const reply = after.isGameOver() ? undefined : (await engine.analyse(after.fen(), { depth: Math.max(10, depth - 2), movetime: 1200 }))[0];
    const forYou = reply ? (yours ? 100 - winChance(reply) : winChance(reply)) : after.isCheckmate() ? (yours ? 100 : 0) : 50;
    const outOfPrep = !yours && loss >= 3;
    if (yours) {
      if (prev?.outOfPrep) why.unshift(`This is how to answer ${prev.san}.`);
      if (keptYours) why.push(`Your repertoire move and sound; Stockfish's first choice is ${bestSan}, which also works.`);
      else why.push(lines.length > 1 && winChance(lines[0]) - winChance(lines[1]) >= 5 ? "Stockfish's clear first choice: the alternatives are noticeably worse." : "Stockfish's top choice.");
    } else {
      if (share !== undefined) why.push(`${pct(share)} of players at your level play this.`);
      if (outOfPrep) why.push(loss >= 10 ? `This is a mistake: ${bestSan} was best. Look for a way to punish it.` : `This leaves the best line (${bestSan} was best), which gives you a small chance.`);
      else if (uci !== best.move) why.push(`A sound alternative to ${bestSan}.`);
    }
    why.push(evalPhrase(forYou));
    plies.push({ uci, san, yours, accepted: yours ? [...new Set([uci, ...acceptedMoves(lines, 'engine')])] : [uci], bestSan, loss, share, outOfPrep, why });
    applyUci(g, uci);
    o.onProgress?.(i + 1, total);
  }
  return { id: `${line.id}|${kind}`, kind, color: line.color, opening: line.opening, faced: line.id, plies };
}
