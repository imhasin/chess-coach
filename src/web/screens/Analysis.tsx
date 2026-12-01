import { useMemo, useState } from 'react';
import { analysed, overview, phaseStats, errorTiming, conversion, timePressure, vsOpponents, byKey, ratingHistory, accuracyHistory, highlights, causes, gameAccuracy } from '../../core/stats';
import { CONCEPT_LABELS } from '../../core/types';
import { safeGameUrl } from '../../core/games';
import { useStore } from '../store';
import { useNav } from '../main';
import { ChartFrame, LineChart, Bars, Columns, ResultBar, Ladder, SERIES, type LadderMark } from '../charts';

const SPEED_NAME: Record<string, string> = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical', daily: 'Daily' };
const f1 = (v: number) => (Number.isNaN(v) ? '–' : v.toFixed(1));
const f0 = (v: number) => (Number.isNaN(v) ? '–' : String(Math.round(v)));
const pctOrDash = (v: number) => (Number.isNaN(v) ? '–' : `${Math.round(v)}%`);

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="tile"><span className="tile-label">{label}</span><span className="tile-value">{value}</span>{note && <span className="tile-note">{note}</span>}</div>;
}

export function Analysis() {
  const { data } = useStore();
  const { go } = useNav();
  const [speed, setSpeed] = useState<string>('all');
  const real = data.games.filter((g) => g.source !== 'coach');
  const speeds = [...new Set(real.map((g) => g.timeClass))].filter((s) => SPEED_NAME[s]);
  const games = speed === 'all' ? real : real.filter((g) => g.timeClass === speed);
  const list = useMemo(() => analysed(games, data.reports), [games, data.reports]);
  const reportsHere = useMemo(() => { const ids = new Set(games.map((g) => g.id)); return data.reports.filter((r) => ids.has(r.gameId)); }, [games, data.reports]);

  if (!real.length) {
    return (
      <section className="empty">
        <h1>Your analysis</h1>
        <p>Import your games and this page fills with your level, accuracy, strengths, weak spots and trends.</p>
        <button className="primary" onClick={() => go('Games')}>Import my games</button>
      </section>
    );
  }
  const o = overview(list);
  const phases = phaseStats(list);
  const timing = errorTiming(list);
  const conv = conversion(list);
  const clock = timePressure(list);
  const opp = vsOpponents(games);
  const hl = highlights(games);
  const ratings = ratingHistory(games);
  const acc = accuracyHistory(list);
  const p = data.profile;
  const site = p?.site;

  // Where you stand: ratings from the site, and the levels your moves match.
  const marks: LadderMark[] = [];
  const mainRating = site?.ratings.filter((r) => speed === 'all' || r.speed === speed).sort((a, b) => (b.games ?? 0) - (a.games ?? 0))[0];
  if (mainRating) marks.push({ label: `${site!.site === 'lichess' ? 'Lichess' : 'Chess.com'} ${mainRating.speed}`, value: mainRating.rating, kind: 'rating' });
  else if (p?.rating) marks.push({ label: `rating (${p.speed})`, value: p.rating, kind: 'rating' });
  if (p?.fitted) marks.push({ label: 'your moves overall', value: p.fitted, kind: 'level' });
  for (const [k, v] of Object.entries(p?.phases ?? {})) if (v) marks.push({ label: k, value: v.level, kind: 'phase' });
  const phaseLevels = Object.entries(p?.phases ?? {}).filter(([, v]) => v) as [string, { level: number }][];
  const strongest = [...phaseLevels].sort((a, b) => b[1].level - a[1].level)[0], weakest = [...phaseLevels].sort((a, b) => a[1].level - b[1].level)[0];
  const byColor = byKey(games, (g) => (g.color === 'w' ? 'White' : 'Black'));
  const bySpeed = byKey(games, (g) => SPEED_NAME[g.timeClass]);
  const openings = byKey(games, (g) => g.opening && `${g.opening} (${g.color === 'w' ? 'White' : 'Black'})`, 2).slice(0, 10);
  const accByGame = new Map(list.map((a) => [a.game.id, gameAccuracy(a.report)]));
  const openingAcc = (key: string) => { const ls = games.filter((g) => g.opening && `${g.opening} (${g.color === 'w' ? 'White' : 'Black'})` === key).map((g) => accByGame.get(g.id)).filter((v): v is number => v !== undefined); return ls.length ? ls.reduce((a, b) => a + b, 0) / ls.length : NaN; };
  const mistakeCauses = causes(reportsHere).slice(0, 8);

  return (
    <div className="analysis">
      <header className="page-head">
        <h1>Your analysis</h1>
        <p className="lede">{list.length} of {games.length} games analysed{list.length < games.length ? ' (the rest are still waiting; numbers update as they finish)' : ''}.</p>
        {speeds.length > 1 && (
          <div className="segmented small" role="radiogroup" aria-label="Game type">
            {['all', ...speeds].map((s) => <button key={s} role="radio" aria-checked={speed === s} className={speed === s ? 'on' : ''} onClick={() => setSpeed(s)}>{s === 'all' ? 'All' : SPEED_NAME[s]}</button>)}
          </div>
        )}
      </header>

      <section className="stand">
        <h2>Where you stand</h2>
        {marks.length > 0 ? <Ladder marks={marks} /> : <p className="muted">Your level appears here after the first import.</p>}
        <ul className="stand-notes">
          {mainRating?.percentile !== undefined && <li>Your Lichess {mainRating.speed} rating is higher than <strong>{Math.round(mainRating.percentile)}%</strong> of Lichess {mainRating.speed} players.</li>}
          {mainRating?.best && <li>Best {mainRating.speed} rating: <strong>{mainRating.best}</strong>.{mainRating.games ? ` ${mainRating.games.toLocaleString()} rated games on record.` : ''}</li>}
          {p?.fitted && <li>Your move choices match <strong>{p.fitted}</strong>-rated players best, measured by Maia-3 on {p.positions} of your positions (Lichess rating scale).</li>}
          {strongest && weakest && strongest[0] !== weakest[0] && <li>Strongest phase: <strong>{strongest[0]}</strong> (plays like {strongest[1].level}). Biggest room to grow: <strong>{weakest[0]}</strong> (plays like {weakest[1].level}).</li>}
        </ul>
      </section>

      <section className="tiles">
        <Tile label="Score" value={pctOrDash(o.score)} note={`${o.win} won, ${o.draw} drawn, ${o.loss} lost`} />
        <Tile label="Average accuracy" value={f0(o.accuracy)} note="0-100, Lichess formula" />
        <Tile label="Blunders per game" value={f1(o.blundersPerGame)} note={`${f1(o.mistakesPerGame)} mistakes, ${f1(o.inaccuraciesPerGame)} inaccuracies`} />
        <Tile label="Winning positions converted" value={pctOrDash(conv.converted)} note={`${conv.winningGames} games where you reached a clear advantage`} />
        <Tile label="Bad positions saved" value={pctOrDash(conv.saved)} note={`${conv.losingGames} games where you were clearly worse`} />
        <Tile label="Longest win streak" value={String(hl.longestWinStreak)} />
      </section>

      <div className="chart-grid">
        {[...ratings].length > 0 && (
          <ChartFrame title="Rating over time" legend={[...ratings.keys()].slice(0, 3).map((k, i) => ({ label: SPEED_NAME[k] ?? k, color: SERIES[i] }))}>
            <LineChart yLabel="Rating" series={[...ratings].slice(0, 3).map(([k, pts], i) => ({ label: SPEED_NAME[k] ?? k, color: SERIES[i], points: pts.map((q) => ({ t: q.t, v: q.rating })) }))} />
          </ChartFrame>
        )}
        <ChartFrame title="Accuracy per game" note="Dots are games; the line is the average of the last 10." legend={[{ label: 'Game', color: SERIES[0] }, { label: '10-game average', color: SERIES[1], dashed: true }]}>
          <LineChart yLabel="Accuracy" yMin={0} yMax={100} series={[
            { label: 'Game', color: SERIES[0], dots: true, points: acc.map((a) => ({ t: a.t, v: a.accuracy })) },
            { label: '10-game average', color: SERIES[1], points: acc.map((a) => ({ t: a.t, v: a.rolling })) },
          ]} />
        </ChartFrame>
        <ChartFrame title="Accuracy by phase" note="Average move accuracy in each part of the game.">
          <Bars max={100} rows={phases.map((ph) => ({ label: ph.name, value: ph.accuracy, note: `${ph.moves} moves, ${f0(ph.errorsPer100)} errors per 100` }))} />
        </ChartFrame>
        <ChartFrame title="When your mistakes happen" note="Mistakes and blunders per 100 of your moves, by move number.">
          <Columns cols={timing.map((t) => ({ label: t.label, value: t.per100, note: `${t.moves} moves` }))} />
        </ChartFrame>
        <ChartFrame title="Results by colour and game type">
          <table className="results">
            <tbody>{[...byColor, ...bySpeed].map((r) => <tr key={r.key}><th>{r.key}</th><td><ResultBar win={r.win} draw={r.draw} loss={r.loss} /></td><td className="num">{r.score}%</td><td className="num muted">{r.games}</td></tr>)}</tbody>
          </table>
          <ul className="legend"><li><span className="key res-w" />Win</li><li><span className="key res-d" />Draw</li><li><span className="key res-l" />Loss</li></ul>
        </ChartFrame>
        <ChartFrame title="Against weaker and stronger players" note="Your score by the rating gap at the time.">
          <Bars max={100} format={(v) => `${Math.round(v)}%`} rows={opp.map((b) => ({ label: b.label, value: b.score, note: `${b.games} games` }))} />
        </ChartFrame>
        {clock.low.moves + clock.calm.moves > 0 && (
          <ChartFrame title="Accuracy under time pressure" note="Low clock means under 10% of your starting time (at least 30 seconds).">
            <Bars max={100} rows={[
              { label: 'Plenty of time', value: clock.calm.accuracy, note: `${clock.calm.moves} moves, ${f0(clock.calm.blundersPer100)} blunders per 100` },
              { label: 'Low clock', value: clock.low.accuracy, note: `${clock.low.moves} moves, ${f0(clock.low.blundersPer100)} blunders per 100` },
            ]} />
          </ChartFrame>
        )}
        {mistakeCauses.length > 0 && (
          <ChartFrame title="What your mistakes have in common" note="Causes the detectors could name. One mistake can have more than one.">
            <Bars rows={mistakeCauses.map(([c, n]) => ({ label: CONCEPT_LABELS[c], value: n, key: c }))} />
          </ChartFrame>
        )}
      </div>

      {openings.length > 0 && (
        <section>
          <h2>Your openings</h2>
          <div className="table-wrap"><table className="openings">
            <thead><tr><th>Opening</th><th className="num">Games</th><th>Results</th><th className="num">Score</th><th className="num">Accuracy</th></tr></thead>
            <tbody>{openings.map((r) => <tr key={r.key}><td>{r.key}</td><td className="num">{r.games}</td><td><ResultBar win={r.win} draw={r.draw} loss={r.loss} /></td><td className="num">{r.score}%</td><td className="num">{f0(openingAcc(r.key))}</td></tr>)}</tbody>
          </table></div>
          <button onClick={() => go('Drills', 'openings')}>Drill my openings</button>
        </section>
      )}

      <section>
        <h2>Highlights</h2>
        <ul className="highlights">
          {hl.bestWin && <li><span>Best win</span><strong>{hl.bestWin.opponent} ({hl.bestWin.opponentRating})</strong><small>{new Date(hl.bestWin.playedAt).toLocaleDateString()}{safeGameUrl(hl.bestWin.url) && <>, <a href={safeGameUrl(hl.bestWin.url)} target="_blank" rel="noreferrer">view game</a></>}</small></li>}
          {hl.peakRating && <li><span>Peak rating in these games</span><strong>{hl.peakRating.myRating}</strong><small>{SPEED_NAME[hl.peakRating.timeClass] ?? hl.peakRating.timeClass}, {new Date(hl.peakRating.playedAt).toLocaleDateString()}</small></li>}
          {hl.bestOpening && <li><span>Best opening</span><strong>{hl.bestOpening.key}</strong><small>{hl.bestOpening.score}% from {hl.bestOpening.games} games</small></li>}
          {hl.worstOpening && <li><span>Toughest opening</span><strong>{hl.worstOpening.key}</strong><small>{hl.worstOpening.score}% from {hl.worstOpening.games} games</small></li>}
          {hl.nemesis && hl.nemesis.score < 50 && <li><span>Toughest opponent</span><strong>{hl.nemesis.key}</strong><small>{hl.nemesis.score}% from {hl.nemesis.games} games</small></li>}
        </ul>
      </section>

      <section className="cta-row">
        <button className="primary" onClick={() => go('Drills', 'puzzles')}>Drill my puzzles</button>
        <button onClick={() => go('Drills', 'openings')}>Drill my openings</button>
      </section>
    </div>
  );
}
