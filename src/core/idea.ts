import { Chess, type Square, type PieceSymbol } from 'chess.js';
import { applyUci, exchangeGain, NAME, other } from './chess';
import { POLICY } from './verdict';
import type { Color, MoveAssessment } from './types';

/** What the player says they were trying to do. Every check below is computed from the position. */
export type IdeaKind = 'attack' | 'defend' | 'escape' | 'capture' | 'check' | 'mate' | 'develop' | 'centre' | 'castle' | 'other';
export interface Idea { kind: IdeaKind; square?: Square; label: string; text?: string }
export interface Arrow { from: Square; to: Square; brush: 'green' | 'red' | 'blue' | 'yellow' }
export interface IdeaVerdict { tone: 'good' | 'partly' | 'flawed'; points: string[]; arrows: Arrow[]; betterArrow?: Arrow }

const CENTRE = new Set(['d4', 'e4', 'd5', 'e5']);
const name = (t: PieceSymbol) => NAME[t];

/** The same position with the other side to move (a "pass"), or null when that is illegal. */
export function passTurn(fen: string): Chess | null {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  try {
    // Passing is meaningless when the side to move is in check.
    if (new Chess(fen).inCheck()) return null;
    return new Chess(parts.join(' '));
  } catch { return null; }
}

/** Pieces of `color` that the side to move in `g` can win material against (static exchange). */
function danger(g: Chess, square: Square) { return exchangeGain(g, square); }

function moveOf(fen: string, uci: string) {
  const g = new Chess(fen);
  const m = applyUci(g, uci);
  return m ? { g, m } : null;
}

/** Ideas this move could plausibly serve, offered as quick choices. Only ones that are true of the position. */
export function suggestIdeas(fenBefore: string, uci: string): Idea[] {
  const r = moveOf(fenBefore, uci);
  if (!r) return [{ kind: 'other', label: 'Something else' }];
  const { g: after, m } = r;
  const me = m.color as Color;
  const out: Idea[] = [];
  if (after.isCheckmate()) out.push({ kind: 'mate', label: 'Checkmate' });
  else if (after.inCheck()) out.push({ kind: 'check', label: 'Give check' });
  if (m.captured) out.push({ kind: 'capture', square: m.to as Square, label: `Win the ${name(m.captured)} on ${m.to}` });
  // Pieces the moved piece newly attacks.
  const before = new Chess(fenBefore);
  for (const row of after.board()) for (const p of row) {
    if (!p || p.color === me || p.type === 'k') continue;
    if (!after.attackers(p.square, me).includes(m.to as Square)) continue;
    if (before.attackers(p.square, me).includes(m.from as Square) && m.piece !== 'p') continue;
    if (out.filter((i) => i.kind === 'attack').length < 3) out.push({ kind: 'attack', square: p.square, label: `Attack the ${name(p.type)} on ${p.square}` });
  }
  // Your pieces that were in danger before the move.
  const threatsBefore = passTurn(fenBefore);
  if (threatsBefore) for (const row of before.board()) for (const p of row) {
    if (!p || p.color !== me || p.type === 'k' || danger(threatsBefore, p.square) === 0) continue;
    if (p.square === m.from) out.push({ kind: 'escape', square: m.to as Square, label: `Move my ${name(p.type)} out of danger` });
    else out.push({ kind: 'defend', square: p.square, label: `Protect my ${name(p.type)} on ${p.square}` });
  }
  if (m.flags.includes('k') || m.flags.includes('q')) out.push({ kind: 'castle', label: 'Get my king safe' });
  const homeRank = me === 'w' ? '1' : '8';
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === homeRank) out.push({ kind: 'develop', label: `Develop my ${name(m.piece)}` });
  if (CENTRE.has(m.to)) out.push({ kind: 'centre', label: 'Control the centre' });
  out.push({ kind: 'other', label: 'Something else' });
  const seen = new Set<string>();
  return out.filter((i) => { const k = `${i.kind}|${i.square ?? ''}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const KEYWORDS: [IdeaKind, RegExp][] = [
  ['mate', /\b(check)?mate\b|mating/],
  ['castle', /\bcastl|king safe|safe king|king to safety/],
  ['escape', /\b(escape|save|rescue|run away|get (it|my \w+) out|out of danger|was (attacked|hanging|in danger))\b/],
  ['defend', /\b(defend|protect|guard|cover|support|block)\b/],
  ['capture', /\b(take|takes|capture|win|winning|grab|eat|trade|exchange|swap)\b/],
  ['attack', /\b(attack|threat|threaten|pressure|target|hit|trap|go after|fork|pin)\b/],
  ['check', /\bcheck\b/],
  ['develop', /\bdevelop/],
  ['centre', /\bcent(re|er)\b|control/],
];
const PIECE_WORDS: [RegExp, PieceSymbol][] = [[/\bqueen\b/, 'q'], [/\brook\b/, 'r'], [/\bbishop\b/, 'b'], [/\bknight|horse\b/, 'n'], [/\bpawn\b/, 'p'], [/\bking\b/, 'k']];

/** Reads a free-text idea ("I wanted to attack his queen", "protect f7") into a checkable idea. */
export function parseIdea(text: string, fenBefore: string, uci: string): Idea {
  const t = text.toLowerCase();
  const kind = KEYWORDS.find(([, re]) => re.test(t))?.[0] ?? 'other';
  let square = (t.match(/\b([a-h][1-8])\b/)?.[1] as Square | undefined);
  if (!square && (kind === 'attack' || kind === 'capture' || kind === 'defend')) {
    // A piece name without a square: pick the matching piece the idea could be about.
    const piece = PIECE_WORDS.find(([re]) => re.test(t))?.[1];
    const r = moveOf(fenBefore, uci);
    if (piece && r) {
      const me = r.m.color as Color;
      const wantOwn = kind === 'defend';
      const candidates = r.g.board().flat().filter((p) => p && p.type === piece && (p.color === me) === wantOwn);
      const hit = candidates.find((p) => p && (wantOwn || r.g.attackers(p.square, me).includes(r.m.to as Square))) ?? candidates[0];
      square = hit?.square;
    }
  }
  return { kind, square, label: text.trim(), text: text.trim() };
}

const uciOfSan = (fen: string, san?: string) => {
  if (!san) return undefined;
  try { const m = new Chess(fen).move(san); return { from: m.from as Square, to: m.to as Square }; } catch { return undefined; }
};

/** Checks the idea against the position and the engine's verdict. Every sentence is computed, not guessed. */
export function judgeIdea(idea: Idea, a: MoveAssessment): IdeaVerdict {
  const r = moveOf(a.fenBefore, a.moveUci);
  const points: string[] = [];
  const arrows: Arrow[] = [];
  if (!r) return { tone: 'flawed', points: ['That move could not be read.'], arrows };
  const { g: after, m } = r;
  const me = m.color as Color, them = other(me);
  let ideaHolds = true;
  const sq = idea.square;
  switch (idea.kind) {
    case 'attack': {
      const target = sq ? after.get(sq) : undefined;
      if (!sq || !target || target.color === me) { points.push(sq ? `After your move there is no enemy piece on ${sq}.` : 'I could not tell which piece you meant to attack.'); ideaHolds = false; break; }
      const attackers = after.attackers(sq, me);
      if (!attackers.length) { points.push(`Your move does not attack the ${name(target.type)} on ${sq}.`); ideaHolds = false; break; }
      arrows.push({ from: (attackers.includes(m.to as Square) ? m.to : attackers[0]) as Square, to: sq, brush: 'blue' });
      const pass = passTurn(after.fen());
      const gain = target.type === 'k' ? 0 : pass ? danger(pass, sq) : 0;
      if (gain > 0) points.push(`Your move does attack the ${name(target.type)} on ${sq}, and it would win material if your opponent ignored it.`);
      else { points.push(`Your move attacks the ${name(target.type)} on ${sq}, but it is defended well enough that taking it would not win material.`); ideaHolds = false; }
      break;
    }
    case 'defend': {
      const own = sq ? new Chess(a.fenBefore).get(sq) : undefined;
      if (!sq || !own || own.color !== me) { points.push(sq ? `You have no piece on ${sq} to protect.` : 'I could not tell which piece you meant to protect.'); ideaHolds = false; break; }
      const pass = passTurn(a.fenBefore);
      const was = pass ? danger(pass, sq) : 0;
      const now = after.get(sq)?.color === me ? danger(after, sq) : 0;
      if (was === 0) { points.push(`Your ${name(own.type)} on ${sq} was not actually in danger.`); ideaHolds = false; }
      else if (now === 0) { points.push(`Your ${name(own.type)} on ${sq} was in danger, and your move does protect it.`); arrows.push({ from: m.to as Square, to: sq, brush: 'blue' }); }
      else { points.push(`Your ${name(own.type)} on ${sq} is still in danger after your move.`); ideaHolds = false; }
      break;
    }
    case 'escape': {
      const pass = passTurn(a.fenBefore);
      const was = pass ? danger(pass, m.from as Square) : 0;
      const now = danger(after, m.to as Square);
      if (was === 0) { points.push(`Your ${name(m.piece)} on ${m.from} was not actually in danger.`); ideaHolds = false; }
      else if (now === 0) points.push(`Your ${name(m.piece)} was in danger on ${m.from}, and it is safe on ${m.to}.`);
      else { points.push(`Your ${name(m.piece)} is still not safe on ${m.to}.`); ideaHolds = false; }
      break;
    }
    case 'capture':
      if (m.captured) points.push(`You do capture the ${name(m.captured)} on ${m.to}.`);
      else { points.push('Your move does not capture anything.'); ideaHolds = false; }
      break;
    case 'check':
      if (after.inCheck()) points.push('Your move gives check.'); else { points.push('Your move is not a check.'); ideaHolds = false; }
      break;
    case 'mate':
      if (after.isCheckmate()) points.push('And it is checkmate.'); else { points.push(after.inCheck() ? 'It is check, but not checkmate: the king has a way out.' : 'Your move is not a check, so it is not checkmate.'); ideaHolds = false; }
      break;
    case 'develop':
      points.push(m.piece === 'n' || m.piece === 'b' ? `Developing your ${name(m.piece)} is a good plan in the opening.` : `Your move does not develop a knight or bishop; it moves a ${name(m.piece)}.`);
      if (!(m.piece === 'n' || m.piece === 'b')) ideaHolds = false;
      break;
    case 'centre':
      points.push(CENTRE.has(m.to) || after.attackers('e4' as Square, me).length + after.attackers('d4' as Square, me).length + after.attackers('e5' as Square, me).length + after.attackers('d5' as Square, me).length > 0
        ? 'Fighting for the centre is a sound plan.' : 'Your move does not add control of the centre.');
      break;
    case 'castle':
      if (m.flags.includes('k') || m.flags.includes('q')) points.push('Castling to get your king safe is a sound plan.');
      else points.push('Your move does not castle.');
      break;
    default:
      break;
  }

  const sound = a.loss < POLICY.soundLoss;
  const reply = uciOfSan(a.fenAfter, a.refutationSan[0]);
  const better = uciOfSan(a.fenBefore, a.betterSan[0]);
  if (sound) {
    points.push(a.loss < 2 ? 'The move itself holds up: the engine finds nothing better.' : 'The move itself is sound.');
  } else {
    const cause = a.findings.find((f) => f.concept !== 'positional' && f.concept !== 'opening_principle');
    points.push(cause ? `The problem is elsewhere: ${cause.text}.` : 'But the engine rates the move clearly worse, even though no single tactic explains it.');
    if (reply) { points.push(`Your opponent's best answer is ${a.refutationSan[0]}.`); arrows.push({ ...reply, brush: 'red' }); }
    if (better) points.push(`${a.betterSan[0]} was better.`);
  }
  // A pinned or threatened piece of yours the opponent can now win, drawn in yellow.
  if (!sound) {
    for (const row of after.board()) for (const p of row) {
      if (p && p.color === me && p.type !== 'k' && danger(after, p.square) >= 2 && !arrows.some((x) => x.to === p.square)) {
        const attacker = after.attackers(p.square, them)[0];
        if (attacker) { arrows.push({ from: attacker, to: p.square, brush: 'yellow' }); break; }
      }
    }
  }
  return {
    tone: sound ? (ideaHolds ? 'good' : 'partly') : 'flawed', points, arrows,
    betterArrow: better && !sound ? { ...better, brush: 'green' } : undefined,
  };
}

/** SAN to words for the voice coach: "Nxf7+" becomes "knight takes f7, check". */
export function sanToSpeech(san: string): string {
  if (/^O-O-O/.test(san)) return 'castles long';
  if (/^O-O/.test(san)) return 'castles';
  const m = san.match(/^([KQRBN])?([a-h]?[1-8]?)(x)?([a-h][1-8])(=([QRBN]))?([+#])?/);
  if (!m) return san;
  const P: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };
  const words = [m[1] ? P[m[1]] : m[3] ? m[2] : '', m[3] ? 'takes' : '', m[4], m[6] ? `promotes to ${P[m[6]]}` : '', m[7] === '#' ? 'checkmate' : m[7] === '+' ? 'check' : ''];
  return words.filter(Boolean).join(' ');
}

/** Replaces every move in a sentence with its spoken form. */
export const speakable = (text: string) => text.replace(/\b(O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?[+#]?)/g, (s) => sanToSpeech(s));
