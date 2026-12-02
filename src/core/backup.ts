/** Limits on what the app accepts from files and pasted text. */
export const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
export const MAX_PGN_BYTES = 100 * 1024 * 1024;

const KNOWN = ['settings', 'profile', 'games', 'reports', 'repertoire', 'schedule', 'disagreements', 'openingDrills', 'suggestions', 'endgames', 'library', 'courses'] as const;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Checks a restored backup before it replaces your data: known fields only,
 * the right shapes, and games that look like games. Returns null if it is not a backup.
 */
export function validateBackup(raw: unknown): Record<string, unknown> | null {
  if (!isObj(raw) || !isObj(raw.settings) || !Array.isArray(raw.games)) return null;
  const okGame = (g: unknown) => isObj(g) && typeof g.id === 'string' && Array.isArray(g.moves) && g.moves.every((m) => typeof m === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m));
  if (!raw.games.every(okGame)) return null;
  if (raw.reports !== undefined && !Array.isArray(raw.reports)) return null;
  const out: Record<string, unknown> = {};
  for (const k of KNOWN) if (raw[k] !== undefined) out[k] = raw[k];
  // Settings keep only plain values.
  out.settings = Object.fromEntries(Object.entries(raw.settings).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)));
  return out;
}
