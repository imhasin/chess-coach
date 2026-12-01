// Serves the built app and the coach API. Listens on this computer only by default.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { coachApi, configFromEnv } from './coachApi';

try { process.loadEnvFile(); } catch { /* no .env file */ }
const root = resolve('dist');
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.onnx': 'application/octet-stream', '.svg': 'image/svg+xml' };
const api = coachApi(configFromEnv());
const port = Number(process.env.PORT) || 4173;

createServer(async (req, res) => {
  if (await api(req, res)) return;
  let path: string;
  try { path = normalize(join(root, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname))); } catch { res.writeHead(400).end(); return; }
  if (path !== root && !path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  if (!existsSync(path) || statSync(path).isDirectory()) path = join(root, 'index.html');
  res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' });
  createReadStream(path).pipe(res);
}).listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Chess coach running at http://localhost:${port}`));
