import { useState } from 'react';
import type { Mistake } from '../../core/analysis';
import { mistakeDrill } from '../../core/drills';
import { useStore } from '../store';
import { Puzzle } from '../Puzzle';
import { Setup } from './Setup';
import { gameAccuracy } from '../../core/stats';
import { safeGameUrl } from '../../core/games';

export function Games() {
  const { data } = useStore();
  const [review, setReview] = useState<{ list: Mistake[]; i: number } | null>(null);

  const m = review?.list[review.i];
  const drill = m && mistakeDrill(m);
  return (
    <>
      {review && m && drill && (
        <>
          <button onClick={() => setReview(null)}>Back to games</button>
          <p>Moment {review.i + 1} of {review.list.length}. Find the better move before looking at the answer.</p>
          <Puzzle key={m.id} fen={drill.fen} answers={drill.answers} title={drill.title} context={drill.context} strict={false}
            onDone={() => (review.i + 1 < review.list.length ? setReview({ ...review, i: review.i + 1 }) : setReview(null))} />
        </>
      )}
      <div hidden={!!review}>
      <Setup />
      <section className="panel-card">
        <h2>Your games</h2>
        <div className="table-wrap"><table className="list"><thead><tr><th>Date</th><th>Opponent</th><th className="hide-sm">Colour</th><th>Result</th><th className="num">Accuracy</th><th className="num">Mistakes</th><th /></tr></thead>
          <tbody>{[...data.games].sort((a, b) => b.playedAt - a.playedAt).slice(0, 100).map((g) => {
            const r = data.reports.find((x) => x.gameId === g.id);
            const key = r ? [...r.mistakes].sort((a, b) => b.loss - a.loss).slice(0, 3).sort((a, b) => a.ply - b.ply) : [];
            const acc = r?.losses ? Math.round(gameAccuracy(r)) : undefined;
            return <tr key={g.id}><td>{safeGameUrl(g.url) ? <a href={safeGameUrl(g.url)} target="_blank" rel="noreferrer">{new Date(g.playedAt).toLocaleDateString()}</a> : new Date(g.playedAt).toLocaleDateString()}</td><td>{g.opponent}{g.opponentRating ? ` (${g.opponentRating})` : ''}</td><td className="hide-sm">{g.color === 'w' ? 'White' : 'Black'}</td><td className={`res ${g.result}`}>{g.result}</td><td className="num">{acc ?? '–'}</td><td className="num">{r ? r.mistakes.length : '–'}</td><td>{key.length > 0 && <button className="link" onClick={() => setReview({ list: key, i: 0 })}>Review</button>}</td></tr>;
          })}</tbody></table></div>
        {!data.games.length && <p className="muted">No games yet.</p>}
        {data.games.length > 100 && <p className="muted">Showing the newest 100 of {data.games.length}.</p>}
      </section>
      </div>
    </>
  );
}
