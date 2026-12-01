import { useRef, useState } from 'react';
import { exportLinks, fetchChessCom, fetchLichess, gameFromPgn, splitPgn, sameGameKey, type Game } from '../../core/games';
import { analyseMany, chooseLevel, typicalRating, type LevelChoice } from '../../core/pipeline';
import { buildTree, buildRepertoire } from '../../core/openings';
import { fitLevel } from '../../core/playerModel';
import { hosted } from '../coach';
import { analysisPool, backgroundEngine, human } from '../engines';
import { useStore, type Data } from '../store';

const SPEEDS: Record<string, { label: string; keep: string[] }> = {
  main: { label: 'Rapid and blitz', keep: ['rapid', 'blitz'] },
  rapid: { label: 'Rapid only', keep: ['rapid'] },
  blitz: { label: 'Blitz only', keep: ['blitz'] },
  all: { label: 'Everything', keep: [] },
};
const pause = () => new Promise((r) => setTimeout(r, 0));
const duration = (s: number) => (s < 90 ? `${Math.ceil(s)} seconds` : s < 5400 ? `${Math.ceil(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`);

export function Setup() {
  const { data, update } = useStore();
  const [max, setMax] = useState(300);
  const [speed, setSpeed] = useState('main');
  const [months, setMonths] = useState(6);
  const [pgnName, setPgnName] = useState('');
  const [pasted, setPasted] = useState('');
  const [imported, setImported] = useState('');
  const [stage, setStage] = useState('');
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [running, setRunning] = useState(false);
  const busy = useRef(false);
  const stop = useRef(false);
  // The pipeline runs across many renders, so it reads the newest data through this.
  const latest = useRef(data);
  latest.current = data;

  const analysed = new Set(data.reports.map((r) => r.gameId));
  const waiting = data.games.filter((g) => g.source !== 'coach' && !analysed.has(g.id));

  async function run(job: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true; stop.current = false; setRunning(true); setProgress(undefined);
    try { await job(); }
    catch (e) { setStage(''); setMessage(`Stopped: ${(e as Error).message}`); }
    busy.current = false; setRunning(false);
  }

  /** Saves new games and returns the full list of games. */
  function add(found: Game[], note = ''): Game[] {
    const now = latest.current;
    const ids = new Set(now.games.map((g) => g.id)), keys = new Set(now.games.map(sameGameKey));
    const fresh: Game[] = [];
    for (const g of found) {
      const key = sameGameKey(g);
      if (!ids.has(g.id) && !keys.has(key)) { fresh.push(g); ids.add(g.id); keys.add(key); }
    }
    const games = [...now.games, ...fresh];
    latest.current = { ...now, games };
    update((d) => ({ games: [...d.games, ...fresh.filter((g) => !d.games.some((x) => x.id === g.id))] }));
    setImported(`Found ${found.length} finished games; ${fresh.length} are new.${note ? ` ${note}` : ''}`);
    return games;
  }

  /** Level, then openings, then analysis, so Play and Openings are ready early. */
  async function build(all: Game[]) {
    const real = all.filter((g) => g.source !== 'coach');
    setStage('Step 1 of 3: finding your level'); setMessage('Loading the engines. The first time downloads about 47 MB.');
    const model = await human();
    const settings: Data['settings'] = latest.current.settings;
    let level = settings.level;
    if (settings.autoLevel !== false) {
      const rated = typicalRating(real);
      const fit = await fitLevel(model, real.filter((g) => g.timeClass !== 'bullet'), 60, (d, t) => { if (d % 20 === 0) setMessage(`Comparing your moves with players at different levels: ${Math.round((100 * d) / t)}%`); });
      level = chooseLevel(settings.level, rated?.rating, fit?.level);
      const profile: LevelChoice = { level, rating: rated?.rating, speed: rated?.speed, fitted: fit?.level, positions: fit?.positions };
      update((d) => ({ profile, settings: { ...d.settings, level } }));
    }
    for (const color of ['w', 'b'] as const) {
      if (stop.current) return finish('Stopped.');
      const mine = real.filter((g) => g.color === color);
      setStage(`Step 2 of 3: building your ${color === 'w' ? 'White' : 'Black'} openings`);
      const cards = await buildRepertoire(backgroundEngine(), model, buildTree(mine, color), color,
        { level, onProgress: (n, m) => setMessage(`${n} of up to ${m} positions`) });
      update((d) => ({ repertoire: [...d.repertoire.filter((c) => c.color !== color), ...cards] }));
    }
    await analyse(all, level);
  }

  async function analyse(all: Game[], level: number) {
    const known = new Set(latest.current.reports.map((r) => r.gameId));
    const todo = all.filter((g) => g.source !== 'coach' && !known.has(g.id));
    if (!todo.length) return finish('Your coach is ready. Every imported game has been analysed.');
    const engines = analysisPool();
    setStage('Step 3 of 3: finding your repeat mistakes');
    setMessage(`Analysing ${todo.length} games, newest first. You can already use Play and Openings.`);
    setProgress({ done: 0, total: todo.length });
    const result = await analyseMany(engines, await human(), todo, {
      level, shouldStop: () => stop.current,
      onReport: (report) => update((d) => ({ reports: [...d.reports.filter((r) => r.gameId !== report.gameId), report] })),
      onProgress: (done, total, left) => {
        setProgress({ done, total });
        setMessage(`${done} of ${total} games analysed${left && done < total ? `, about ${duration(left)} left` : ''}. You can already use Play and Openings.`);
      },
    });
    const failures = result.failed ? ` ${result.failed} could not be analysed (${result.lastError}).` : '';
    finish(result.gaveUp ? `Analysis stopped after repeated errors.${failures}`
      : stop.current ? `Paused after ${result.done} games.${failures}`
      : `Your coach is ready. Analysed ${result.done} game${result.done === 1 ? '' : 's'}.${failures}`);
  }
  function finish(text: string) { setStage(''); setMessage(text); setProgress(undefined); }

  function importFromSite(site: 'chesscom' | 'lichess') {
    const user = data.settings[site].trim();
    if (!user) return setImported('Enter your username first.');
    run(async () => {
      setImported('Downloading…'); setMessage('');
      let warning = '', found: Game[];
      try {
        found = site === 'chesscom'
          ? await fetchChessCom(user, max, (u, i) => fetch(u, i), (n, month) => setImported(`Downloading… ${n} games (at ${month})`), { timeClasses: SPEEDS[speed].keep, onWarning: (w) => { warning = w; } })
          : await fetchLichess(user, max, (u, i) => fetch(u, i));
      } catch (e) {
        const m = (e as Error).message;
        return setImported(/failed to fetch|networkerror|load failed/i.test(m) ? 'Could not reach the site. Check your connection and try again in a minute.' : m);
      }
      if (!found.length) return setImported('No finished games matched. Check the username, or choose "Everything" under game types.');
      await build(add(found, warning));
    });
  }

  function importPgn(read: () => Promise<string>) {
    run(async () => {
      setMessage(''); setImported('Reading games…');
      const names = [pgnName, latest.current.settings.chesscom, latest.current.settings.lichess];
      const parts = splitPgn(await read());
      const found: Game[] = [];
      for (let i = 0; i < parts.length; i++) {
        const g = gameFromPgn(parts[i], names);
        if (g && (!SPEEDS[speed].keep.length || SPEEDS[speed].keep.includes(g.timeClass) || g.timeClass === 'unknown')) found.push(g);
        if (i % 25 === 24) { setImported(`Reading games… ${i + 1} of ${parts.length}`); await pause(); }
      }
      if (!found.length) return setImported('No finished games with your name were found. Enter your username above, or your name exactly as it appears in the file, and check the game types.');
      const newest = [...found].sort((a, b) => b.playedAt - a.playedAt).slice(0, max);
      await build(add(newest));
    });
  }

  const user = data.settings.chesscom.trim();
  const setName = (key: 'chesscom' | 'lichess', v: string) => update((d) => ({ settings: { ...d.settings, [key]: v } }));
  const links = (list: { label: string; url: string }[]) => <div className="row">{list.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}</div>;
  const p = data.profile;

  return (
    <div className="card">
      <h2>Build my coach from my games</h2>
      <p>This finds your level, builds your openings, then analyses your games for repeat mistakes. Play uses all three.</p>
      <label>Chess.com username <input value={data.settings.chesscom} onChange={(e) => setName('chesscom', e.target.value)} /></label>
      <div className="row">
        <label>Most recent games to use <input type="number" min={1} max={1000} value={max} onChange={(e) => setMax(Math.min(1000, Number(e.target.value) || 1))} /></label>
        <label>Game types <select value={speed} onChange={(e) => setSpeed(e.target.value)}>{Object.entries(SPEEDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
      </div>
      {!hosted && <button className="primary" disabled={running} onClick={() => importFromSite('chesscom')}>Import and build my coach</button>}
      {hosted && <>
        <p>This page is not allowed to connect to Chess.com, so you download the files and choose them here. Everything after that is automatic.</p>
        <label>Months to download <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[3, 6, 12, 24].map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
        {user ? links(exportLinks('chesscom', user, max, new Date(), months)) : <p className="muted">Enter your username to see the download links.</p>}
      </>}
      <label>{hosted ? 'Choose all your PGN files at once' : 'Or choose PGN files'} <input type="file" multiple disabled={running} accept=".pgn,text/plain" onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        if (files.length) importPgn(async () => (await Promise.all(files.map((f) => f.text()))).join('\n\n'));
      }} /></label>
      <details><summary>Lichess, pasted PGN and other options</summary>
        <label>Lichess username <input value={data.settings.lichess} onChange={(e) => setName('lichess', e.target.value)} /></label>
        {!hosted && <button disabled={running} onClick={() => importFromSite('lichess')}>Import from Lichess and build</button>}
        {hosted && data.settings.lichess.trim() && links(exportLinks('lichess', data.settings.lichess.trim(), max, new Date()))}
        <label>Other name used in the PGN <input value={pgnName} onChange={(e) => setPgnName(e.target.value)} /></label>
        <textarea aria-label="PGN text" value={pasted} onChange={(e) => setPasted(e.target.value)} />
        <button disabled={running || !pasted.trim()} onClick={() => importPgn(async () => pasted)}>Import pasted games</button>
      </details>
      <p role="status" data-testid="import-status">{imported}</p>
      {stage && <p><strong>{stage}</strong></p>}
      {progress && <progress max={progress.total} value={progress.done} />}
      <p role="status" data-testid="games-status">{message}</p>
      <div className="row">
        {running && <button onClick={() => { stop.current = true; setMessage('Stopping after the current step…'); }}>Pause</button>}
        {!running && waiting.length > 0 && <button onClick={() => run(() => analyse(latest.current.games, latest.current.settings.level))}>Analyse the remaining {waiting.length} games</button>}
        {!running && data.games.some((g) => g.source !== 'coach') && <button onClick={() => run(() => build(latest.current.games))}>Rebuild level and openings</button>}
      </div>
      {running && <p className="muted">Keep this tab open and visible. Hundreds of games can take a long time. Finished games are saved, so you can pause and continue later.</p>}
      {p && <p className="muted" data-testid="profile">Coaching level {data.settings.level}.{p.rating ? ` Your typical ${p.speed} rating in these games is ${p.rating}.` : ''}{p.fitted ? ` Your moves matched the ${p.fitted} setting best (${p.positions} positions).` : ''} This is an estimate; change it in Settings.</p>}
    </div>
  );
}
