import { useEffect, useState } from 'react';
import { weaknesses, focusTheme, fitLevel, allMistakes } from '../../core/playerModel';
import { analysed, overview } from '../../core/stats';
import { puzzleList } from '../../core/train';
import { useNav } from '../main';
import { validateBackup, MAX_BACKUP_BYTES } from '../../core/backup';
import { Waiting } from '../Waiting';
import { dueDrills } from '../../core/drills';
import { human, playEngine, bestHuman, strongInfo, chosenHumanVariant, wantsFullEngine, type EngineChoice, type HumanChoice } from '../engines';
import { START_FEN } from '../../core/chess';
import { claudeStatus, askAI, aiSource, deviceStatus, startDevice, hosted, type DeviceState } from '../coach';
import { useStore, type Data } from '../store';
import { allDrills } from './Drills';
import { canSpeak, canSpeakNaturally, defaultEngine, englishVoices, naturalStatus, NATURAL_VOICES, onVoices, prepareNaturalVoice, speak, voiceScore } from '../voice';

export function Today() {
  const { data } = useStore();
  const { go } = useNav();
  const real = data.games.filter((g) => g.source !== 'coach');
  const list = analysed(real, data.reports);
  const o = overview(list);
  const due = dueDrills(allDrills(data), data.schedule).length;
  const focus = focusTheme(weaknesses(data.reports));
  const puzzles = puzzleList(allMistakes(data.reports)).filter((i) => !data.schedule[i.id]).length;
  if (!real.length) {
    return (
      <section className="hero">
        <h1>Learn from the games you already played.</h1>
        <p className="lede">Import your Chess.com or Lichess games. The coach measures your level, finds the mistakes you repeat, and turns them into puzzles and opening drills. Free, and it all runs in your browser.</p>
        <button className="primary big" onClick={() => go('Games')}>Import my games</button>
        <ol className="how">
          <li><strong>Import.</strong> Enter your username. Filter by game type or by the rating you had at the time.</li>
          <li><strong>Understand.</strong> See where you stand, your accuracy by phase, and when your mistakes happen.</li>
          <li><strong>Train.</strong> Solve puzzles from your own mistakes and drill the openings you actually face.</li>
        </ol>
      </section>
    );
  }
  return (
    <section className="home">
      <h1>Today</h1>
      <div className="tiles">
        <div className="tile"><span className="tile-label">Coaching level</span><span className="tile-value">{data.settings.level}</span><span className="tile-note">Change it in Settings</span></div>
        <div className="tile"><span className="tile-label">Games analysed</span><span className="tile-value">{list.length}</span><span className="tile-note">of {real.length} imported</span></div>
        <div className="tile"><span className="tile-label">Average accuracy</span><span className="tile-value">{Number.isNaN(o.accuracy) ? '–' : Math.round(o.accuracy)}</span></div>
        <div className="tile"><span className="tile-label">Focus theme</span><span className="tile-value small">{focus ? focus.label : 'None yet'}</span>{focus && <span className="tile-note">{focus.count} times in {focus.games} games</span>}</div>
      </div>
      <div className="actions">
        <button className="action" onClick={() => go('Drills', 'puzzles')}><strong>Drill my puzzles</strong><span>{puzzles} new positions from your mistakes</span></button>
        <button className="action" onClick={() => go('Drills', 'openings')}><strong>Drill my openings</strong><span>The lines you face most, then engine lines</span></button>
        <button className="action" onClick={() => go('Drills', 'review')}><strong>Due reviews</strong><span>{due} ready</span></button>
        <button className="action" onClick={() => go('Analysis')}><strong>See my analysis</strong><span>Level, accuracy, trends and openings</span></button>
        <button className="action" onClick={() => go('Play')}><strong>Play the coach</strong><span>A human-like opponent at your level</span></button>
      </div>
    </section>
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
    setMessage('Loading the human model…'); setFitting({ d: 0, t: 0 });
    try {
      const r = await fitLevel(await human(), data.games.filter((g) => g.source !== 'coach' && g.timeClass !== 'bullet'), 120, (d, t) => { if (d % 50 === 0) { setMessage(`Fitting… ${Math.round((100 * d) / t)}%`); setFitting({ d, t }); } });
      setFitting(null);
      if (!r) return setMessage('Not enough positions. Import more non-bullet games.');
      setLevel(r.level);
      setMessage(`Your moves are best predicted at the ${r.level} setting (${r.positions} positions). Treat it as an estimate, not a rating.`);
    } catch (e) { setMessage((e as Error).message); }
    setFitting(null);
  }
  const [checks, setChecks] = useState<string[]>([]);
  const [checking, setChecking] = useState<string>();
  const [fitting, setFitting] = useState<{ d: number; t: number } | null>(null);
  async function systemCheck() {
    setChecks(['Checking. The first load downloads about 40 MB…']);
    const out: string[] = [];
    const run = async (name: string, job: () => Promise<string>) => {
      setChecking(name);
      const t = performance.now();
      try {
        const detail = await Promise.race([job(), new Promise<never>((_, no) => setTimeout(() => no(new Error('no response after 90 seconds')), 90000))]);
        out.push(`${name}: OK (${detail}, ${((performance.now() - t) / 1000).toFixed(1)}s)`);
      } catch (e) { out.push(`${name}: FAILED (${(e as Error)?.message ?? e})`); }
      setChecks([...out]);
    };
    await run('Stockfish (strongest)', async () => `best first move ${(await playEngine().analyse(START_FEN, { depth: 12 }))[0].move}; ${strongInfo.engine ?? ''}`);
    await run('Maia-3 (strongest)', async () => `${(await (await bestHuman()).predict(START_FEN, 1500)).size} moves scored; ${strongInfo.human ?? ''}`);
    await run('Maia-3 5M (bulk analysis)', async () => `${(await (await human()).predict(START_FEN, 1200)).size} moves scored`);
    const source = await aiSource();
    const label = source === 'claude' ? 'Claude' : 'On-device AI';
    if (source) await run(label, async () => (await askAI('move', { your_move: 'e4', verdict: 'Fine', facts: [], reply_line: [], better: [], max_words: 20 })).text.slice(0, 80));
    else setChecks([...out, 'AI wording: not available here, so built-in comments are used.']);
    setChecking(undefined);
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
      <button onClick={fit} disabled={!!fitting}>Estimate from my games</button>
      {fitting && <Waiting value={fitting.t ? fitting.d : undefined} max={fitting.t || undefined} estimateMs={fitting.t ? undefined : 4000} />}
      <p role="status">{message}</p>
      <h3>Engines</h3>
      <p className="muted">The strongest settings download about 100 MB (Stockfish) and up to 310 MB (Maia-3 79M) once, then load from browser storage. Bulk analysis of many games always uses the fast built-in engines so imports stay quick.</p>
      <label>Stockfish <select value={data.settings.engine ?? 'auto'} onChange={(e) => update((d) => ({ settings: { ...d.settings, engine: e.target.value as EngineChoice } }))}>
        <option value="auto">Automatic (full on computers, lite on phones)</option><option value="full">Full Stockfish 19, strongest (99 MB)</option><option value="lite">Stockfish 19 lite, fast (2 MB)</option>
      </select></label>
      <label>Human-move model <select value={data.settings.human ?? 'auto'} onChange={(e) => update((d) => ({ settings: { ...d.settings, human: e.target.value as HumanChoice } }))}>
        <option value="auto">Automatic (largest this device can run)</option><option value="79m">Maia-3 79M, most accurate (310 MB, needs a GPU to be quick)</option><option value="23m">Maia-3 23M (90 MB)</option><option value="5m">Maia-3 5M, fastest (built in)</option>
      </select></label>
      <label><input type="checkbox" checked={data.settings.preload !== false} onChange={(e) => { const v = e.target.checked; update((d) => ({ settings: { ...d.settings, preload: v } })); }} /> Download the strongest engines in the background when the site opens (computers on normal connections only)</label>
      <EngineNow />
      <label><input type="checkbox" checked={data.settings.evalBar !== false} onChange={(e) => { const v = e.target.checked; update((d) => ({ settings: { ...d.settings, evalBar: v } })); }} /> Show the evaluation bar beside the board (never during puzzles)</label>
      <label><input type="checkbox" checked={data.settings.sounds !== false} onChange={(e) => { const v = e.target.checked; update((d) => ({ settings: { ...d.settings, sounds: v } })); }} /> Move and feedback sounds</label>
      <VoiceSettings />
      <h3>Comment wording</h3>
      <p>The moves, threats and better moves always come from the engines. AI only rewords them, and a reply that mentions anything not in the analysis is thrown away.</p>
      {!status?.claude && <div data-testid="device">
        {device === 'available' && <p><strong>Free on-device AI is on.</strong> Comments are worded by your browser's built-in model. It runs on your computer, so nothing is sent anywhere and there is no cost.</p>}
        {device === 'downloadable' && <><p>Your browser can word comments for free with its built-in AI. It downloads the model once (a few GB) and then runs it on your computer.</p><button onClick={turnOnDevice}>Turn on free on-device AI</button></>}
        {device === 'downloading' && <p>Downloading the on-device model{downloaded !== undefined ? `: ${Math.round(downloaded * 100)}%` : '…'} You can keep using the app.</p>}
        {device === 'unavailable' && <p className="muted">Your browser has built-in AI, but not on this device. It needs a computer with enough memory and free disk space. Built-in comments are used.</p>}
        {device === 'unsupported' && <p className="muted">For free AI wording, open this site in Chrome 148 or newer on a Windows, Mac, Linux or Chromebook Plus computer. Here, built-in comments are used.</p>}
      </div>}
      {hosted && <p>{status?.claude ? 'Comments use your Claude account and count toward your usage. Claude asks for permission the first time.' : 'Claude is not available in this view, so the coach uses built-in comments.'}</p>}
      <label><input type="checkbox" checked={data.settings.useClaude} onChange={(e) => { const v = e.target.checked; update((d) => ({ settings: { ...d.settings, useClaude: v } })); }} /> Use AI wording when available</label>
      <h3>System check</h3>
      <button onClick={systemCheck}>Run system check</button>
      {checking && <Waiting label={`Checking ${checking}…`} estimateMs={checking.includes('strongest') ? 20000 : 3000} />}
      <ul data-testid="checks">{checks.map((c) => <li key={c}>{c}</li>)}</ul>
      <h3>Your data</h3>
      <p className="muted">Stored in this browser only, and a browser can clear it, so export a backup now and then. {data.disagreements.length} disputed comments saved.</p>
      <div className="row"><button onClick={download}>Export backup</button>
        <label>Restore backup <input type="file" accept=".json" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          if (f.size > MAX_BACKUP_BYTES) return setMessage('That file is too large to be a backup from this app.');
          try { const d = validateBackup(JSON.parse(await f.text())); if (!d) throw new Error(); replace(d as Partial<Data>); setMessage('Backup restored.'); } catch { setMessage('That is not a backup from this app.'); }
        }} /></label></div>
      <p className="muted">Uses Stockfish.js and chessground (GPL-3.0), Maia-3 by the University of Toronto CSSLab (AGPL-3.0) through maia3-js (MIT), and chess.js (BSD). This app is free software under AGPL-3.0. <a href="https://github.com/imhasin/chess-coach" target="_blank" rel="noreferrer">Source code</a>.</p>
      {confirming ? <div className="row"><span>Delete all games and progress? This cannot be undone.</span><button onClick={() => { wipe(); setConfirming(false); }}>Yes, delete</button><button onClick={() => setConfirming(false)}>Cancel</button></div> : <button onClick={() => setConfirming(true)}>Delete all data</button>}
    </div>
  );
}

function EngineNow() {
  const [variant, setVariant] = useState<string>();
  useEffect(() => { chosenHumanVariant().then(setVariant); }, []);
  return <p className="muted">On this device: {strongInfo.engine ?? (wantsFullEngine() ? 'full Stockfish (loads when first needed)' : 'Stockfish lite')}; {strongInfo.human ?? (variant ? `Maia-3 ${variant.toUpperCase()} (loads when first needed)` : '…')}.</p>;
}

/** Voice coach: which voice, how fast, and a test button. */
function VoiceSettings() {
  const { data, update } = useStore();
  const [, redraw] = useState(0);
  useEffect(() => onVoices(() => redraw((x) => x + 1)), []);
  if (!canSpeak()) return <><h3>Voice coach</h3><p className="muted">This browser cannot speak. Chrome, Edge and Safari can.</p></>;
  const list = englishVoices();
  const set = (patch: Partial<typeof data.settings>) => update((d) => ({ settings: { ...d.settings, ...patch } }));
  const natural = list.some((v) => voiceScore(v) >= 35);
  const engine = data.settings.voiceEngine ?? defaultEngine();
  const st = naturalStatus();
  const test = 'Nice move! Knight to f3 develops a piece and controls the centre. Next, castle, so your king is safe.';
  return (
    <>
      <h3>Voice coach</h3>
      <label><input type="checkbox" checked={!!data.settings.voice} onChange={(e) => set({ voice: e.target.checked })} /> Read explanations aloud</label>
      {canSpeakNaturally() && (
        <fieldset className="engine-choice">
          <label><input type="radio" name="voice-engine" checked={engine === 'natural'} onChange={() => set({ voiceEngine: 'natural' })} /> Natural voice <span className="muted">(an AI speech model that runs on this device, downloaded once: about 325 MB on computers with a graphics card, where it is fast, or 90 MB otherwise)</span></label>
          <label><input type="radio" name="voice-engine" checked={engine === 'browser'} onChange={() => set({ voiceEngine: 'browser' })} /> Browser voice <span className="muted">(instant, but often robotic)</span></label>
        </fieldset>
      )}
      {engine === 'natural' && canSpeakNaturally() ? (
        <>
          <label>Voice <select value={data.settings.naturalVoice ?? 'af_heart'} onChange={(e) => set({ naturalVoice: e.target.value })}>
            {NATURAL_VOICES.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select></label>
          <p className="muted" role="status">
            {st.state === 'ready' ? `The natural voice is ready (running on the ${st.device === 'webgpu' ? 'graphics card' : 'processor, so long sentences can take a moment'}).`
              : st.state === 'loading' ? `Downloading the natural voice${st.total ? `: ${Math.round((100 * st.loaded) / st.total)}%` : '…'} Until it is ready, the browser voice speaks.`
              : st.state === 'failed' ? `The natural voice could not be loaded (${st.error}). The browser voice is used instead.`
              : data.settings.voice ? 'The natural voice downloads the first time it is needed.' : 'Turn on "Read explanations aloud" to use it.'}
          </p>
          {st.state !== 'ready' && st.state !== 'loading' && <button onClick={() => { if (!data.settings.voice) set({ voice: true }); prepareNaturalVoice(); }}>Download the natural voice now</button>}
        </>
      ) : (
        <label>Voice <select value={data.settings.voiceName ?? ''} onChange={(e) => set({ voiceName: e.target.value })}>
          <option value="">Most natural available{list[0] ? ` (${list[0].name})` : ''}</option>
          {list.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
        </select></label>
      )}
      <label>Speed <input type="range" min={0.8} max={1.4} step={0.05} value={data.settings.voiceRate ?? 1} onChange={(e) => set({ voiceRate: Number(e.target.value) })} /> {(data.settings.voiceRate ?? 1).toFixed(2)}×</label>
      <button onClick={() => speak(test)}>Test the voice</button>
      {engine === 'browser' && !natural && <p className="muted">Only basic browser voices were found. The natural voice above sounds far more human.</p>}
    </>
  );
}
