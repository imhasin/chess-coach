import { useState } from 'react';
import { buildTree, buildRepertoire, cardBudget, type Card } from '../../core/openings';
import { openingDrill, review, dueDrills } from '../../core/drills';
import type { Color } from '../../core/types';
import { backgroundEngine, human } from '../engines';
import { useStore } from '../store';
import { openingSummary } from '../../core/pipeline';
import { Puzzle } from '../Puzzle';

const numbered = (path: string[]) => path.map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`)).join(' ');

export function Openings() {
  const { data, update } = useStore();
  const [color, setColor] = useState<Color>('w');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [learning, setLearning] = useState<string | null>(null);
  const cards = data.repertoire.filter((c) => c.color === color);
  const games = data.games.filter((g) => g.source !== 'coach' && g.color === color);

  async function build() {
    setBusy(true); setMessage('Loading engines…');
    try {
      const built = await buildRepertoire(backgroundEngine(), await human(), buildTree(games, color), color,
        { level: data.settings.level, onProgress: (n, max) => setMessage(`Building… ${n} of up to ${max} positions`) });
      update((d) => ({ repertoire: [...d.repertoire.filter((c) => c.color !== color), ...built] }));
      setMessage(`Built ${built.length} positions.`);
    } catch (e) { setMessage(`Could not build: ${(e as Error).message}`); }
    setBusy(false);
  }

  const faced = openingSummary(data.games, color).slice(0, 8);
  const drills = cards.map(openingDrill);
  const current = learning ? drills.find((d) => d.id === learning) : undefined;
  if (current) {
    return (
      <>
        <button onClick={() => setLearning(null)}>Back to openings</button>
        <Puzzle key={current.id} {...current} strict onDone={(o) => {
          const schedule = review(data.schedule, current.id, o);
          update(() => ({ schedule }));
          setLearning(dueDrills(drills, schedule, new Date(), 100).find((d) => d.id !== current.id)?.id ?? null);
        }} />
      </>
    );
  }
  const status = (c: Card) => {
    const s = data.schedule[`o:${c.id}`];
    return !s ? 'New' : new Date(s.due) <= new Date() ? 'Due' : s.lapses > 0 && s.reps < 3 ? 'Weak' : 'Learned';
  };
  return (
    <>
      <div className="card">
        <h2>Opening learner</h2>
        <div className="row">
          <label>Colour <select value={color} onChange={(e) => setColor(e.target.value as Color)}><option value="w">White</option><option value="b">Black</option></select></label>
          <button className="primary" disabled={busy} onClick={build}>{cards.length ? 'Rebuild' : 'Build'} repertoire</button>
          {dueDrills(drills, data.schedule, new Date(), 100).length > 0 && <button onClick={() => setLearning(dueDrills(drills, data.schedule, new Date(), 100)[0].id)}>Practise</button>}
        </div>
        <p className="muted">Uses {games.length} of your imported games with this colour, filled in with predictions of what players near {data.settings.level} play. Up to {cardBudget(data.settings.level)} positions at this level.</p>
        <p role="status" data-testid="openings-status">{message}</p>
      </div>
      {faced.length > 0 && (
        <div className="card">
          <h2>Openings in your games as {color === 'w' ? 'White' : 'Black'}</h2>
          <table data-testid="faced"><thead><tr><th>Opening</th><th>Games</th><th>Your score</th></tr></thead>
            <tbody>{faced.map((o) => <tr key={o.name}><td>{o.name}</td><td>{o.games}</td><td>{o.score}%</td></tr>)}</tbody></table>
          <p className="muted">Score counts a win as 1 and a draw as half. With only a few games it says little.</p>
        </div>
      )}
      {cards.length > 0 && (
        <div className="card">
          <h2>Most important positions first</h2>
          <table><thead><tr><th>After</th><th>Play</th><th>Reached</th><th>Seen in your games</th><th>Status</th></tr></thead>
            <tbody>{cards.map((c) => <tr key={c.id}><td>{numbered(c.path) || 'Start'}</td><td><strong>{c.san}</strong>{c.yourUsual && <div className="muted">you usually play {c.yourUsual}</div>}</td><td>{Math.round(c.reach * 100)}%</td><td>{c.timesSeen}</td><td><button className="link" onClick={() => setLearning(`o:${c.id}`)}>{status(c)}</button></td></tr>)}</tbody></table>
          <p className="muted">"Reached" estimates how often a game with this colour gets here if you follow these moves.</p>
        </div>
      )}
    </>
  );
}
