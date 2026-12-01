import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Maia3 } from 'maia3-js';
import { UciEngine } from '../src/core/uciEngine';
import type { HumanModel } from '../src/core/types';

export function nodeEngine() {
  const p = spawn(process.execPath, ['node_modules/stockfish/bin/stockfish-19-lite-single.js'], { stdio: 'pipe' });
  const rl = createInterface({ input: p.stdout });
  const engine = new UciEngine({ send: (c) => p.stdin.write(c + '\n'), onLine: (cb) => rl.on('line', cb) });
  return { engine, close: () => p.kill() };
}

export async function nodeHuman(): Promise<HumanModel> {
  const maia = new Maia3({ variant: '5m' });
  await maia.load();
  return { predict: async (fen, selfElo) => (await maia.predict({ fen, selfElo, topK: 0 })).moves };
}
