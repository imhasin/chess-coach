import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { openingIndex, searchOpenings, continuations, chooser, type OpeningEntry, type OpeningIndex } from '../../core/openingDb';
import { suggestOpenings, balance, type Suggestion } from '../../core/suggest';
import { applyUci } from '../../core/chess';
import type { OpeningGroup } from '../../core/train';
import type { Color } from '../../core/types';
import { useStore, useShowEval } from '../store';
import { analysisPool, bestHuman } from '../engines';
import { Board } from '../Board';
import { Waiting } from '../Waiting';
import { OpeningPage } from './Drills';

const numbered = (san: string[]) => san.map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`)).join(' ');
const pct = (p: number) => `${Math.round(p * 100)}%`;
const suggestKey = (level: number, games: number) => `${Math.round(level / 100) * 100}|${Math.floor(games / 50)}`;

/** Openings you do not play yet: suggestions for your level, and the full named-opening list. */
export function NewOpenings() {
  const [index, setIndex] = useState<OpeningIndex | null>(null);
  const [error, setError] = useState('');
  const [learning, setLearning] = useState<OpeningGroup | null>(null);
  useEffect(() => { openingIndex().then(setIndex, (e) => setError(`Could not load the opening list: ${(e as Error).message}`)); }, []);
  const learn = (e: { name: string; uci: string[]; san: string[] }, color: Color) =>
    setLearning({ name: e.name, color, games: 0, score: 0, root: e.uci, rootSan: e.san, forced: true });

  if (learning) return <OpeningPage group={learning} onBack={() => setLearning(null)} />;
  if (error) return <p className="error">{error}</p>;
  if (!index) return <Waiting label="Loading the opening list…" estimateMs={800} />;
  return (
    <>
      <Suggestions index={index} onLearn={learn} />
      <Explorer index={index} onLearn={learn} />
    </>
  );
}

function Suggestions({ index, onLearn }: { index: OpeningIndex; onLearn: (e: Suggestion, c: Color) => void }) {
  const { data, update } = useStore();
  const level = data.settings.level;
  const own = data.games.filter((g) => g.source !== 'coach');
  const key = suggestKey(level, own.length);
  const saved = data.suggestions?.key === key ? data.suggestions.list : null;
  const [progress, setProgress] = useState<{ d: number; t: number } | null>(null);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function run() {
    setError(''); setProgress({ d: 0, t: 1 });
    try {
      const list = await suggestOpenings(analysisPool(), await bestHuman(), index, data.games, level, { onProgress: (d, t) => alive.current && setProgress({ d, t }) });
      update(() => ({ suggestions: { key, at: Date.now(), list } }));
    } catch (e) { setError(`Could not rank openings: ${(e as Error).message}`); }
    if (alive.current) setProgress(null);
  }

  return (
    <section className="suggestions">
      <h2>Openings to learn next</h2>
      <p className="lede">Ranked for players near {level}: how often opponents at your level allow the line, how Stockfish rates it, how often people at your level go wrong soon after, and how much theory it has. Openings you already play are left out.</p>
      {progress ? <Waiting label="Testing openings with Stockfish and Maia-3…" value={progress.d} max={progress.t} />
        : <button className="primary" onClick={run}>{saved ? 'Rank again' : 'Find openings for me'}</button>}
      {error && <p className="error">{error}</p>}
      {saved && !progress && (['w', 'b'] as const).map((c) => {
        const list = saved.filter((s) => s.color === c);
        if (!list.length) return null;
        return (
          <div key={c}>
            <h3>As {c === 'w' ? 'White' : 'Black'}</h3>
            <ol className="suggest-list">
              {list.map((s) => (
                <li key={s.uci.join('')} className="suggest">
                  <div className="suggest-head">
                    <strong>{s.name}</strong> <span className="muted">{s.eco}</span>
                    <button onClick={() => onLearn(s, s.color)}>Learn it</button>
                  </div>
                  <div className="line-san">{numbered(s.san)}</div>
                  <p className="muted">{s.note[0].toUpperCase() + s.note.slice(1)}.</p>
                  <ul className="facts">
                    <li>{s.reach >= 0.99 ? 'You can play this in every game: no cooperation needed.' : `Opponents near ${level} allow this line in about ${pct(s.reach)} of games${s.needsFirst ? ` where you open ${s.needsFirst}` : ''}.`}</li>
                    <li>Stockfish: {balance(s.forYou)}.</li>
                    <li>{s.trapChance >= 0.03 ? `Along the most likely continuation, players near ${level} make a clear mistake in their next four moves ${pct(s.trapChance)} of the time.` : `Along the most likely continuation, players near ${level} rarely go clearly wrong in the next four moves: the play is calm.`}</li>
                    <li>{s.theory ? `${s.theory} named variations to grow into.` : 'Few named variations: little theory to learn.'}</li>
                    {s.current && <li>Your score {s.current.label} now: {s.current.score}% in {s.current.games} games.</li>}
                  </ul>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </section>
  );
}

function Explorer({ index, onLearn }: { index: OpeningIndex; onLearn: (e: OpeningEntry, c: Color) => void }) {
  const showEval = useShowEval();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<OpeningEntry | null>(null);
  const [step, setStep] = useState(0);
  const results = useMemo(() => searchOpenings(index, q, 40), [index, q]);
  const pick = (e: OpeningEntry) => { setPicked(e); setStep(e.uci.length); };
  const fen = useMemo(() => {
    const g = new Chess();
    if (picked) for (const u of picked.uci.slice(0, step)) applyUci(g, u);
    return g.fen();
  }, [picked, step]);

  return (
    <section className="explorer">
      <h2>All openings</h2>
      <p className="lede">{index.entries.length.toLocaleString()} named openings and variations (the Lichess opening list). Search by name, ECO code or moves, then learn any of them as White or Black.</p>
      <input className="search" type="search" placeholder="Search, e.g. Caro-Kann, B12 or 1. e4 c6" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} aria-label="Search openings" />
      {picked && (
        <div className="explorer-detail">
          <div className="explorer-board">
            <Board evalBar={showEval} fen={fen} orientation={chooser(picked.uci)} interactive={false} lastMove={step ? picked.uci[step - 1] : undefined} />
          </div>
          <div>
            <h3>{picked.name} <span className="muted">{picked.eco}</span></h3>
            <p className="line-san">{picked.san.map((s, i) => (
              <button key={i} className={i < step ? 'move-chip on' : 'move-chip'} onClick={() => setStep(i + 1)}>{i % 2 ? '' : `${i / 2 + 1}.`}{s}</button>
            ))}</p>
            <div className="row">
              <button onClick={() => setStep((s) => Math.max(0, s - 1))} aria-label="Previous move">Back</button>
              <button onClick={() => setStep((s) => Math.min(picked.uci.length, s + 1))} aria-label="Next move">Forward</button>
            </div>
            <p className="muted">{continuations(index, picked.uci).length} named variations continue from here.</p>
            <div className="row">
              <button className={chooser(picked.uci) === 'w' ? 'primary' : ''} onClick={() => onLearn(picked, 'w')}>Learn as White</button>
              <button className={chooser(picked.uci) === 'b' ? 'primary' : ''} onClick={() => onLearn(picked, 'b')}>Learn as Black</button>
            </div>
          </div>
        </div>
      )}
      {q.trim() && (
        <div className="table-wrap"><table className="list">
          <thead><tr><th>Name</th><th>ECO</th><th>Moves</th><th /></tr></thead>
          <tbody>{results.map((e) => (
            <tr key={e.eco + e.name + e.uci.join('')}>
              <td>{e.name}</td><td>{e.eco}</td><td className="muted line-san">{numbered(e.san)}</td>
              <td><button className="link" onClick={() => pick(e)}>Open</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {q.trim() && !results.length && <p className="muted">No opening matches “{q}”.</p>}
    </section>
  );
}
