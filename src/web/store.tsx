import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { get, set, clear } from 'idb-keyval';
import type { Game } from '../core/games';
import type { LevelChoice } from '../core/pipeline';
import type { GameReport } from '../core/analysis';
import type { Card } from '../core/openings';
import type { Schedule } from '../core/drills';
import type { FactPacket } from '../core/explain';
import type { SiteRating } from '../core/games';
import type { DrillMode, OpeningLine } from '../core/train';
import type { EngineChoice, HumanChoice } from './engines';

export type Site = 'chesscom' | 'lichess';
export interface Settings {
  level: number; chesscom: string; lichess: string; useClaude: boolean; autoLevel?: boolean;
  site?: Site; engine?: EngineChoice; human?: HumanChoice; drillMode?: DrillMode;
}

export interface Data {
  settings: Settings;
  /** how the level was last chosen from imported games */
  profile?: LevelChoice & { phases?: Partial<Record<'opening' | 'middlegame' | 'endgame', { level: number; positions: number }>>; site?: { site: Site; user: string; ratings: SiteRating[] } };
  /** built opening drill lines, by opening, colour, drill mode and level */
  openingLines?: Record<string, OpeningLine[]>;
  games: Game[];
  reports: GameReport[];
  repertoire: Card[];
  schedule: Schedule;
  disagreements: { at: number; fen: string; packet: FactPacket; comment: string; note: string }[];
}
const EMPTY: Data = { settings: { level: 1200, chesscom: '', lichess: '', useClaude: true, site: 'chesscom', engine: 'auto', human: 'auto', drillMode: 'human' }, games: [], reports: [], repertoire: [], schedule: {}, disagreements: [] };
const KEY = 'chess-coach-v1';

interface Store { data: Data; update(fn: (d: Data) => Partial<Data>): void; replace(d: Partial<Data>): void; wipe(): Promise<void>; saveError: string }
const Ctx = createContext<Store>(null!);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [saveError, setSaveError] = useState('');
  const loaded = useRef(false);
  useEffect(() => { get(KEY).then((d) => { loaded.current = true; setData({ ...EMPTY, ...d, settings: { ...EMPTY.settings, ...(d?.settings ?? {}) } }); }).catch(() => { setSaveError('Browser storage is unavailable, so nothing will be saved.'); setData(EMPTY); }); }, []);
  useEffect(() => { if (data && loaded.current) set(KEY, data).catch(() => setSaveError('Could not save your latest changes.')); }, [data]);
  const update = useCallback((fn: (d: Data) => Partial<Data>) => setData((d) => ({ ...d!, ...fn(d!) })), []);
  if (!data) return <p className="pad">Loading…</p>;
  return <Ctx.Provider value={{ data, update, replace: (d) => setData({ ...EMPTY, ...d }), wipe: async () => { await clear(); setData(EMPTY); }, saveError }}>{children}</Ctx.Provider>;
}
