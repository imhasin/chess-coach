import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { get, set, clear } from 'idb-keyval';
import { Waiting } from './Waiting';
import type { Game } from '../core/games';
import type { LevelChoice } from '../core/pipeline';
import type { GameReport } from '../core/analysis';
import type { Card } from '../core/openings';
import type { Schedule } from '../core/drills';
import type { FactPacket } from '../core/explain';
import type { SiteRating } from '../core/games';
import type { DrillMode, DrillLine } from '../core/train';
import type { EngineChoice, HumanChoice } from './engines';
import type { Suggestion } from '../core/suggest';

export type Site = 'chesscom' | 'lichess';
export interface Settings {
  level: number; chesscom: string; lichess: string; useClaude: boolean; autoLevel?: boolean;
  site?: Site; engine?: EngineChoice; human?: HumanChoice; drillMode?: DrillMode;
  /** get engines ready as soon as the site opens */
  preload?: boolean;
  /** speak the coach's comments aloud */
  voice?: boolean;
  /** the browser voice to use ('' = most natural available) and its speed */
  voiceName?: string; voiceRate?: number;
  /** 'natural' = the downloaded speech model, 'browser' = the browser's voices (unset = natural on computers) */
  voiceEngine?: 'natural' | 'browser'; naturalVoice?: string;
  /** show Stockfish's evaluation bar beside boards (never in puzzles) */
  evalBar?: boolean;
  /** move and feedback sounds */
  sounds?: boolean;
}

export interface Data {
  settings: Settings;
  /** how the level was last chosen from imported games */
  profile?: LevelChoice & { phases?: Partial<Record<'opening' | 'middlegame' | 'endgame', { level: number; positions: number }>>; site?: { site: Site; user: string; ratings: SiteRating[] } };
  /** built opening drills (best-move and human-opponent lines), by drill id and level */
  openingDrills?: Record<string, DrillLine>;
  /** ranked openings to learn, for one level and amount of games */
  suggestions?: { key: string; at: number; list: Suggestion[] };
  /** opening courses: the steps done, by colour, opening and level */
  courses?: Record<string, string[]>;
  /** puzzle library results; seen keeps the last 500 puzzle ids so they are not repeated */
  library?: { solved: number; failed: number; seen: string[] };
  games: Game[];
  reports: GameReport[];
  repertoire: Card[];
  schedule: Schedule;
  disagreements: { at: number; fen: string; packet: FactPacket; comment: string; note: string }[];
}
const EMPTY: Data = { settings: { level: 1200, chesscom: '', lichess: '', useClaude: true, site: 'chesscom', engine: 'auto', human: 'auto', drillMode: 'human' }, games: [], reports: [], repertoire: [], schedule: {}, disagreements: [] };
const KEY = 'chess-coach-v1';
/** Drops data from features that no longer exist. */
const withoutLegacy = (d: (Partial<Data> & { openingLines?: unknown }) | undefined) => { if (!d) return d; const { openingLines: _old, ...rest } = d; return rest; };

interface Store { data: Data; update(fn: (d: Data) => Partial<Data>): void; replace(d: Partial<Data>): void; wipe(): Promise<void>; saveError: string }
const Ctx = createContext<Store>(null!);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [saveError, setSaveError] = useState('');
  const loaded = useRef(false);
  useEffect(() => { get(KEY).then((d) => { loaded.current = true; setData({ ...EMPTY, ...withoutLegacy(d), settings: { ...EMPTY.settings, ...(d?.settings ?? {}) } }); }).catch(() => { setSaveError('Browser storage is unavailable, so nothing will be saved.'); setData(EMPTY); }); }, []);
  // Saving copies everything, which grows with each analysed game, so saves are
  // spaced out (at most one every 3 seconds) and flushed when the tab is hidden or closed.
  const latest = useRef<Data | null>(null);
  const lastSave = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = useCallback(() => {
    clearTimeout(timer.current); timer.current = undefined;
    if (!latest.current || !loaded.current) return;
    lastSave.current = Date.now();
    set(KEY, latest.current).catch(() => setSaveError('Could not save your latest changes.'));
  }, []);
  useEffect(() => {
    if (!data || !loaded.current) return;
    latest.current = data;
    const wait = 3000 - (Date.now() - lastSave.current);
    if (wait <= 0) save();
    else if (!timer.current) timer.current = setTimeout(save, wait);
  }, [data, save]);
  useEffect(() => {
    const flush = () => { if (timer.current) save(); };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => { document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', flush); };
  }, [save]);
  const update = useCallback((fn: (d: Data) => Partial<Data>) => setData((d) => ({ ...d!, ...fn(d!) })), []);
  if (!data) return <div className="pad"><Waiting label="Loading your data…" estimateMs={800} /></div>;
  return <Ctx.Provider value={{ data, update, replace: (d) => setData({ ...EMPTY, ...d }), wipe: async () => { clearTimeout(timer.current); timer.current = undefined; latest.current = null; await clear(); setData(EMPTY); }, saveError }}>{children}</Ctx.Provider>;
}

/** Whether to show the evaluation bar beside boards (on unless turned off in Settings). */
export const useShowEval = () => useStore().data.settings.evalBar !== false;
