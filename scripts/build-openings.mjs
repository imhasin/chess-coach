// Turns the Lichess opening names (data/openings/*.tsv, CC0) into a compact JSON
// list of [eco, name, uci moves] used by the app. Fails on any malformed row.
import { readFileSync, writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';

const out = [];
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const rows = readFileSync(new URL(`../data/openings/${f}.tsv`, import.meta.url), 'utf8').trim().split('\n').slice(1);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    if (!/^[A-E]\d\d$/.test(eco) || !name || name.length > 120 || !pgn) throw new Error(`Bad row in ${f}.tsv: ${row}`);
    const g = new Chess();
    const uci = [];
    for (const san of pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/)) {
      const m = g.move(san);
      uci.push(m.from + m.to + (m.promotion ?? ''));
    }
    out.push([eco, name, uci.join(' ')]);
  }
}
writeFileSync(new URL('../src/data/openings.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`openings: ${out.length} named lines`);
