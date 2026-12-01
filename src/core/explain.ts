import { Chess } from 'chess.js';
import { applyUci } from './chess';
import type { MoveAssessment } from './types';

export const VERDICT_TITLE: Record<MoveAssessment['verdict'], string> = {
  habit: 'Fix this habit', next_step: 'Your next step', hard: 'A hard one',
  practical: 'Good practical choice', great_find: 'Great find', fine: 'Fine',
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Comment built only from checked facts. Used for quiet moves and as the fallback. */
export function templateComment(a: MoveAssessment, history?: string): string {
  const why = a.findings.filter((f) => f.concept !== 'positional').slice(0, 2).map((f) => cap(f.text) + '.').join(' ');
  const better = a.betterSan.length ? `${a.betterSan[0]} was a better choice.` : '';
  const past = history && (a.verdict === 'habit' || a.verdict === 'next_step') ? ` ${history}` : '';
  if (a.moveSan.endsWith('#')) return `${a.moveSan} is checkmate. Well finished.`;
  switch (a.verdict) {
    case 'habit':
      return `${a.moveSan} is worth stopping on: most players at your level avoid this. ${why || 'I cannot pin the cause on one tactic.'} ${better}${past}`.trim();
    case 'next_step':
      return `This is the kind of moment that separates you from the next level. ${why} ${better}${past}`.trim();
    case 'hard':
      return `${a.moveSan} costs something, but the better move was hard to find. ${why} ${better}`.trim();
    case 'practical':
      return `${a.moveSan} is sound and natural. There may be something slightly sharper, but this is a sensible practical choice.`;
    case 'great_find':
      return `Well spotted. Players around your level often miss ${a.moveSan}.`;
    default:
      if (a.severity === 'slip') return `${a.moveSan} is playable, though a little inaccurate. ${why} ${better}`.trim();
      return why ? `${a.moveSan} is playable. One habit note: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : `${a.moveSan} is fine.`;
  }
}

/** Does this move deserve a full comment, or is a one-line note enough? */
export const deservesComment = (a: MoveAssessment) =>
  a.loss >= 10 || a.verdict === 'great_find' || (a.loss >= 5 && a.findings.length > 0);

export interface FactPacket {
  your_move: string;
  verdict: string;
  phase: string;
  level: number;
  facts: string[];
  reply_line: string[];
  better: string[];
  share_at_your_level_playing_a_sound_move: number;
  your_history?: string;
  max_words: number;
}

export function factPacket(a: MoveAssessment, history?: string): FactPacket {
  return {
    your_move: a.moveSan,
    verdict: VERDICT_TITLE[a.verdict],
    phase: a.phase,
    level: Math.round(a.level),
    facts: a.findings.map((f) => f.text),
    reply_line: a.refutationSan,
    better: a.betterSan,
    share_at_your_level_playing_a_sound_move: Math.round(a.pLevel * 100) / 100,
    your_history: history,
    max_words: a.level < 1200 ? 55 : 75,
  };
}

const SAN = /\b(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)(?![a-z0-9])/g;
/** Tactical words the model may only use when a checked fact already uses them. */
const CLAIMS: [string, RegExp][] = [
  ['fork', /\bfork/i], ['pin', /\bpin(s|ned|ning)?\b/i], ['skewer', /\bskewer/i], ['mate', /\b(check)?mat(e|es|ed|ing)\b/i],
  ['discover', /\bdiscover/i], ['trap', /\btrap/i], ['back rank', /back[- ]rank/i], ['sacrifice', /\bsacrific/i],
  ['hanging', /\bhang(s|ing)?\b|\ben prise\b|undefended|unprotected/i],
];
const strip = (s: string) => s.replace(/[+#!?]/g, '');

export interface Validation { ok: boolean; problems: string[] }

/**
 * Rejects replies that mention a move, square or tactic that is not in the
 * packet. It cannot catch every wrong sentence, only invented specifics.
 */
type Checkable = Pick<FactPacket, 'your_move' | 'reply_line' | 'better' | 'facts' | 'your_history'>;

/** Everything a comment may mention, gathered from one or more checked positions. */
function allowed(items: { packet: Checkable; fenBefore: string }[]) {
  const allowedMoves = new Set<string>();
  const allowedSquares = new Set<string>();
  const addLine = (fen: string, sans: string[]) => {
    const g = new Chess(fen);
    for (const san of sans) {
      let m;
      try { m = g.move(san); } catch { return; }
      allowedMoves.add(strip(m.san)); allowedSquares.add(m.from); allowedSquares.add(m.to);
    }
  };
  let factText = '';
  for (const { packet, fenBefore } of items) {
    addLine(fenBefore, [packet.your_move, ...packet.reply_line]);
    for (const b of packet.better) addLine(fenBefore, [b]);
    factText += ` ${[...packet.facts, packet.your_history ?? ''].join(' ')}`;
  }
  for (const tok of factText.match(SAN) ?? []) allowedMoves.add(strip(tok));
  for (const sq of factText.match(/[a-h][1-8]/g) ?? []) allowedSquares.add(sq);
  return { allowedMoves, allowedSquares, factText };
}

function check(text: string, items: { packet: Checkable; fenBefore: string }[], maxWords: number): Validation {
  const { allowedMoves, allowedSquares, factText } = allowed(items);
  const problems: string[] = [];
  for (const raw of text.match(SAN) ?? []) {
    const tok = strip(raw);
    const isSquare = /^[a-h][1-8]$/.test(tok);
    if (isSquare ? !(allowedSquares.has(tok) || allowedMoves.has(tok)) : !allowedMoves.has(tok)) {
      problems.push(`unverified move or square: ${raw}`);
    }
  }
  for (const [name, re] of CLAIMS) if (re.test(text) && !re.test(factText)) problems.push(`unverified tactical claim: ${name}`);
  if (text.split(/\s+/).length > maxWords * 1.6) problems.push('too long');
  return { ok: !problems.length, problems };
}

export const validateComment = (text: string, packet: FactPacket, fenBefore: string): Validation =>
  check(text, [{ packet, fenBefore }], packet.max_words);

/** A game summary may only mention what the checked key moments contain. */
export const validateReview = (text: string, moments: { fenBefore: string; your_move: string; better: string[]; facts: string[] }[], maxWords: number): Validation =>
  check(text, moments.map((m) => ({ fenBefore: m.fenBefore, packet: { ...m, reply_line: [] } })), maxWords);

export const lastMoveSquares = (fen: string, uci: string) => {
  const m = applyUci(new Chess(fen), uci);
  return m ? [m.from, m.to] : [];
};
