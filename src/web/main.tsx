import { useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider, useStore } from './store';
import { Play } from './screens/Play';
import { Games } from './screens/Games';
import { Openings } from './screens/Openings';
import { Drills } from './screens/Drills';
import { Today, Progress, Settings } from './screens/Other';
import './style.css';

const TABS = ['Today', 'Play', 'Games', 'Openings', 'Drills', 'Progress', 'Settings'];

function App() {
  const [tab, setTab] = useState('Today');
  const [visited, setVisited] = useState(new Set(['Today']));
  const { saveError } = useStore();
  const go = (t: string) => { setTab(t); setVisited((v) => new Set(v).add(t)); };
  // Play and Games stay mounted so a game or a long analysis survives tab changes.
  const keep = (name: string, el: JSX.Element) => visited.has(name) && <div hidden={tab !== name}>{el}</div>;
  return (
    <>
      <nav><strong>Chess Coach</strong>{TABS.map((t) => <button key={t} className={t === tab ? 'on' : ''} onClick={() => go(t)}>{t}</button>)}</nav>
      <main>
        {saveError && <p className="error">{saveError}</p>}
        {keep('Play', <Play />)}
        {keep('Games', <Games />)}
        {tab === 'Today' && <Today go={go} />}
        {tab === 'Openings' && <Openings />}
        {tab === 'Drills' && <Drills />}
        {tab === 'Progress' && <Progress />}
        {tab === 'Settings' && <Settings />}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<StoreProvider><App /></StoreProvider>);
