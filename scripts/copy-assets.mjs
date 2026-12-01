// Copies the engine and model files from node_modules into public/.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
mkdirSync('public/engine', { recursive: true });
mkdirSync('public/models', { recursive: true });
for (const f of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm', 'stockfish-19-single.js', 'stockfish-19-single.wasm']) copyFileSync(`node_modules/stockfish/bin/${f}`, `public/engine/${f}`);
// The hosting accepts neither .onnx files nor very large ones, so the model is stored as base64 text in parts.
const model = readFileSync('node_modules/maia3-js/models/maia3_5m.onnx');
const half = Math.ceil(model.length / 6) * 3;
writeFileSync('public/models/maia3_5m.part1.b64.txt', model.subarray(0, half).toString('base64'));
writeFileSync('public/models/maia3_5m.part2.b64.txt', model.subarray(half).toString('base64'));
