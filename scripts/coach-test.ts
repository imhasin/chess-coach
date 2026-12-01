// Milestone 0: writes up to 50 of your own mistake positions with the coach's comment, for you to rate.
// Usage: npm run coach-test -- games.pgn "YourName" 1200
// Rates the built-in comments. AI wording runs only in the browser, behind the same fact check.
import { readFileSync, writeFileSync } from 'node:fs';
import { splitPgn, gameFromPgn } from '../src/core/games';
import { analyseGame } from '../src/core/analysis';
import { templateComment, VERDICT_TITLE } from '../src/core/explain';
import { nodeEngine, nodeHuman } from './nodeEngines';

const [file, name, levelArg] = process.argv.slice(2);
if (!file || !name) { console.error('Usage: npm run coach-test -- games.pgn "YourName" 1200'); process.exit(1); }
const level = Number(levelArg) || 1200;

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
    const text = templateComment(m), source = 'built-in';
    rows.push(`## ${rows.length + 1}. ${m.moveSan} (${VERDICT_TITLE[m.verdict]})\n\nFEN: \`${m.fenBefore}\`\n\n> ${text}\n\nSource: ${source}\n\n- [ ] I agree\n- [ ] Contains an invented or wrong claim\n- Notes:\n`);
  }
}
writeFileSync('coach-test.md', `# Coach test: ${rows.length} positions at level ${level}\n\nPass: agree with at least 45 of 50, with no invented moves or threats.\n\n${rows.join('\n')}`);
console.log(`Wrote coach-test.md with ${rows.length} positions.`);
close(); process.exit(0);
