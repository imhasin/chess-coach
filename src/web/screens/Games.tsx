import { useState } from 'react';
import type { Mistake } from '../../core/analysis';
import { mistakeDrill } from '../../core/drills';
import { useStore } from '../store';
import { Puzzle } from '../Puzzle';
import { Setup } from './Setup';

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
      <div className="card">
        <h2>Your games</h2>
        <table><thead><tr><th>Date</th><th>Opponent</th><th>Colour</th><th>Result</th><th>Mistakes</th><th /></tr></thead>
          <tbody>{[...data.games].sort((a, b) => b.playedAt - a.playedAt).slice(0, 100).map((g) => {
            const r = data.reports.find((x) => x.gameId === g.id);
            const key = r ? [...r.mistakes].sort((a, b) => b.loss - a.loss).slice(0, 3).sort((a, b) => a.ply - b.ply) : [];
            return <tr key={g.id}><td>{new Date(g.playedAt).toLocaleDateString()}</td><td>{g.opponent}</td><td>{g.color === 'w' ? 'White' : 'Black'}</td><td>{g.result}</td><td>{r ? r.mistakes.length : '–'}</td><td>{key.length > 0 && <button onClick={() => setReview({ list: key, i: 0 })}>Review</button>}</td></tr>;
          })}</tbody></table>
        {!data.games.length && <p className="muted">No games yet.</p>}
        {data.games.length > 100 && <p className="muted">Showing the newest 100 of {data.games.length}.</p>}
      </div>
      </div>
    </>
  );
}
