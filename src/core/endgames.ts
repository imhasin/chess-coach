import { Chess, type Square } from 'chess.js';
import { applyUci } from './chess';
import type { Color } from './types';
import type { Mistake } from './analysis';

/*
 * Endgame drills. Every position below was checked against the Lichess
 * tablebase (Syzygy): the goal (win or draw) is what perfect play gives.
 * During a drill the tablebase judges each of your moves and plays the
 * defence, so the feedback is exact, not an engine estimate. Positions with
 * more than seven pieces fall back to Stockfish.
 */

export type EndgameGroup = 'mate' | 'pawn' | 'rook' | 'queen' | 'minor';
export const GROUP_LABELS: Record<EndgameGroup, string> = {
  mate: 'Basic checkmates', pawn: 'Pawn endgames', rook: 'Rook endgames', queen: 'Queen endgames', minor: 'Bishop and knight endgames',
};

export interface EndgameDrill {
  id: string; name: string; group: EndgameGroup;
  /** rating from which this is worth learning */
  minElo: number;
  goal: 'win' | 'draw';
  /** your side (always the side to move at the start) */
  side: Color;
  fens: string[];
  /** generate fresh starting positions with these pieces (validated against the tablebase before use) */
  random?: { white: string; black: string };
  /** stop when a pawn promotes with the goal kept (pawn endgames), instead of playing on to mate */
  endOnPromotion?: boolean;
  /** for draw drills: how many of your moves you must hold the draw */
  holdMoves?: number;
  summary: string;
  /** the technique, in a few short steps (read out by the voice coach) */
  lesson: string[];
}

export const ENDGAMES: EndgameDrill[] = [
  { id: 'kqk', name: 'Queen checkmate', group: 'mate', minElo: 400, goal: 'win', side: 'w', fens: ['8/8/8/4k3/8/8/8/3QK3 w - - 0 1'], random: { white: 'KQ', black: 'K' },
    summary: 'King and queen against a lone king.',
    lesson: ['Use the queen to shrink the box the enemy king lives in: stay a knight\'s move away from it.', 'When the king is on the edge, bring your own king up to support the queen.', 'Watch for stalemate: always leave the enemy king a square until you give mate.'] },
  { id: 'krrk', name: 'Two-rook ladder mate', group: 'mate', minElo: 400, goal: 'win', side: 'w', fens: ['8/8/3k4/8/8/8/8/R3K2R w - - 0 1'], random: { white: 'KRR', black: 'K' },
    summary: 'Two rooks push the king to the edge rank by rank.',
    lesson: ['One rook cuts the king off along a rank or file, the other gives check on the next one.', 'Walk the king to the edge like climbing a ladder.', 'If the king attacks a rook, move that rook far away along its line.'] },
  { id: 'krk', name: 'Rook checkmate', group: 'mate', minElo: 700, goal: 'win', side: 'w', fens: ['8/8/8/4k3/8/8/8/R3K3 w - - 0 1'], random: { white: 'KR', black: 'K' },
    summary: 'King and rook against a lone king.',
    lesson: ['Cut the enemy king off with the rook, then bring your king closer.', 'Give check with the rook when the kings face each other (opposition), pushing the king back one line.', 'When the kings are not facing each other, make a waiting move with the rook.'] },
  { id: 'kpk-sixth', name: 'King on the sixth rank', group: 'pawn', minElo: 900, goal: 'win', side: 'w', fens: ['4k3/8/4K3/4P3/8/8/8/8 w - - 0 1'], endOnPromotion: true,
    summary: 'King in front of its pawn on the sixth rank wins, whoever is to move.',
    lesson: ['Your king in front of the pawn on the sixth rank always wins (except with a rook pawn).', 'Step sideways to make way for the pawn, keeping the enemy king from the queening square.', 'Do not push the pawn too early: the king leads, the pawn follows.'] },
  { id: 'kpk-opposition', name: 'Taking the opposition', group: 'pawn', minElo: 900, goal: 'win', side: 'w', fens: ['8/8/4k3/8/8/4K3/4P3/8 w - - 0 1'], endOnPromotion: true,
    summary: 'Win by putting your king in front of the pawn with the opposition.',
    lesson: ['Lead with the king, not the pawn.', 'Opposition: kings face each other with one square between them, and the other side must move.', 'Gain ground with the king first; the pawn moves only when the king has reached a key square.'] },
  { id: 'kpk-key', name: 'Key squares', group: 'pawn', minElo: 1000, goal: 'win', side: 'w', fens: ['8/8/3k4/8/3K4/8/3P4/8 w - - 0 1', '8/4k3/8/8/4K3/8/4P3/8 w - - 0 1'], endOnPromotion: true,
    summary: 'Reach a key square in front of the pawn and the pawn promotes.',
    lesson: ['The key squares of a pawn are two ranks in front of it (and beside that square).', 'If your king reaches one of them, the pawn promotes no matter what.', 'A pawn move can be a spare tempo to win the opposition back.'] },
  { id: 'kpk-defend', name: 'Holding king and pawn', group: 'pawn', minElo: 900, goal: 'draw', side: 'b', fens: ['4k3/8/8/4P3/4K3/8/8/8 b - - 0 1', '8/8/8/4k3/8/4P3/4K3/8 b - - 0 1'], holdMoves: 15,
    summary: 'Defend against king and pawn by keeping the opposition.',
    lesson: ['Stay in front of the pawn with your king.', 'When the enemy king moves up, face it (take the opposition).', 'If you are pushed to the back rank, step straight back in front of the pawn, never to the side.'] },
  { id: 'square', name: 'The rule of the square', group: 'pawn', minElo: 800, goal: 'draw', side: 'w', fens: ['7k/8/8/8/p7/8/4K3/8 w - - 0 1'], holdMoves: 6,
    summary: 'Can your king catch the pawn? Draw the square to know.',
    lesson: ['Draw a square from the pawn to its queening rank.', 'If your king can step into that square, it catches the pawn.', 'Head straight for the square: a single wasted move can be too late.'] },
  { id: 'outside-passer', name: 'Outside passed pawn', group: 'pawn', minElo: 1300, goal: 'win', side: 'w', fens: ['8/6kp/8/8/P7/8/6KP/8 w - - 0 1'], endOnPromotion: true,
    summary: 'A passed pawn far from the kings drags the enemy king away.',
    lesson: ['Push the outside passed pawn to pull the enemy king over.', 'While the enemy king chases it, your king walks to the other pawns and eats them.', 'Do not rush: keep the pawn far enough away that the king must spend many moves on it.'] },
  { id: 'breakthrough', name: 'Pawn breakthrough', group: 'pawn', minElo: 1600, goal: 'win', side: 'w', fens: ['8/ppp5/8/PPP5/8/8/8/k5K1 w - - 0 1'], endOnPromotion: true,
    summary: 'Three pawns against three: a sacrifice creates a passed pawn.',
    lesson: ['When the kings are far away, a pawn sacrifice can force a passed pawn through.', 'Here the middle pawn goes first: b6! and whichever way Black captures, another pawn breaks through.', 'Count the moves: your new passed pawn must queen before the enemy king or pawns arrive.'] },
  { id: 'q-vs-p', name: 'Queen against a pawn on the seventh', group: 'queen', minElo: 1500, goal: 'win', side: 'w', fens: ['K7/8/8/8/8/8/3pk3/7Q w - - 0 1'],
    summary: 'Force the king in front of its own pawn, then bring your king closer.',
    lesson: ['Check and pin until the enemy king has to stand in front of its pawn.', 'Each time it does, you gain one free move to bring your king closer.', 'Repeat until your king helps win the pawn or give mate.'] },
  { id: 'q-vs-p-draw', name: 'Stalemate defence with a bishop pawn', group: 'queen', minElo: 1700, goal: 'draw', side: 'b', fens: ['K7/8/8/8/8/8/1kp4Q/8 b - - 0 1'], holdMoves: 12,
    summary: 'Against a queen, a pawn on the seventh on the c- or f-file can still draw.',
    lesson: ['With a bishop pawn, your king can run into the corner.', 'If the queen takes the pawn, it is stalemate.', 'Stay next to your pawn and the corner; do not walk out into the open.'] },
  { id: 'lucena', name: 'Lucena position', group: 'rook', minElo: 1600, goal: 'win', side: 'w', fens: ['3K4/3P1k2/8/8/8/8/2r5/4R3 w - - 0 1'], endOnPromotion: true,
    summary: 'The winning method in rook and pawn against rook: build a bridge.',
    lesson: ['First check the enemy king one file further away.', 'Bring your rook to the fourth rank: this is the bridge.', 'Walk your king out; when the checks come, block with the rook and the pawn promotes.'] },
  { id: 'philidor', name: 'Philidor defence', group: 'rook', minElo: 1500, goal: 'draw', side: 'b', fens: ['4k3/7R/8/3PK3/8/8/8/1r6 b - - 0 1'], holdMoves: 15,
    summary: 'The basic drawing method against rook and pawn.',
    lesson: ['Keep your rook on your third rank (the sixth for Black) so the enemy king cannot come forward.', 'When the pawn advances to that rank, swing your rook behind it and give checks from far away.', 'Keep your king in front of the pawn.'] },
  { id: 'r-vs-p', name: 'Rook against a pawn', group: 'rook', minElo: 1600, goal: 'win', side: 'w', fens: ['8/8/8/8/2k5/8/1p6/1R2K3 w - - 0 1'],
    summary: 'Stop the pawn with rook and king together.',
    lesson: ['Your rook behind or in front of the pawn stops it; your king must come to help.', 'Count the moves: the wrong king move lets the pawn promote with support.', 'Win the pawn, then give mate with king and rook.'] },
  { id: 'r-vs-p-draw', name: 'Pawn against a rook: hold the draw', group: 'rook', minElo: 1700, goal: 'draw', side: 'b', fens: ['8/8/8/8/8/2k5/1p6/1R2K3 b - - 0 1'], holdMoves: 10,
    summary: 'Your king next to its pawn can force a draw against the rook.',
    lesson: ['Keep your king beside the pawn so the rook cannot simply take it.', 'Use your king to keep the enemy king out.', 'The rook alone cannot win a well-supported pawn on the seventh.'] },
  { id: 'vancura', name: 'Vancura defence', group: 'rook', minElo: 2000, goal: 'draw', side: 'b', fens: ['R7/6k1/P4r2/8/8/8/8/K7 b - - 0 1'], holdMoves: 15,
    summary: 'Against an a-pawn supported by a rook from the front, attack the pawn from the side.',
    lesson: ['Your rook attacks the pawn from the side, from the sixth rank.', 'Then the enemy rook is tied to the pawn and their king cannot hide from checks.', 'Keep your king near g7 and h7, out of the rook\'s checks.'] },
  { id: 'q-vs-r', name: 'Queen against rook', group: 'queen', minElo: 2100, goal: 'win', side: 'w', fens: ['3k4/3r4/3K4/8/8/8/8/7Q w - - 0 1'],
    summary: 'Separate the rook from the king, then win it with a fork.',
    lesson: ['Push the king and rook to the edge together.', 'Use waiting moves to force the rook away from its king.', 'Once separated, a queen check will fork the king and rook.'] },
  { id: 'kbbk', name: 'Two-bishop checkmate', group: 'minor', minElo: 1600, goal: 'win', side: 'w', fens: ['8/8/8/4k3/8/8/8/2B1KB2 w - - 0 1'], random: { white: 'KBB', black: 'K' },
    summary: 'Two bishops side by side form a wall the king cannot cross.',
    lesson: ['Place the bishops next to each other to cut off diagonals.', 'Bring your king up to take squares from the enemy king.', 'Drive it to a corner, then mate; watch for stalemate.'] },
  { id: 'kbnk', name: 'Bishop and knight checkmate', group: 'minor', minElo: 2000, goal: 'win', side: 'w', fens: ['8/8/8/4k3/8/8/8/1N2KB2 w - - 0 1'], random: { white: 'KBN', black: 'K' },
    summary: 'Mate can only be forced in a corner of the bishop\'s colour.',
    lesson: ['Drive the king to the edge first, then towards a corner your bishop controls.', 'The W-manoeuvre: the knight hops in a W shape to keep the king from escaping along the edge.', 'You have 50 moves: work steadily.'] },
  { id: 'wrong-bishop', name: 'Wrong-coloured bishop', group: 'minor', minElo: 1400, goal: 'draw', side: 'b', fens: ['8/8/8/4k3/8/8/6KP/5B2 b - - 0 1'], holdMoves: 15,
    summary: 'A rook pawn with a bishop that cannot control the queening square only draws.',
    lesson: ['Run your king to the corner in front of the rook pawn.', 'The bishop cannot drive you out, because it does not control that corner square.', 'Stay in or next to the corner until it is stalemate or the pawn is gone.'] },
  { id: 'opposite-bishops', name: 'Opposite-coloured bishops', group: 'minor', minElo: 1600, goal: 'draw', side: 'b', fens: ['8/4kb2/8/8/3PP3/8/8/2B1K3 b - - 0 1'], holdMoves: 15,
    summary: 'Even two pawns down, opposite-coloured bishops often hold.',
    lesson: ['Blockade the pawns on squares of your bishop\'s colour.', 'Your king stands in front of the pawns; your bishop stops any pawn that breaks free.', 'Never let your bishop be attacked by a pawn without a safe square to go to.'] },
];

// ---------- tablebase answers ----------

export type Category = 'win' | 'unknown' | 'syzygy-win' | 'maybe-win' | 'cursed-win' | 'draw' | 'blessed-loss' | 'maybe-loss' | 'syzygy-loss' | 'loss';
const CATEGORIES = new Set<string>(['win', 'unknown', 'syzygy-win', 'maybe-win', 'cursed-win', 'draw', 'blessed-loss', 'maybe-loss', 'syzygy-loss', 'loss']);
export interface TbMove { uci: string; san: string; category: Category; dtz: number | null; dtm: number | null }
/** Category for the side to move; each move's category is for the opponent after it, best moves first. */
export interface TbResult { category: Category; dtz: number | null; dtm: number | null; moves: TbMove[] }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Checks a tablebase answer against the position it was asked about. Returns null if anything is off. */
export function parseTablebase(raw: unknown, fen: string): TbResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.category !== 'string' || !CATEGORIES.has(r.category) || !Array.isArray(r.moves)) return null;
  const legal = new Map(new Chess(fen).moves({ verbose: true }).map((m) => [m.from + m.to + (m.promotion ?? ''), m.san]));
  const moves: TbMove[] = [];
  for (const m of r.moves as unknown[]) {
    if (!m || typeof m !== 'object') return null;
    const x = m as Record<string, unknown>;
    if (typeof x.uci !== 'string' || !legal.has(x.uci) || typeof x.category !== 'string' || !CATEGORIES.has(x.category)) return null;
    moves.push({ uci: x.uci, san: legal.get(x.uci)!, category: x.category as Category, dtz: num(x.dtz), dtm: num(x.dtm) });
  }
  if (moves.length !== legal.size) return null;
  return { category: r.category as Category, dtz: num(r.dtz), dtm: num(r.dtm), moves };
}

/** Outcome for the side to move, from a category. */
export const outcome = (c: Category): 'win' | 'draw' | 'loss' | 'unknown' =>
  c === 'win' || c === 'syzygy-win' || c === 'maybe-win' ? 'win'
    : c === 'loss' || c === 'syzygy-loss' || c === 'maybe-loss' ? 'loss'
      : c === 'unknown' ? 'unknown' : 'draw';
/** Outcome for the mover of a move (the move's category is from the opponent's side). */
export const moveOutcome = (m: TbMove) => ({ win: 'loss', loss: 'win', draw: 'draw', unknown: 'unknown' } as const)[outcome(m.category)];

const rank = { loss: 0, draw: 1, unknown: 1, win: 2 } as const;
/** Does this move keep the drill's goal? A win in a draw drill is fine too. */
export const keepsGoal = (m: TbMove, goal: 'win' | 'draw') => rank[moveOutcome(m)] >= rank[goal];

export interface MoveJudgement {
  ok: boolean;
  /** the moves that would have kept the goal, best first */
  good: string[];
  /** feedback sentences, each read straight from the tablebase */
  text: string[];
}

const mateMoves = (dtm: number | null) => (dtm === null ? null : Math.ceil(Math.abs(dtm) / 2));

/** Judges your move against the tablebase. */
export function judgeEndgameMove(tb: TbResult, uci: string, goal: 'win' | 'draw'): MoveJudgement {
  const m = tb.moves.find((x) => x.uci === uci);
  const good = tb.moves.filter((x) => keepsGoal(x, goal)).map((x) => x.san);
  if (!m) return { ok: false, good, text: ['That move is not legal here.'] };
  const res = moveOutcome(m);
  const ok = keepsGoal(m, goal);
  const text: string[] = [];
  if (ok) {
    if (res === 'win') {
      const n = mateMoves(m.dtm);
      text.push(n !== null ? `${m.san} keeps the win: checkmate in ${n} more move${n === 1 ? '' : 's'} with best play.` : `${m.san} keeps the win.`);
      const best = tb.moves[0];
      const bn = mateMoves(best.dtm);
      if (best.uci !== uci && bn !== null && n !== null && bn < n) text.push(`Fastest was ${best.san} (mate in ${bn}).`);
    } else text.push(`${m.san} holds the draw.`);
  } else {
    text.push(res === 'loss' ? `${m.san} loses: with best play the other side now wins.` : `${m.san} lets the win slip: the position is now a draw.`);
    if (good.length) text.push(`Moves that ${goal === 'win' ? 'keep the win' : 'hold the draw'}: ${good.slice(0, 5).join(', ')}.`);
  }
  return { ok, good, text };
}

/** The defender's choice: the tablebase's best move (the API lists best first). */
export const defence = (tb: TbResult): TbMove | undefined => tb.moves[0];

// ---------- random starting positions ----------

/** A small seeded random generator, so a drill can be repeated. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Random legal position with the given pieces (e.g. KQ v K), white to move, nobody in check. */
export function randomPosition(white: string, black: string, rand: () => number): string | null {
  for (let attempt = 0; attempt < 200; attempt++) {
    const g = new Chess(); g.clear();
    const used = new Set<string>();
    let ok = true;
    const bishops: number[] = [];
    for (const [pieces, color] of [[white, 'w'], [black, 'b']] as const) {
      for (const p of pieces.toLowerCase()) {
        let sq = '';
        for (let t = 0; t < 50 && !sq; t++) {
          const f = Math.floor(rand() * 8), r = Math.floor(rand() * 8);
          const s = String.fromCharCode(97 + f) + (r + 1);
          if (used.has(s) || (p === 'p' && (r === 0 || r === 7))) continue;
          // Two bishops of one side must stand on different colours.
          if (p === 'b' && color === 'w' && bishops.length && bishops[0] === (f + r) % 2) continue;
          sq = s;
          if (p === 'b' && color === 'w') bishops.push((f + r) % 2);
        }
        if (!sq || !g.put({ type: p as 'k', color }, sq as Square)) { ok = false; break; }
        used.add(sq);
      }
    }
    if (!ok) continue;
    const fen = g.fen().replace(/ [wb] .*$/, ' w - - 0 1');
    try {
      const x = new Chess(fen);
      const kings = x.board().flat().filter((p) => p?.type === 'k').map((p) => p!.square);
      const d = (a: string, b: string) => Math.max(Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), Math.abs(Number(a[1]) - Number(b[1])));
      if (kings.length !== 2 || d(kings[0], kings[1]) < 2) continue;
      if (x.inCheck() || x.isGameOver()) continue;
      // The side not to move must not be in check either.
      const flip = new Chess(fen.replace(' w ', ' b '));
      if (flip.inCheck()) continue;
      return fen;
    } catch { continue; }
  }
  return null;
}

// ---------- drill progress ----------

export const pieceCount = (fen: string) => (fen.split(' ')[0].match(/[a-zA-Z]/g) ?? []).length;

/** Has the drill been completed after this position? */
export function drillFinished(d: EndgameDrill, fenAfter: string, yourMoves: number, lastMoveWasPromotion: boolean): 'done' | 'over' | null {
  const g = new Chess(fenAfter);
  if (g.isCheckmate()) return g.turn() === d.side ? 'over' : 'done';
  if (g.isGameOver()) return d.goal === 'draw' ? 'done' : 'over';
  if (d.endOnPromotion && lastMoveWasPromotion) return 'done';
  if (d.goal === 'draw' && yourMoves >= (d.holdMoves ?? 15)) return 'done';
  return null;
}

/** Applies a move and reports whether it promoted. */
export function play(fen: string, uci: string) {
  const g = new Chess(fen);
  const m = applyUci(g, uci);
  return m ? { fen: g.fen(), san: m.san, promoted: !!m.promotion } : null;
}

// ---------- which endgames matter for you ----------

export function endgameGroupOf(fen: string): EndgameGroup | null {
  const board = fen.split(' ')[0];
  if (/[qQ]/.test(board)) return 'queen';
  if (/[rR]/.test(board)) return 'rook';
  if (/[bBnN]/.test(board)) return 'minor';
  if (/[pP]/.test(board)) return 'pawn';
  return null;
}

/** Endgame mistakes in your games, by kind of endgame. */
export function endgameProfile(mistakes: Pick<Mistake, 'phase' | 'fenBefore' | 'loss'>[]) {
  const out = new Map<EndgameGroup, { mistakes: number; loss: number }>();
  for (const m of mistakes) {
    if (m.phase !== 'endgame') continue;
    const g = endgameGroupOf(m.fenBefore);
    if (!g) continue;
    const x = out.get(g) ?? { mistakes: 0, loss: 0 };
    x.mistakes++; x.loss += m.loss;
    out.set(g, x);
  }
  return out;
}

/** Drills for your level, the kinds of endgame you go wrong in first. */
export function endgamePlan(level: number, profile: Map<EndgameGroup, { mistakes: number; loss: number }>) {
  const weight = (d: EndgameDrill) => (profile.get(d.group)?.loss ?? 0);
  const now = ENDGAMES.filter((d) => d.minElo <= level + 200).sort((a, b) => weight(b) - weight(a) || a.minElo - b.minElo);
  const later = ENDGAMES.filter((d) => d.minElo > level + 200).sort((a, b) => a.minElo - b.minElo);
  return { now, later };
}
