import { useEffect, useState } from 'react';
import { weaknesses, focusTheme, fitLevel, allMistakes, MIN_GAMES_FOR_WEAKNESS } from '../../core/playerModel';
import { dueDrills } from '../../core/drills';
import { human, playEngine } from '../engines';
import { START_FEN } from '../../core/chess';
import { claudeStatus, askAI, aiSource, deviceStatus, startDevice, hosted, type DeviceState } from '../coach';
import { useStore } from '../store';
import { allDrills } from './Drills';

export function Today({ go }: { go: (tab: string) => void }) {
  const { data } = useStore();
  const due = dueDrills(allDrills(data), data.schedule).length;
  const focus = focusTheme(weaknesses(data.reports));
  const next = !data.games.length ? { tab: 'Games', label: 'Import your games' }
    : !data.reports.length ? { tab: 'Games', label: 'Analyse your games' }
    : due ? { tab: 'Drills', label: `Review ${due} drills` } : { tab: 'Play', label: 'Play your coach' };
  return (
    <div className="card narrow">
      <h2>Your next 20 minutes</h2>
      {focus ? <p>Focus theme: <strong>{focus.label}</strong> ({focus.count} times in {focus.games} games).</p> : <p>No focus theme yet. One appears after the same problem shows up in {MIN_GAMES_FOR_WEAKNESS} games.</p>}
      <p>{due} drill{due === 1 ? '' : 's'} ready.</p>
      <button className="primary" onClick={() => go(next.tab)}>{next.label}</button>
      {next.tab !== 'Play' && <button onClick={() => go('Play')}>Just play</button>}
    </div>
  );
}

export function Progress() {
  const { data } = useStore();
  const list = weaknesses(data.reports);
  const ordered = [...data.reports].sort((a, b) => a.playedAt - b.playedAt);
  const rate = (rs: typeof ordered) => {
    const moves = rs.reduce((s, r) => s + r.movesChecked, 0);
    return moves ? ((rs.reduce((s, r) => s + r.mistakes.length, 0) / moves) * 40).toFixed(1) : '–';
  };
  const half = Math.floor(ordered.length / 2);
  return (
    <>
      <div className="card">
        <h2>Progress</h2>
        <p>{data.reports.length} games analysed, {allMistakes(data.reports).length} mistakes found.</p>
        {ordered.length >= 4 && <p>Mistakes per 40 of your moves: <strong>{rate(ordered.slice(0, half))}</strong> in the older half, <strong>{rate(ordered.slice(half))}</strong> in the newer half. Small samples swing a lot.</p>}
      </div>
      <div className="card">
        <h2>Repeat mistakes</h2>
        {list.length ? <table><thead><tr><th>Pattern</th><th>Times</th><th>Games</th><th>Usually avoidable at your level</th></tr></thead>
          <tbody>{list.map((w) => <tr key={w.concept}><td>{w.label}</td><td>{w.count}</td><td>{w.games}</td><td>{w.findable}</td></tr>)}</tbody></table>
          : <p className="muted">Nothing has repeated in {MIN_GAMES_FOR_WEAKNESS} different games yet.</p>}
      </div>
    </>
  );
}

export function Settings() {
  const { data, update, replace, wipe } = useStore();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof claudeStatus>>>();
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [device, setDevice] = useState<DeviceState>();
  const [downloaded, setDownloaded] = useState<number>();
  useEffect(() => { claudeStatus().then(setStatus); deviceStatus().then(setDevice); }, []);
  async function turnOnDevice() {
    setDevice('downloading');
    try { await startDevice((f) => setDownloaded(f)); setDevice('available'); }
    catch (e) { setDevice(await deviceStatus()); setMessage(`Could not start on-device AI: ${(e as Error).message}`); }
  }
  const setLevel = (level: number, autoLevel = false) => update((d) => ({ settings: { ...d.settings, level, autoLevel } }));

  async function fit() {
    setMessage('Loading the human model…');
    try {
      const r = await fitLevel(await human(), data.games.filter((g) => g.source !== 'coach' && g.timeClass !== 'bullet'), 120, (d, t) => { if (d % 50 === 0) setMessage(`Fitting… ${Math.round((100 * d) / t)}%`); });
      if (!r) return setMessage('Not enough positions. Import more non-bullet games.');
      setLevel(r.level);
      setMessage(`Your moves are best predicted at the ${r.level} setting (${r.positions} positions). Treat it as an estimate, not a rating.`);
    } catch (e) { setMessage((e as Error).message); }
  }
  const [checks, setChecks] = useState<string[]>([]);
  async function systemCheck() {
    setChecks(['Checking. The first load downloads about 40 MB…']);
    const out: string[] = [];
    const run = async (name: string, job: () => Promise<string>) => {
      const t = performance.now();
      try {
        const detail = await Promise.race([job(), new Promise<never>((_, no) => setTimeout(() => no(new Error('no response after 90 seconds')), 90000))]);
        out.push(`${name}: OK (${detail}, ${((performance.now() - t) / 1000).toFixed(1)}s)`);
      } catch (e) { out.push(`${name}: FAILED (${(e as Error)?.message ?? e})`); }
      setChecks([...out]);
    };
    await run('Stockfish', async () => `best first move ${(await playEngine().analyse(START_FEN, { depth: 8 }))[0].move}`);
    await run('Maia-3', async () => `${(await (await human()).predict(START_FEN, 1200)).size} moves scored`);
    const source = await aiSource();
    const label = source === 'claude' ? 'Claude' : 'On-device AI';
    if (source) await run(label, async () => (await askAI('move', { your_move: 'e4', verdict: 'Fine', facts: [], reply_line: [], better: [], max_words: 20 })).text.slice(0, 80));
    else setChecks([...out, 'AI wording: not available here, so built-in comments are used.']);
  }
  const download = async () => {
    if (hosted) {
      try {
        const downloads = await (window as any).claude.use('downloads');
        if (!downloads) return setMessage('Downloads are not available in this view.');
        await downloads.save({ filename: 'chess-coach-backup.json', data: JSON.stringify(data) });
        setMessage('Backup offered for download.');
      } catch (e: any) { setMessage(`Backup was not saved: ${e?.message ?? 'declined'}`); }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = 'chess-coach-backup.json'; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <div className="card narrow">
      <h2>Settings</h2>
      <label>Your level (Lichess-like scale) <input type="number" min={600} max={2600} step={50} value={data.settings.level} onChange={(e) => setLevel(Number(e.target.value) || 1200)} onBlur={(e) => setLevel(Math.max(600, Math.min(2600, Number(e.target.value) || 1200)))} /></label>
      <label><input type="checkbox" checked={data.settings.autoLevel !== false} onChange={(e) => { const v = e.target.checked; update((d) => ({ settings: { ...d.settings, autoLevel: v } })); }} /> Set my level automatically when I import games</label>
      <button onClick={fit}>Estimate from my games</button>
      <p role="status">{message}</p>
      <h3>Comment wording</h3>
      <p>The moves, threats and better moves always come from the engines. AI only rewords them, and a reply that mentions anything not in the analysis is thrown away.</p>
      {!status?.claude && <div data-testid="device">
        {device === 'available' && <p><strong>Free on-device AI is on.</strong> Comments are worded by your browser's built-in model. It runs on your computer, so nothing is sent anywhere and there is no cost.</p>}
        {device === 'downloadable' && <><p>Your browser can word comments for free with its built-in AI. It downloads the model once (a few GB) and then runs it on your computer.</p><button onClick={turnOnDevice}>Turn on free on-device AI</button></>}
        {device === 'downloading' && <p>Downloading the on-device model{downloaded !== undefined ? `: ${Math.round(downloaded * 100)}%` : '…'} You can keep using the app.</p>}
        {device === 'unavailable' && <p className="muted">Your browser has built-in AI, but not on this device. It needs a computer with enough memory and free disk space. Built-in comments are used.</p>}
        {device === 'unsupported' && <p className="muted">For free AI wording, open this site in Chrome 148 or newer on a Windows, Mac, Linux or Chromebook Plus computer. Here, built-in comments are used.</p>}
      </div>}
      <p>{hosted
        ? status?.claude ? 'Comments use your Claude account and count toward your usage. Claude asks for permission the first time.' : 'Claude is not available in this view, so the coach uses built-in comments.'
        : status?.claude ? `Connected to Claude. Moves: ${status.moveModel}. Reviews: ${status.reviewModel}.` : status?.server ? 'No Claude API key set on this server.' : ''}</p>
      <label><input type="checkbox" checked={data.settings.useClaude} onChange={(e) => { const v = e.target.checked; update((d) => ({ settings: { ...d.settings, useClaude: v } })); }} /> Use AI wording when available</label>
      <h3>System check</h3>
      <button onClick={systemCheck}>Run system check</button>
      <ul data-testid="checks">{checks.map((c) => <li key={c}>{c}</li>)}</ul>
      <h3>Your data</h3>
      <p className="muted">Stored in this browser only, and a browser can clear it, so export a backup now and then. {data.disagreements.length} disputed comments saved.</p>
      <div className="row"><button onClick={download}>Export backup</button>
        <label>Restore backup <input type="file" accept=".json" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          try { const d = JSON.parse(await f.text()); if (!d.settings || !Array.isArray(d.games)) throw new Error(); replace(d); setMessage('Backup restored.'); } catch { setMessage('That is not a backup from this app.'); }
        }} /></label></div>
      <p className="muted">Uses Stockfish.js and chessground (GPL-3.0), Maia-3 by the University of Toronto CSSLab (AGPL-3.0) through maia3-js (MIT), and chess.js (BSD). This app is free software under AGPL-3.0.{!hosted && status?.server === false && <> <a href={(import.meta as any).env?.VITE_SOURCE_URL ?? 'source.zip'}>Source code of this app (AGPL-3.0)</a>.</>}</p>
      {confirming ? <div className="row"><span>Delete all games and progress? This cannot be undone.</span><button onClick={() => { wipe(); setConfirming(false); }}>Yes, delete</button><button onClick={() => setConfirming(false)}>Cancel</button></div> : <button onClick={() => setConfirming(true)}>Delete all data</button>}
    </div>
  );
}
