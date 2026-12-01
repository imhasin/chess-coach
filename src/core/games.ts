import { Chess } from 'chess.js';
import { START_FEN, toUci } from './chess';
import type { Color } from './types';

export interface Game {
  id: string;
  source: 'chesscom' | 'lichess' | 'pgn' | 'coach';
  playedAt: number;
  color: Color;
  result: 'win' | 'loss' | 'draw';
  timeClass: string;
  myRating?: number;
  opponentRating?: number;
  opponent: string;
  /** opening name, when the source provides one */
  opening?: string;
  moves: string[]; // UCI
}

export interface ParsedPgn { headers: Record<string, string>; moves: string[] }

/** Splits a multi-game PGN file. */
export function splitPgn(text: string): string[] {
  return text.replace(/\r/g, '').split(/\n(?=\[Event )/).map((s) => s.trim()).filter(Boolean);
}

export function parsePgn(pgn: string): ParsedPgn | null {
  const g = new Chess();
  try { g.loadPgn(pgn); } catch { return null; }
  const headers = g.getHeaders() as Record<string, string>;
  const history = g.history({ verbose: true });
  if (!history.length) return null;
  // Only games from the normal starting position.
  if (history[0].before !== START_FEN) return null;
  if (headers.Variant && !/^(standard|chess|from position)$/i.test(headers.Variant)) return null;
  return { headers, moves: history.map(toUci) };
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };

export function speedOf(timeControl = ''): string {
  if (timeControl.includes('/')) return 'daily';
  const m = timeControl.match(/^(\d+)(?:\+(\d+))?$/);
  if (!m) return 'unknown';
  const est = Number(m[1]) + 40 * Number(m[2] ?? 0);
  return est < 180 ? 'bullet' : est < 480 ? 'blitz' : est < 1500 ? 'rapid' : 'classical';
}

/** A readable opening name from the headers Chess.com (ECOUrl) or Lichess (Opening) write. */
export function openingName(h: Record<string, string>): string | undefined {
  if (h.Opening && h.Opening !== '?') return h.Opening.split(':')[0].trim();
  // Drop move numbers and moves ("...3.Bd3-g6", "-2.Nf3") before reading the name.
  const slug = h.ECOUrl?.split('/openings/')[1]?.split(/\.\.\.|\d/)[0];
  if (!slug) return undefined;
  const words: string[] = [];
  for (const w of slug.split('-').filter(Boolean)) {
    if (/^\d/.test(w)) break;
    words.push(w);
    // Stop at the family name so variations are counted together.
    if (/^(Defense|Defence|Game|Opening|Gambit|Attack|System)$/.test(w)) break;
  }
  return words.join(' ') || undefined;
}

/** The same game can arrive from a file and from the site, so compare what was played. */
export const sameGameKey = (g: Game) => `${g.color}|${g.opponent.toLowerCase()}|${g.moves.join('')}`;

/** A finished game from an uploaded PGN. Returns null if unfinished or not yours. */
export function gameFromPgn(pgn: string, names: string[], forcedColor?: Color): Game | null {
  const p = parsePgn(pgn);
  if (!p) return null;
  const h = p.headers;
  if (!['1-0', '0-1', '1/2-1/2'].includes(h.Result)) return null;
  const mine = names.map((n) => n.toLowerCase()).filter(Boolean);
  const color: Color | undefined = forcedColor
    ?? (mine.includes((h.White ?? '').toLowerCase()) ? 'w' : mine.includes((h.Black ?? '').toLowerCase()) ? 'b' : undefined);
  if (!color) return null;
  const white = color === 'w';
  const date = Date.parse(`${(h.UTCDate ?? h.Date ?? '').replace(/\./g, '-')}T${h.UTCTime ?? '00:00:00'}Z`);
  return {
    id: `pgn-${hash(p.moves.join('') + h.White + h.Black + h.Date + (h.UTCTime ?? ''))}`,
    source: 'pgn', playedAt: Number.isNaN(date) ? Date.now() : date, color,
    result: h.Result === '1/2-1/2' ? 'draw' : (h.Result === '1-0') === white ? 'win' : 'loss',
    timeClass: speedOf(h.TimeControl),
    myRating: Number(white ? h.WhiteElo : h.BlackElo) || undefined,
    opponentRating: Number(white ? h.BlackElo : h.WhiteElo) || undefined,
    opponent: (white ? h.Black : h.White) ?? 'unknown', opening: openingName(h), moves: p.moves,
  };
}

export type Fetcher = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean; status: number; json(): Promise<any>; text(): Promise<string>;
}>;

async function get(fetcher: Fetcher, url: string, accept?: string) {
  const r = await fetcher(url, accept ? { headers: { Accept: accept } } : undefined);
  if (r.status === 404) throw new Error('User not found. Check the spelling of the username.');
  if (r.status === 429) throw new Error('The site asked us to slow down. Wait at least a minute, then try again.');
  if (!r.ok) throw new Error(`Download failed (HTTP ${r.status})`);
  return r;
}

export function fromChessCom(raw: any, username: string): Game | null {
  if (raw.rules !== 'chess' || !raw.pgn) return null;
  const white = raw.white?.username?.toLowerCase() === username.toLowerCase();
  const me = white ? raw.white : raw.black, them = white ? raw.black : raw.white;
  if (me?.username?.toLowerCase() !== username.toLowerCase()) return null;
  const g = gameFromPgn(raw.pgn, [], white ? 'w' : 'b');
  if (!g) return null;
  return {
    ...g, id: `chesscom-${raw.uuid ?? raw.url}`, source: 'chesscom', playedAt: (raw.end_time ?? 0) * 1000,
    timeClass: raw.time_class, myRating: me.rating, opponentRating: them.rating, opponent: them.username,
  };
}

export interface ChessComOptions {
  /** keep only these speeds; empty or missing keeps everything */
  timeClasses?: string[];
  /** called if the download stops early after some games were already collected */
  onWarning?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

export const RETRY_WAIT_MS = 60000;

/** Monthly archives, newest first, strictly one request at a time (the site asks for this). */
export async function fetchChessCom(username: string, max: number, fetcher: Fetcher, onProgress?: (n: number, month: string) => void, o: ChessComOptions = {}): Promise<Game[]> {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}`;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const json = async (url: string) => {
    for (let attempt = 1; ; attempt++) {
      try { return await (await get(fetcher, url)).json(); }
      catch (e) {
        if (attempt >= 3 || !/slow down/.test((e as Error).message)) throw e;
        await sleep(RETRY_WAIT_MS);
      }
    }
  };
  const { archives } = await json(`${base}/games/archives`);
  const out: Game[] = [];
  for (const url of [...(archives ?? [])].reverse()) {
    let games: any[];
    try { ({ games } = await json(url)); }
    catch (e) {
      if (!out.length) throw e;
      o.onWarning?.(`The download stopped early (${(e as Error).message}). Kept ${out.length} games.`);
      return out;
    }
    const month = url.split('/').slice(-2).join('-');
    let parsed = 0;
    for (const raw of [...(games ?? [])].reverse()) {
      if (o.timeClasses?.length && !o.timeClasses.includes(raw.time_class)) continue;
      const g = fromChessCom(raw, username);
      if (g) out.push(g);
      if (out.length >= max) return out;
      // Let the page repaint during large months.
      if (++parsed % 25 === 0) { onProgress?.(out.length, month); await sleep(0); }
    }
    onProgress?.(out.length, month);
  }
  return out;
}

export function fromLichess(raw: any, username: string): Game | null {
  if (raw.variant !== 'standard' || !raw.pgn || ['created', 'started', 'aborted', 'noStart'].includes(raw.status)) return null;
  const name = (side: any) => side?.user?.name ?? 'anonymous';
  const white = name(raw.players.white).toLowerCase() === username.toLowerCase();
  const me = white ? raw.players.white : raw.players.black, them = white ? raw.players.black : raw.players.white;
  const g = gameFromPgn(raw.pgn, [], white ? 'w' : 'b');
  if (!g) return null;
  return {
    ...g, id: `lichess-${raw.id}`, source: 'lichess', playedAt: raw.lastMoveAt ?? raw.createdAt,
    timeClass: raw.speed, myRating: me.rating, opponentRating: them.rating, opponent: name(them),
  };
}

export async function fetchLichess(username: string, max: number, fetcher: Fetcher): Promise<Game[]> {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${max}&pgnInJson=true&opening=true&ongoing=false&finished=true`;
  const text = await (await get(fetcher, url, 'application/x-ndjson')).text();
  return text.split('\n').filter(Boolean).map((l) => fromLichess(JSON.parse(l), username)).filter((g): g is Game => !!g);
}

/** Plain links that export your games, for places where the app cannot fetch them itself. */
export function exportLinks(site: 'chesscom' | 'lichess', username: string, max: number, now: Date, months = 3): { label: string; url: string }[] {
  const user = encodeURIComponent(site === 'chesscom' ? username.toLowerCase() : username);
  if (site === 'lichess') return [{ label: `Download last ${max} games`, url: `https://lichess.org/api/games/user/${user}?max=${max}&opening=true&finished=true&ongoing=false` }];
  return Array.from({ length: months }, (_, back) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const y = d.getUTCFullYear(), m = String(d.getUTCMonth() + 1).padStart(2, '0');
    return { label: `Download ${y}-${m}`, url: `https://api.chess.com/pub/player/${user}/games/${y}/${m}/pgn` };
  });
}
