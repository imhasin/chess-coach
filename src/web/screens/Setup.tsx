import { useRef, useState } from 'react';
import { exportLinks, fetchChessCom, fetchLichess, fetchSiteRatings, gameFromPgn, splitPgn, sameGameKey, type Game, type ImportOptions } from '../../core/games';
import { analyseMany, chooseLevel, fitGames, typicalRating } from '../../core/pipeline';
import { buildTree, buildRepertoire } from '../../core/openings';
import { fitLevel, fitLevelByPhase } from '../../core/playerModel';
import { REPORT_VERSION } from '../../core/analysis';
import { hosted } from '../coach';
import { analysisPool, sideEngine, human } from '../engines';
import { useStore, type Data, type Site } from '../store';
import { useNav } from '../main';
import { Waiting } from '../Waiting';
import { MAX_PGN_BYTES } from '../../core/backup';

const SPEEDS = ['bullet', 'blitz', 'rapid', 'classical', 'daily'] as const;
const SITE_NAME: Record<Site, string> = { chesscom: 'Chess.com', lichess: 'Lichess' };
// Yields without a timer, which background tabs would slow down.
const pause = () => new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
const duration = (s: number) => (s < 90 ? `${Math.ceil(s)} seconds` : s < 5400 ? `${Math.ceil(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`);
const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

export function Setup() {
  const { data, update } = useStore();
  const { go } = useNav();
  const site: Site = data.settings.site ?? 'chesscom';
  const [max, setMax] = useState(300);
  const [speeds, setSpeeds] = useState<string[]>(['blitz', 'rapid', 'classical']);
  const [minRating, setMinRating] = useState('');
  const [maxRating, setMaxRating] = useState('');
  const [months, setMonths] = useState(6);
  const [pgnName, setPgnName] = useState('');
  const [pasted, setPasted] = useState('');
  const [imported, setImported] = useState('');
  const [stage, setStage] = useState('');
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  /** progress of the download or the level step, before per-game progress exists */
  const [phase, setPhase] = useState<{ value?: number; max?: number; estimateMs?: number }>();
  const [running, setRunning] = useState(false);
  const [ready, setReady] = useState(false);
  const busy = useRef(false);
  const stop = useRef(false);
  // The import runs across many renders, so it reads the newest data through this.
  const latest = useRef(data);
  latest.current = data;

  const fresh = (r: { v?: number }) => (r.v ?? 0) >= REPORT_VERSION;
  const analysed = new Set(data.reports.filter(fresh).map((r) => r.gameId));
  const waiting = data.games.filter((g) => g.source !== 'coach' && !analysed.has(g.id));
  const options = (): ImportOptions => ({
    timeClasses: speeds, minRating: num(minRating), maxRating: num(maxRating),
    onProgress: (kept, scanned, where) => { setImported(`Downloading… kept ${kept} of ${scanned} games looked at (${where})`); setPhase({ value: kept, max }); },
  });
  const rangeError = (() => {
    const lo = num(minRating), hi = num(maxRating);
    if ((lo !== undefined && Number.isNaN(lo)) || (hi !== undefined && Number.isNaN(hi))) return 'Ratings must be numbers.';
    if (lo !== undefined && hi !== undefined && lo > hi) return 'The lowest rating must be below the highest.';
    return '';
  })();

  async function run(job: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true; stop.current = false; setRunning(true); setReady(false); setProgress(undefined); setPhase({ estimateMs: 6000 });
    try { await job(); }
    catch (e) { setStage(''); setMessage(`Stopped: ${(e as Error).message}`); }
    busy.current = false; setRunning(false); setPhase(undefined);
  }

  /** Saves new games and returns the full list of games. */
  function add(found: Game[], note = ''): Game[] {
    const now = latest.current;
    const ids = new Set(now.games.map((g) => g.id)), keys = new Set(now.games.map(sameGameKey));
    const added: Game[] = [];
    for (const g of found) {
      const key = sameGameKey(g);
      if (!ids.has(g.id) && !keys.has(key)) { added.push(g); ids.add(g.id); keys.add(key); }
    }
    const games = [...now.games, ...added];
    latest.current = { ...now, games };
    update((d) => ({ games: [...d.games, ...added.filter((g) => !d.games.some((x) => x.id === g.id))] }));
    setImported(`Found ${found.length} finished games; ${added.length} are new.${note ? ` ${note}` : ''}`);
    return games;
  }

  /** Level, then openings, then analysis, so Play works early. */
  async function build(all: Game[], from?: { site: Site; user: string }) {
    const real = all.filter((g) => g.source !== 'coach');
    setStage('Step 1 of 2: finding your level'); setMessage('Loading the engines. The first time downloads about 60 MB.');
    const model = await human();
    const settings: Data['settings'] = latest.current.settings;
    let level = settings.level;
    const [siteRatings] = await Promise.all([
      from && !hosted ? fetchSiteRatings(from.site, from.user, (u, i) => fetch(u, i)).catch(() => undefined) : Promise.resolve(undefined),
    ]);
    const rated = typicalRating(real);
    setPhase({ estimateMs: 8000 });
    const fit = await fitLevel(model, fitGames(real), 60, (d, t) => { if (d % 60 === 0) { setMessage(`Comparing your moves with players at different levels: ${Math.round((100 * d) / t)}%`); setPhase({ value: d, max: t }); } });
    setPhase({ estimateMs: 6000 });
    setMessage('Measuring your level in the opening, middlegame and endgame…');
    const phases = await fitLevelByPhase(model, fitGames(real), 40, fit?.level);
    if (settings.autoLevel !== false) level = chooseLevel(settings.level, rated?.rating, fit?.level);
    const profile: Data['profile'] = {
      level, rating: rated?.rating, speed: rated?.speed, fitted: fit?.level, positions: fit?.positions, phases,
      site: siteRatings ? { site: from!.site, user: from!.user, ratings: siteRatings } : latest.current.profile?.site,
    };
    update((d) => ({ profile, settings: { ...d.settings, level } }));
    if (stop.current) return finish('Paused.');
    // The opening map (used by Play) builds on its own engine while the games are analysed.
    const openings = (async () => {
      for (const color of ['w', 'b'] as const) {
        const cards = await buildRepertoire(sideEngine(), model, buildTree(real.filter((g) => g.color === color), color), color, { level });
        update((d) => ({ repertoire: [...d.repertoire.filter((c) => c.color !== color), ...cards] }));
      }
    })().catch(() => {});
    await analyse(all, level);
    await openings;
  }

  async function analyse(all: Game[], level: number) {
    const known = new Set(latest.current.reports.filter(fresh).map((r) => r.gameId));
    const todo = all.filter((g) => g.source !== 'coach' && !known.has(g.id));
    if (!todo.length) return finish('Your coach is ready. Every imported game has been analysed.', true);
    const engines = analysisPool();
    setStage('Step 2 of 2: analysing every move');
    setMessage(`Analysing ${todo.length} games, newest first, with ${engines.length} engines in parallel.`);
    setPhase(undefined); setProgress({ done: 0, total: todo.length });
    const result = await analyseMany(engines, await human(), todo, {
      level, shouldStop: () => stop.current,
      onReport: (report) => update((d) => ({ reports: [...d.reports.filter((r) => r.gameId !== report.gameId), report] })),
      onProgress: (done, total, left) => {
        setProgress({ done, total });
        setMessage(`${done} of ${total} games analysed${left && done < total ? `, about ${duration(left)} left` : ''}. Analysis and drills fill in as games finish.`);
      },
    });
    const failures = result.failed ? ` ${result.failed} could not be analysed (${result.lastError}).` : '';
    finish(result.gaveUp ? `Analysis stopped after repeated errors.${failures}`
      : stop.current ? `Paused after ${result.done} games.${failures}`
      : `Your coach is ready. Analysed ${result.done} game${result.done === 1 ? '' : 's'}.${failures}`, !result.gaveUp && !stop.current);
  }
  function finish(text: string, done = false) { setStage(''); setMessage(text); setProgress(undefined); setPhase(undefined); setReady(done); }

  function importFromSite() {
    const user = data.settings[site].trim();
    if (!user) return setImported('Enter your username first.');
    if (rangeError) return setImported(rangeError);
    run(async () => {
      setImported('Downloading…'); setMessage('');
      let warning = '';
      const o = { ...options(), onWarning: (w: string) => { warning = w; } };
      let found: Game[];
      try {
        found = site === 'chesscom' ? await fetchChessCom(user, max, (u, i) => fetch(u, i), o) : await fetchLichess(user, max, (u, i) => fetch(u, i), o);
      } catch (e) {
        const m = (e as Error).message;
        return setImported(/failed to fetch|networkerror|load failed/i.test(m) ? `Could not reach ${SITE_NAME[site]}. Check your connection and try again in a minute.` : m);
      }
      if (!found.length) return setImported('No finished games matched. Check the username, the game types and the rating range.');
      await build(add(found, warning), { site, user });
    });
  }

  function importPgn(read: () => Promise<string>) {
    if (rangeError) return setImported(rangeError);
    run(async () => {
      setMessage(''); setImported('Reading games…');
      const names = [pgnName, latest.current.settings.chesscom, latest.current.settings.lichess];
      const parts = splitPgn(await read());
      const o = options(), found: Game[] = [];
      for (let i = 0; i < parts.length; i++) {
        const g = gameFromPgn(parts[i], names);
        const speedOk = !o.timeClasses?.length || o.timeClasses.includes(g?.timeClass ?? '') || g?.timeClass === 'unknown';
        const ratingOk = (o.minRating === undefined || (g?.myRating ?? -1) >= o.minRating) && (o.maxRating === undefined || (g?.myRating ?? Infinity) <= o.maxRating);
        if (g && speedOk && ratingOk) found.push(g);
        if (i % 50 === 49) { setImported(`Reading games… ${i + 1} of ${parts.length}`); await pause(); }
      }
      if (!found.length) return setImported('No finished games with your name matched. Check your username or the name in the file, the game types and the rating range.');
      await build(add([...found].sort((a, b) => b.playedAt - a.playedAt).slice(0, max)));
    });
  }

  const user = data.settings[site].trim();
  const setSettings = (s: Partial<Data['settings']>) => update((d) => ({ settings: { ...d.settings, ...s } }));
  const links = (list: { label: string; url: string }[]) => <div className="row">{list.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}</div>;
  const toggleSpeed = (s: string) => setSpeeds((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  return (
    <section className="panel-card import">
      <h1>Import your games</h1>
      <p className="lede">Your games come straight from {SITE_NAME[site]} to this browser. The coach finds your level, maps your openings and checks every move.</p>
      <div className="segmented" role="radiogroup" aria-label="Site">
        {(['chesscom', 'lichess'] as Site[]).map((s) => <button key={s} role="radio" aria-checked={site === s} className={site === s ? 'on' : ''} onClick={() => setSettings({ site: s })}>{SITE_NAME[s]}</button>)}
      </div>
      <div className="form-grid">
        <label>{SITE_NAME[site]} username <input value={data.settings[site]} autoComplete="off" spellCheck={false} onChange={(e) => setSettings({ [site]: e.target.value })} /></label>
        <label>Most recent games to import <input type="number" min={1} max={2000} value={max} onChange={(e) => setMax(Math.min(2000, Number(e.target.value) || 1))} /></label>
      </div>
      <fieldset className="chips">
        <legend>Game types</legend>
        {SPEEDS.map((s) => <label key={s} className={speeds.includes(s) ? 'chip on' : 'chip'}><input type="checkbox" checked={speeds.includes(s)} onChange={() => toggleSpeed(s)} />{s[0].toUpperCase() + s.slice(1)}</label>)}
      </fieldset>
      <fieldset className="range">
        <legend>Only games when my rating was</legend>
        <label>from <input type="number" inputMode="numeric" placeholder="any" value={minRating} onChange={(e) => setMinRating(e.target.value)} aria-label="Lowest rating" /></label>
        <label>to <input type="number" inputMode="numeric" placeholder="any" value={maxRating} onChange={(e) => setMaxRating(e.target.value)} aria-label="Highest rating" /></label>
        <span className="muted">{num(minRating) !== undefined || num(maxRating) !== undefined ? 'Older games are searched until enough match. This can take a while for long histories.' : 'Leave empty for all ratings.'}</span>
      </fieldset>
      {rangeError && <p className="error">{rangeError}</p>}
      {!hosted && <button className="primary big" disabled={running} onClick={importFromSite}>Import and analyse</button>}
      {hosted && <>
        <p>This page cannot connect to {SITE_NAME[site]}, so download your games and choose the files below. Everything after that is automatic.</p>
        {site === 'chesscom' && <label>Months to download <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[3, 6, 12, 24].map((m) => <option key={m} value={m}>{m}</option>)}</select></label>}
        {user ? links(exportLinks(site, user, max, new Date(), months)) : <p className="muted">Enter your username to see the download links.</p>}
      </>}
      <details>
        <summary>Use a PGN file or pasted games instead</summary>
        <label>PGN files <input type="file" multiple disabled={running} accept=".pgn,text/plain" onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.reduce((s, f) => s + f.size, 0) > MAX_PGN_BYTES) { setImported('Those files are over 100 MB together. Choose fewer files.'); return; }
        if (files.length) importPgn(async () => (await Promise.all(files.map((f) => f.text()))).join('\n\n'));
        }} /></label>
        <label>Your name in the file, if different <input value={pgnName} onChange={(e) => setPgnName(e.target.value)} /></label>
        <textarea aria-label="PGN text" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste one or more games in PGN format" />
        <button disabled={running || !pasted.trim() || pasted.length > MAX_PGN_BYTES} onClick={() => importPgn(async () => pasted)}>Import pasted games</button>
      </details>
      <div className="status-block" aria-live="polite">
        <p data-testid="import-status">{imported}</p>
        {stage && <p className="stage">{stage}</p>}
        {progress ? <Waiting value={progress.done} max={progress.total} testId="analysis-progress" /> : running && phase ? <Waiting value={phase.value} max={phase.max} estimateMs={phase.estimateMs} /> : null}
        <p data-testid="games-status">{message}</p>
      </div>
      <div className="row">
        {running && <button onClick={() => { stop.current = true; setMessage('Pausing after the current step…'); }}>Pause</button>}
        {!running && waiting.length > 0 && <button onClick={() => run(() => analyse(latest.current.games, latest.current.settings.level))}>Analyse the remaining {waiting.length} games</button>}
        {!running && data.games.some((g) => g.source !== 'coach') && <button onClick={() => run(() => build(latest.current.games, user ? { site, user } : undefined))}>Rebuild level and openings</button>}
      </div>
      {running && <p className="muted">Keep this tab open. Finished games are saved, so you can pause and continue later.</p>}
      {(ready || (!running && analysed.size > 0)) && (
        <div className="next-steps" data-testid="next-steps">
          <button className="primary" onClick={() => go('Analysis')}>See my analysis</button>
          <button onClick={() => go('Drills', 'openings')}>Drill my openings</button>
          <button onClick={() => go('Drills', 'puzzles')}>Drill my puzzles</button>
        </div>
      )}
    </section>
  );
}
