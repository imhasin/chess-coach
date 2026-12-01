// Milestone 0: writes up to 50 of your own mistake positions with the coach's comment, for you to rate.
// Usage: npm run coach-test -- games.pgn "YourName" 1200 [--claude]
import { readFileSync, writeFileSync } from 'node:fs';
import { splitPgn, gameFromPgn } from '../src/core/games';
import { analyseGame } from '../src/core/analysis';
import { factPacket, templateComment, validateComment, VERDICT_TITLE } from '../src/core/explain';
import { coachApi, configFromEnv } from '../server/coachApi';
import { createServer } from 'node:http';
import { nodeEngine, nodeHuman } from './nodeEngines';

const args = process.argv.slice(2).filter((a) => a !== '--claude');
const useClaude = process.argv.includes('--claude');
const [file, name, levelArg] = args;
if (!file || !name) { console.error('Usage: npm run coach-test -- games.pgn "YourName" 1200 [--claude]'); process.exit(1); }
const level = Number(levelArg) || 1200;
try { process.loadEnvFile(); } catch { /* no .env file */ }

let ask: ((packet: unknown) => Promise<string>) | undefined;
if (useClaude) {
  const cfg = configFromEnv();
  if (!cfg.apiKey) { console.error('Set ANTHROPIC_API_KEY in .env first.'); process.exit(1); }
  const api = coachApi(cfg);
  const server = createServer((q, s) => void api(q, s)).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/coach`;
  ask = async (packet) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'move', packet }) });
    const b: any = await r.json();
    if (!r.ok) throw new Error(b.error);
    return b.text;
  };
}

const games = splitPgn(readFileSync(file, 'utf8')).map((p) => gameFromPgn(p, [name])).filter((g) => !!g);
if (!games.length) { console.error(`No finished games found for "${name}".`); process.exit(1); }
const { engine, close } = nodeEngine();
const human = await nodeHuman();
const rows: string[] = [];
for (const [i, game] of games.entries()) {
  if (rows.length >= 50) break;
  console.log(`Game ${i + 1} of ${games.length} (${rows.length} positions so far)`);
  const report = await analyseGame(engine, human, game, { level });
  for (const m of report.mistakes) {
    if (rows.length >= 50) break;
    const packet = factPacket(m);
    let text = templateComment(m), source = 'built-in';
    if (ask) {
      try {
        const reply = await ask(packet);
        const v = validateComment(reply, packet, m.fenBefore);
        if (reply && v.ok) { text = reply; source = 'Claude'; } else source = `built-in; Claude rejected: ${v.problems.join(', ') || 'empty'}`;
      } catch (e) { source = `built-in; Claude error: ${(e as Error).message}`; }
    }
    rows.push(`## ${rows.length + 1}. ${m.moveSan} (${VERDICT_TITLE[m.verdict]})\n\nFEN: \`${m.fenBefore}\`\n\n> ${text}\n\nSource: ${source}\n\n- [ ] I agree\n- [ ] Contains an invented or wrong claim\n- Notes:\n`);
  }
}
writeFileSync('coach-test.md', `# Coach test: ${rows.length} positions at level ${level}\n\nPass: agree with at least 45 of 50, with no invented moves or threats.\n\n${rows.join('\n')}`);
console.log(`Wrote coach-test.md with ${rows.length} positions.`);
close(); process.exit(0);
