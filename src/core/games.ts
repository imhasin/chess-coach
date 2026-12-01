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
  /** seconds left on the mover's clock after each ply, when the source records it */
  clocks?: (number | null)[];
  /** starting time and increment in seconds, when known */
  base?: number;
  increment?: number;
  url?: string;
}

export interface ParsedPgn { headers: Record<string, string>; moves: string[]; clocks: (number | null)[] }

/** Splits a multi-game PGN file. */
export function splitPgn(text: string): string[] {
  return text.replace(/\r/g, '').split(/\n(?=\[Event )/).map((s) => s.trim()).filter(Boolean);
}

const RESULT = /^(1-0|0-1|1\/2-1\/2|\*)$/;
const clockOf = (comment: string): number | null => {
  const m = comment.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/**
 * Reads headers, moves and clock times. Several times faster than chess.js's
 * full PGN grammar, which matters when importing hundreds of games.
 * Variations are skipped; only games from the normal start are returned.
 */
export function parsePgn(pgn: string): ParsedPgn | null {
  const headers: Record<string, string> = {};
  for (const m of pgn.matchAll(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm)) headers[m[1]] = m[2].replace(/\\(.)/g, '$1');
  if (headers.Variant && !/^(standard|chess)$/i.test(headers.Variant)) return null;
  if (headers.FEN && headers.FEN !== START_FEN) return null;
  const text = pgn.replace(/^\[.*\]\s*$/gm, '');
  const g = new Chess();
  const moves: string[] = [], clocks: (number | null)[] = [];
  let i = 0, depth = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '{') {
      const end = text.indexOf('}', i);
      if (end < 0) break;
      if (!depth && moves.length) { const t = clockOf(text.slice(i, end)); if (t !== null) clocks[moves.length - 1] = t; }
      i = end + 1; continue;
    }
    if (c === '(') { depth++; i++; continue; }
    if (c === ')') { depth = Math.max(0, depth - 1); i++; continue; }
    if (c === ';') { const end = text.indexOf('\n', i); i = end < 0 ? text.length : end; continue; }
    if (/\s/.test(c)) { i++; continue; }
    let j = i;
    while (j < text.length && !/[\s{}();]/.test(text[j])) j++;
    const raw = text.slice(i, j);
    i = j;
    if (depth) continue;
    const tok = raw.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (!tok || tok.startsWith('$') || RESULT.test(tok) || /^\d+\.*$/.test(tok)) continue;
    let m;
    try { m = g.move(tok, { strict: false }); } catch { return null; }
    moves.push(toUci(m));
    clocks.push(clocks[moves.length - 1] ?? null);
  }
  if (!moves.length) return null;
  return { headers, moves, clocks: clocks.slice(0, moves.length).map((c) => c ?? null) };
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };

export function speedOf(timeControl = ''): string {
  if (timeControl.includes('/')) return 'daily';
  const m = timeControl.match(/^(\d+)(?:\+(\d+))?$/);
  if (!m) return 'unknown';
  const est = Number(m[1]) + 40 * Number(m[2] ?? 0);
  return est < 180 ? 'bullet' : est < 480 ? 'blitz' : est < 1500 ? 'rapid' : 'classical';
}

/** Only links to the game pages of the two supported sites are kept; anything else (javascript:, other hosts) is dropped. */
export function safeGameUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ['www.chess.com', 'chess.com', 'lichess.org'].includes(u.hostname) ? u.href : undefined;
  } catch { return undefined; }
}

export function timeControl(tc = ''): { base?: number; increment?: number } {
  const m = tc.match(/^(\d+)(?:\+(\d+))?$/);
  return m ? { base: Number(m[1]), increment: Number(m[2] ?? 0) } : {};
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
    ...timeControl(h.TimeControl), clocks: p.clocks.some((c) => c !== null) ? p.clocks : undefined,
    url: safeGameUrl(h.Link ?? h.Site),
  };
}

export interface FetchResponse {
  ok: boolean; status: number; json(): Promise<any>; text(): Promise<string>;
  body?: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null;
}
export type Fetcher = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<FetchResponse>;

async function get(fetcher: Fetcher, url: string, accept?: string, signal?: AbortSignal) {
  const r = await fetcher(url, { ...(accept ? { headers: { Accept: accept } } : {}), ...(signal ? { signal } : {}) });
  if (r.status === 404) throw new Error('User not found. Check the spelling of the username.');
  if (r.status === 429) throw new Error('The site asked us to slow down. Wait at least a minute, then try again.');
  if (!r.ok) throw new Error(`Download failed (HTTP ${r.status})`);
  return r;
}

export interface ImportOptions {
  /** keep only these speeds (bullet, blitz, rapid, classical, daily); empty keeps everything */
  timeClasses?: string[];
  /** keep only games where your own rating at the time was in this range */
  minRating?: number;
  maxRating?: number;
  /** called if the download stops early after some games were already collected */
  onWarning?: (message: string) => void;
  /** games looked at so far, and games kept */
  onProgress?: (kept: number, scanned: number, where: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

const ratingOk = (g: Game, o: ImportOptions) =>
  (o.minRating === undefined || (g.myRating ?? -1) >= o.minRating) && (o.maxRating === undefined || (g.myRating ?? Infinity) <= o.maxRating);
const speedOk = (timeClass: string, o: ImportOptions) => !o.timeClasses?.length || o.timeClasses.includes(timeClass);

export function fromChessCom(raw: any, username: string): Game | null {
  if (raw.rules !== 'chess' || !raw.pgn) return null;
  const white = raw.white?.username?.toLowerCase() === username.toLowerCase();
  const me = white ? raw.white : raw.black, them = white ? raw.black : raw.white;
  if (me?.username?.toLowerCase() !== username.toLowerCase()) return null;
  const g = gameFromPgn(raw.pgn, [], white ? 'w' : 'b');
  if (!g) return null;
  return {
    ...g, id: `chesscom-${raw.uuid ?? raw.url}`, source: 'chesscom', playedAt: (raw.end_time ?? 0) * 1000,
    timeClass: raw.time_class, myRating: me.rating, opponentRating: them.rating, opponent: them.username, url: safeGameUrl(raw.url) ?? g.url,
  };
}

export const RETRY_WAIT_MS = 60000;

/** Lets the page repaint without a timer (timers crawl in background tabs). */
const yieldToPage = () => (typeof MessageChannel !== 'undefined'
  ? new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); })
  : Promise.resolve());

/** Monthly archives, newest first, strictly one request at a time (the site asks for this). */
export async function fetchChessCom(username: string, max: number, fetcher: Fetcher, o: ImportOptions = {}): Promise<Game[]> {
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
  let scanned = 0;
  // Only follow archive links that point at this player's monthly archives on the API.
  const archivePattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/games/\\d{4}/\\d{2}$`);
  for (const url of [...(Array.isArray(archives) ? archives : [])].filter((u: unknown) => typeof u === 'string' && archivePattern.test(u)).reverse()) {
    let games: any[];
    try { ({ games } = await json(url)); }
    catch (e) {
      if (!out.length) throw e;
      o.onWarning?.(`The download stopped early (${(e as Error).message}). Kept ${out.length} games.`);
      return out;
    }
    const month = url.split('/').slice(-2).join('-');
    for (const raw of [...(games ?? [])].reverse()) {
      scanned++;
      if (!speedOk(raw.time_class, o)) continue;
      // Check the rating before parsing the moves, which is the slow part.
      const mine = raw.white?.username?.toLowerCase() === username.toLowerCase() ? raw.white : raw.black;
      if (!ratingOk({ myRating: mine?.rating } as Game, o)) continue;
      const g = fromChessCom(raw, username);
      if (g) out.push(g);
      if (out.length >= max) return out;
      // Let the page repaint during large months.
      if (scanned % 25 === 0) { o.onProgress?.(out.length, scanned, month); await (o.sleep ? o.sleep(0) : yieldToPage()); }
    }
    o.onProgress?.(out.length, scanned, month);
  }
  return out;
}

const LICHESS_SPEED: Record<string, string> = { correspondence: 'daily' };
const LICHESS_PERF: Record<string, string> = { daily: 'correspondence' };

export function fromLichess(raw: any, username: string): Game | null {
  if (raw.variant !== 'standard' || !raw.pgn || ['created', 'started', 'aborted', 'noStart'].includes(raw.status)) return null;
  const name = (side: any) => side?.user?.name ?? 'anonymous';
  const white = name(raw.players.white).toLowerCase() === username.toLowerCase();
  const me = white ? raw.players.white : raw.players.black, them = white ? raw.players.black : raw.players.white;
  const g = gameFromPgn(raw.pgn, [], white ? 'w' : 'b');
  if (!g) return null;
  return {
    ...g, id: `lichess-${raw.id}`, source: 'lichess', playedAt: raw.lastMoveAt ?? raw.createdAt,
    timeClass: LICHESS_SPEED[raw.speed] ?? raw.speed, myRating: me.rating, opponentRating: them.rating, opponent: name(them),
    url: safeGameUrl(`https://lichess.org/${encodeURIComponent(String(raw.id))}`),
    ...(raw.clock ? { base: raw.clock.initial, increment: raw.clock.increment } : {}),
  };
}

/** Reads an NDJSON response line by line, so progress shows while Lichess streams. */
async function* lines(r: FetchResponse): AsyncGenerator<string> {
  const reader = r.body?.getReader?.();
  if (!reader) { yield* (await r.text()).split('\n').filter(Boolean); return; }
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n');
      buf = parts.pop()!;
      for (const p of parts) if (p.trim()) yield p;
    }
    if (buf.trim()) yield buf;
  } finally { reader.cancel().catch(() => {}); }
}

/**
 * Newest games first. Lichess cannot filter by rating, so with a rating range
 * the whole history is streamed and filtered here until enough games match.
 */
export async function fetchLichess(username: string, max: number, fetcher: Fetcher, o: ImportOptions = {}): Promise<Game[]> {
  const ranged = o.minRating !== undefined || o.maxRating !== undefined;
  const perf = (o.timeClasses ?? []).map((t) => LICHESS_PERF[t] ?? t).join(',');
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?${ranged ? '' : `max=${max}&`}pgnInJson=true&opening=true&clocks=true&ongoing=false&finished=true${perf ? `&perfType=${perf}` : ''}`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const r = await get(fetcher, url, 'application/x-ndjson', controller?.signal);
  const out: Game[] = [];
  let scanned = 0;
  try {
    for await (const line of lines(r)) {
      scanned++;
      let raw: any;
      try { raw = JSON.parse(line); } catch { continue; }
      const g = fromLichess(raw, username);
      if (g && speedOk(g.timeClass, o) && ratingOk(g, o)) out.push(g);
      if (scanned % 25 === 0) o.onProgress?.(out.length, scanned, 'Lichess');
      if (out.length >= max) break;
    }
  } catch (e) {
    if (!out.length) throw e;
    o.onWarning?.(`The download stopped early (${(e as Error).message}). Kept ${out.length} games.`);
  } finally { controller?.abort(); }
  o.onProgress?.(out.length, scanned, 'Lichess');
  return out;
}

export interface SiteRating { speed: string; rating: number; best?: number; games?: number; percentile?: number; win?: number; loss?: number; draw?: number }

/** Current and best ratings, and Lichess's percentile where it gives one. */
export async function fetchSiteRatings(site: 'chesscom' | 'lichess', username: string, fetcher: Fetcher): Promise<SiteRating[]> {
  if (site === 'chesscom') {
    const s = await (await get(fetcher, `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/stats`)).json();
    return Object.entries(s).filter(([k, v]: [string, any]) => k.startsWith('chess_') && v?.last?.rating).map(([k, v]: [string, any]) => ({
      speed: k.replace('chess_', ''), rating: v.last.rating, best: v.best?.rating,
      win: v.record?.win, loss: v.record?.loss, draw: v.record?.draw,
      games: v.record ? v.record.win + v.record.loss + v.record.draw : undefined,
    }));
  }
  const u = await (await get(fetcher, `https://lichess.org/api/user/${encodeURIComponent(username)}`)).json();
  const out: SiteRating[] = [];
  for (const speed of ['bullet', 'blitz', 'rapid', 'classical', 'correspondence']) {
    const p = u.perfs?.[speed];
    if (!p?.games) continue;
    out.push({ speed: LICHESS_SPEED[speed] ?? speed, rating: p.rating, games: p.games });
  }
  // One extra request for the most played speed gives its percentile and best rating.
  const main = [...out].sort((a, b) => (b.games ?? 0) - (a.games ?? 0))[0];
  if (main) {
    try {
      const perf = await (await get(fetcher, `https://lichess.org/api/user/${encodeURIComponent(username)}/perf/${LICHESS_PERF[main.speed] ?? main.speed}`)).json();
      main.percentile = typeof perf.percentile === 'number' ? perf.percentile : undefined;
      main.best = perf.stat?.highest?.int;
      const c = perf.stat?.count;
      if (c) Object.assign(main, { win: c.win, loss: c.loss, draw: c.draw });
    } catch { /* ratings alone are still useful */ }
  }
  return out;
}

/** Plain links that export your games, for places where the app cannot fetch them itself. */
export function exportLinks(site: 'chesscom' | 'lichess', username: string, max: number, now: Date, months = 3): { label: string; url: string }[] {
  const user = encodeURIComponent(site === 'chesscom' ? username.toLowerCase() : username);
  if (site === 'lichess') return [{ label: `Download last ${max} games`, url: `https://lichess.org/api/games/user/${user}?max=${max}&opening=true&clocks=true&finished=true&ongoing=false` }];
  return Array.from({ length: months }, (_, back) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const y = d.getUTCFullYear(), m = String(d.getUTCMonth() + 1).padStart(2, '0');
    return { label: `Download ${y}-${m}`, url: `https://api.chess.com/pub/player/${user}/games/${y}/${m}/pgn` };
  });
}
