import { parseTablebase, type TbResult } from '../core/endgames';

/** Lichess tablebase (Syzygy, up to 7 pieces). Answers are checked before use and cached. */
const URL_BASE = 'https://tablebase.lichess.ovh/standard?fen=';
const cache = new Map<string, TbResult>();
let pausedUntil = 0;

export async function tablebase(fen: string, signal?: AbortSignal): Promise<TbResult> {
  const key = fen.split(' ').slice(0, 5).join(' ');
  const hit = cache.get(key);
  if (hit) return hit;
  if (Date.now() < pausedUntil) throw new Error('The tablebase asked us to slow down. Try again in a minute.');
  const res = await fetch(URL_BASE + encodeURIComponent(fen), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (res.status === 429) { pausedUntil = Date.now() + 60_000; throw new Error('The tablebase asked us to slow down. Try again in a minute.'); }
  if (!res.ok) throw new Error(`The tablebase answered ${res.status}.`);
  const text = await res.text();
  if (text.length > 200_000) throw new Error('The tablebase answer was unexpectedly large.');
  const tb = parseTablebase(JSON.parse(text), fen);
  if (!tb) throw new Error('The tablebase answer did not match the position.');
  if (cache.size > 2000) cache.clear();
  cache.set(key, tb);
  return tb;
}
