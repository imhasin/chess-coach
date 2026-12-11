import { Chess } from 'chess.js';
import { applyUci } from './chess';
import { explainMoveMarked, stopsThreatMarked, type Marked, type Tag } from './why';

/**
 * One short explanation per move of a line: what the move does, and when it answers
 * the opponent's last move, that it does ("to guard it"). Only the most important of the
 * computed reasons is said, a second one only when it matters too, and a routine reason
 * that was already said earlier in the line is said more briefly. Every phrase comes from
 * a reason checked on the board (why.ts), so the short form is as true as the long one.
 */
export interface Brief {
  san: string;
  yours: boolean;
  /** what the move does, lower case, no full stop: "hits your pawn on e4" */
  what: string;
  /** set when the move answers the opponent's threat on the same square */
  answer?: 'guard it' | 'save it' | 'stop that';
  /** the square the main reason is about (a threat's target), so the next move can answer it */
  about?: string;
  /** the main reason's kind */
  tag?: Tag | 'plan';
  /** a short extra note: a mistake by the opponent, or a common slip to avoid on your move */
  note?: string;
}

/** Most important first. Answers to threats come before routine development. */
const RANK: Record<Tag, number> = {
  mate: 100, capture: 90, recapture: 88, mateThreat: 86, escape: 80, protect: 79, stops: 78, threat: 76, pin: 70,
  castle: 66, aims: 60, challenge: 56, keepsOut: 52, develop: 50, centre: 46, castlePrep: 40, control: 30, opens: 26, space: 22, check: 0,
};
/** Reasons that come up again and again in an opening; the second time they are said more briefly. */
const ROUTINE = new Set<Tag>(['develop', 'centre', 'castlePrep', 'control', 'opens', 'space']);
/** Reasons strong enough to be said alongside the main one ("takes the pawn and hits the rook"). */
const STRONG = 55;

export interface PlyLike {
  uci: string; san: string; yours: boolean; loss?: number; outOfPrep?: boolean; share?: number;
  reason?: { plan?: string; warn?: string; next?: string; trap?: { san: string; share: number } };
}

/** Reasons about one of the other side's pieces: said as "your" piece when the opponent moves. */
const ABOUT_THEIRS = new Set<Tag>(['capture', 'threat', 'pin', 'challenge', 'keepsOut']);

/** The short phrase of a reason, as said for this side. */
function short(r: Marked, routineSaid: boolean, yours: boolean): string {
  let t = r.short!;
  if (r.tag === 'develop' && routineSaid) t = t.replace(/ and eyes .*$/, '');
  if (!yours && ABOUT_THEIRS.has(r.tag!)) t = t.replace(/\bthe (pawn|knight|bishop|rook|queen)\b/, 'your $1');
  return t;
}

/** Your next move in Stockfish's main line, from the stored plan sentence (or the structured field). */
function nextMove(p: PlyLike): string | undefined {
  return p.reason?.next ?? p.reason?.plan?.match(/next (\S+?)[,.( ]/)?.[1];
}

/** A common slip to avoid on your move, from the stored warning. */
function trapOf(p: PlyLike): { san: string; share: string } | undefined {
  if (p.reason?.trap) return { san: p.reason.trap.san, share: `${Math.round(p.reason.trap.share * 100)}%` };
  const m = p.reason?.warn?.match(/^Careful: (\d+%) of players at your level play (\S+) here/);
  return m ? { san: m[2], share: m[1] } : undefined;
}

/** The short explanation of every move in the line, in order. */
export function briefLine(plies: PlyLike[], startFen?: string): Brief[] {
  const g = startFen ? new Chess(startFen) : new Chess();
  const said = { w: new Set<Tag>(), b: new Set<Tag>() };
  const out: Brief[] = [];
  let prev: PlyLike | undefined;
  for (const p of plies) {
    const fen = g.fen();
    const side = g.turn();
    const reasons = explainMoveMarked(fen, p.uci, prev ? { uci: prev.uci, captured: /x/.test(prev.san) } : undefined).filter((r) => r.tag);
    const stopped = stopsThreatMarked(fen, p.uci);
    if (stopped?.tag) reasons.push(stopped);
    const check = reasons.some((r) => r.tag === 'check');
    const ranked = reasons.filter((r) => r.tag !== 'check').sort((a, b) => RANK[b.tag!] - RANK[a.tag!]);
    // Guarding a piece and stopping the capture of it are the same reason: keep the plainer one.
    const deduped = ranked.filter((r, i) => !(r.tag === 'stops' && ranked.some((o, j) => j !== i && (o.tag === 'protect' || o.tag === 'escape'))));
    // A routine reason said before (by the same side) gives way to anything new.
    const fresh = deduped.filter((r) => !(ROUTINE.has(r.tag!) && said[side].has(r.tag!)));
    const main = fresh[0] ?? deduped[0];
    const brief: Brief = { san: p.san, yours: p.yours, what: '' };
    const last = out[out.length - 1];
    if (main) {
      brief.tag = main.tag;
      brief.about = main.square;
      // An answer to the opponent's threat on the same square ("guards it").
      if (last && last.yours !== p.yours && last.about && (last.tag === 'threat' || last.tag === 'mateThreat' || last.tag === 'pin' || last.tag === 'challenge')) {
        const on = (t: Tag) => deduped.some((r) => r.tag === t && r.square === last.about);
        if (on('escape')) brief.answer = 'save it';
        else if (on('protect')) brief.answer = 'guard it';
        else if (on('stops') && last.tag !== 'challenge') brief.answer = 'stop that';
      }
      const answers = (r: Marked) => !!brief.answer && (r.tag === 'escape' || r.tag === 'protect' || r.tag === 'stops') && r.square === last?.about;
      // As an answer the square goes without saying: "guards the pawn", "stops that".
      const phrase = (r: Marked, routine: boolean) => (answers(r) ? (r.tag === 'stops' ? 'stops that' : r.short!.replace(/ on [a-h][1-8]$/, '')) : short(r, routine, p.yours));
      let what = phrase(main, said[side].has(main.tag!));
      const second = fresh.find((r) => r !== main && RANK[r.tag!] >= STRONG && r.tag !== main.tag && r.square !== main.square);
      if (second && RANK[main.tag!] >= STRONG) what += ` and ${phrase(second, false)}`;
      if (check && main.tag !== 'mate') what += ', with check';
      brief.what = what;
      for (const r of reasons) if (r.tag) said[side].add(r.tag);
    } else if (check) {
      brief.what = 'gives check';
    }
    // A quiet move with no concrete point of its own: say what comes next in Stockfish's main line.
    const next = nextMove(p);
    if ((!main || RANK[main.tag!] < 40) && next) {
      brief.what = brief.what ? `${brief.what}, planning ${next}` : `planning ${next}`;
      if (!main) brief.tag = 'plan';
    }
    if (!brief.what) brief.what = 'a quiet move';
    if (!p.yours && p.outOfPrep) brief.note = (p.loss ?? 0) >= 10 ? 'A mistake: look for a way to punish it.' : 'Not the best move, which gives you a small edge.';
    const trap = p.yours ? trapOf(p) : undefined;
    if (trap) brief.note = `Not ${trap.san}: ${trap.share} of players at your level play it, but it is clearly worse.`;
    out.push(brief);
    applyUci(g, p.uci);
    prev = p;
  }
  return out;
}

/** "Nf6: hits your pawn on e4." */
export function saidMove(b: Brief): string {
  return `${b.san}: ${b.what}.${b.note && !b.yours ? ` ${b.note}` : ''}`;
}
/** Guided: "Now d3: guards the pawn." or "Now Bc4: eyes f7, defended only by the king." */
export function promptMove(b: Brief): string {
  return `Now ${b.san}: ${b.what}.${b.note ? ` ${b.note}` : ''}`;
}
/** After you played it (from memory): "d3 guards the pawn." */
export function playedMove(b: Brief): string {
  return `${b.san} ${b.what}.`;
}
