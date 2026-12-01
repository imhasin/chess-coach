import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { get, set, clear } from 'idb-keyval';
import type { Game } from '../core/games';
import type { LevelChoice } from '../core/pipeline';
import type { GameReport } from '../core/analysis';
import type { Card } from '../core/openings';
import type { Schedule } from '../core/drills';
import type { FactPacket } from '../core/explain';

export interface Data {
  settings: { level: number; chesscom: string; lichess: string; useClaude: boolean; autoLevel?: boolean };
  /** how the level was last chosen from imported games */
  profile?: LevelChoice;
  games: Game[];
  reports: GameReport[];
  repertoire: Card[];
  schedule: Schedule;
  disagreements: { at: number; fen: string; packet: FactPacket; comment: string; note: string }[];
}
const EMPTY: Data = { settings: { level: 1200, chesscom: '', lichess: '', useClaude: true }, games: [], reports: [], repertoire: [], schedule: {}, disagreements: [] };
const KEY = 'chess-coach-v1';

interface Store { data: Data; update(fn: (d: Data) => Partial<Data>): void; replace(d: Partial<Data>): void; wipe(): Promise<void>; saveError: string }
const Ctx = createContext<Store>(null!);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [saveError, setSaveError] = useState('');
  const loaded = useRef(false);
  useEffect(() => { get(KEY).then((d) => { loaded.current = true; setData({ ...EMPTY, ...d }); }).catch(() => { setSaveError('Browser storage is unavailable, so nothing will be saved.'); setData(EMPTY); }); }, []);
  useEffect(() => { if (data && loaded.current) set(KEY, data).catch(() => setSaveError('Could not save your latest changes.')); }, [data]);
  const update = useCallback((fn: (d: Data) => Partial<Data>) => setData((d) => ({ ...d!, ...fn(d!) })), []);
  if (!data) return <p className="pad">Loading…</p>;
  return <Ctx.Provider value={{ data, update, replace: (d) => setData({ ...EMPTY, ...d }), wipe: async () => { await clear(); setData(EMPTY); }, saveError }}>{children}</Ctx.Provider>;
}
