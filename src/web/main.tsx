import { createContext, useContext, useEffect, useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider, useStore } from './store';
import { Play } from './screens/Play';
import { Games } from './screens/Games';
import { Drills } from './screens/Drills';
import { Analysis } from './screens/Analysis';
import { Today, Settings } from './screens/Other';
import { configureEngines, onEngineStatus, strongInfo, warmUp } from './engines';
import { configureVoice } from './voice';
import { setSounds } from './sound';
import { Waiting } from './Waiting';
import './style.css';

const TABS = ['Home', 'Games', 'Analysis', 'Drills', 'Play', 'Settings'] as const;
export type Tab = (typeof TABS)[number];

interface Nav { go(tab: Tab, sub?: string): void; sub?: string }
const NavCtx = createContext<Nav>({ go: () => {} });
export const useNav = () => useContext(NavCtx);

function EngineStatus() {
  const [, setTick] = useState(0);
  useEffect(() => onEngineStatus(() => setTick((t) => t + 1)), []);
  return strongInfo.progress ? <div className="engine-status" aria-live="polite"><Waiting label={strongInfo.progress} value={strongInfo.fraction} max={strongInfo.fraction === undefined ? undefined : 1} /></div> : null;
}

function App() {
  const [tab, setTab] = useState<Tab>('Home');
  const [sub, setSub] = useState<string>();
  const [visited, setVisited] = useState(new Set<Tab>(['Home']));
  const { data, saveError } = useStore();
  useEffect(() => { configureEngines({ engine: data.settings.engine, human: data.settings.human }); }, [data.settings.engine, data.settings.human]);
  useEffect(() => { setSounds(data.settings.sounds !== false); }, [data.settings.sounds]);
  const v = data.settings;
  useEffect(() => { configureVoice({ name: v.voiceName, rate: v.voiceRate, engine: v.voiceEngine, naturalVoice: v.naturalVoice, enabled: !!v.voice }); }, [v.voiceName, v.voiceRate, v.voiceEngine, v.naturalVoice, v.voice]);
  // Start loading engines in the background as soon as the page is up.
  useEffect(() => { warmUp({ strongest: data.settings.preload !== false }); }, []);
  const go = (t: Tab, s?: string) => { setTab(t); setSub(s); setVisited((v) => new Set(v).add(t)); window.scrollTo({ top: 0 }); };
  // Play and Games stay mounted so a game or a long import survives tab changes.
  const keep = (name: Tab, el: JSX.Element) => visited.has(name) && <div hidden={tab !== name}>{el}</div>;
  return (
    <NavCtx.Provider value={{ go, sub }}>
      <header className="top">
        <button className="brand" onClick={() => go('Home')} aria-label="Chess Coach home"><span className="brand-mark" aria-hidden>♞</span>Chess Coach</button>
        <nav aria-label="Main">{TABS.map((t) => <button key={t} className={t === tab ? 'on' : ''} aria-current={t === tab ? 'page' : undefined} onClick={() => go(t)}>{t}</button>)}</nav>
      </header>
      <EngineStatus />
      <main>
        {saveError && <p className="error">{saveError}</p>}
        {keep('Play', <Play />)}
        {keep('Games', <Games />)}
        {tab === 'Home' && <Today />}
        {tab === 'Analysis' && <Analysis />}
        {tab === 'Drills' && <Drills key={sub} start={sub} />}
        {tab === 'Settings' && <Settings />}
      </main>
    </NavCtx.Provider>
  );
}

// Refuse to run inside another site's frame (clickjacking). GitHub Pages cannot send frame-ancestors.
let framed = false;
try { framed = window.top !== window.self && window.top!.location.origin !== location.origin; } catch { framed = true; }
const root = createRoot(document.getElementById('root')!);
if (framed) root.render(<p className="pad">Chess Coach only runs in its own tab. <a href={location.href} target="_blank" rel="noopener noreferrer">Open Chess Coach</a></p>);
else root.render(<StoreProvider><App /></StoreProvider>);
