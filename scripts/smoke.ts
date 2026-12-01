// Prints what the coach says about a few well-known positions, using the real engines.
import { Chess } from 'chess.js';
import { assessMove } from '../src/core/verdict';
import { templateComment, VERDICT_TITLE, factPacket, validateComment } from '../src/core/explain';
import { chooseBotMove } from '../src/core/bot';
import { nodeEngine, nodeHuman } from './nodeEngines';

const after = (s: string) => { const g = new Chess(); for (const m of s.split(' ').filter(Boolean)) g.move(m); return { fen: g.fen(), g, hist: s.split(' ').filter(Boolean) }; };
const cases: [string, string, string][] = [
  ['allows mate', 'e4 e5 Qh5 Nc6 Bc4', 'Nf6'],
  ['stops mate', 'e4 e5 Qh5 Nc6 Bc4', 'g6'],
  ['hangs knight to queen check', 'e4 e5 Nf3 Nc6 Nc3 Nf6 d3 d6', 'Nxe5'],
  ['misses mate', 'e4 e5 Bc4 Nc6 Qh5 Nf6', 'd3'],
  ['plays mate', 'e4 e5 Bc4 Nc6 Qh5 Nf6', 'Qxf7#'],
  ['hangs queen', 'e4 e5 Nf3 Nc6 d4 exd4', 'Qxd4'],
  ['loses bishop', 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 O-O', 'Bxf7+'],
  ['normal opening', 'e4 e5', 'Nf3'],
  ['early edge pawn', 'e4 e5', 'a3'],
];
const { engine, close } = nodeEngine();
const human = await nodeHuman();
for (const [name, moves, san] of cases) {
  const { fen, hist } = after(moves);
  const m = new Chess(fen).move(san);
  const t = Date.now();
  const a = await assessMove(engine, human, fen, m.from + m.to + (m.promotion ?? ''), { level: 1200, depth: 12, priorSan: hist });
  const c = templateComment(a);
  const v = validateComment(c, factPacket(a), fen);
  console.log(`\n## ${name}: ${san} [${VERDICT_TITLE[a.verdict]}] loss=${a.loss.toFixed(0)} pLevel=${a.pLevel.toFixed(2)} pTarget=${a.pTarget.toFixed(2)} ${Date.now() - t}ms`);
  console.log(c, '\n  concepts:', a.findings.map((f) => f.concept).join(','), '| line:', a.refutationSan.join(' '), v.ok ? '' : '| VALIDATOR: ' + v.problems);
}
const { fen } = after('e4 e5 Nf3');
console.log('\nbot:', await chooseBotMove(engine, human, fen, { level: 1200, weaknesses: ['hanging_piece'] }));
close(); process.exit(0);
