import type { Engine, EngineLine, SearchOptions } from './types';

export interface UciTransport { send(cmd: string): void; onLine(cb: (line: string) => void): void }

export function parseInfo(line: string): (EngineLine & { multipv: number }) | null {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
  if (/ (lowerbound|upperbound) /.test(line)) return null;
  const num = (k: string) => { const m = line.match(new RegExp(` ${k} (-?\\d+)`)); return m ? Number(m[1]) : undefined; };
  const pv = line.slice(line.indexOf(' pv ') + 4).trim().split(/\s+/);
  const mate = num('score mate'), cp = num('score cp');
  return { move: pv[0], pv, mate, cp, depth: num('depth') ?? 0, multipv: num('multipv') ?? 1 };
}

/** Serialises searches over one UCI engine process or worker. */
export class UciEngine implements Engine {
  private queue: Promise<unknown> = Promise.resolve();
  private listener: (line: string) => void = () => {};
  private ready: Promise<void>;
  private cache = new Map<string, EngineLine[]>();

  constructor(private t: UciTransport) {
    t.onLine((l) => this.listener(l));
    this.ready = this.until('uci', 'uciok').then(() => this.until('isready', 'readyok'));
  }

  private until(cmd: string, token: string, each?: (l: string) => void, timeoutMs = 60000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Engine timed out waiting for ${token}`)), timeoutMs);
      this.listener = (l) => { each?.(l); if (l.startsWith(token)) { clearTimeout(timer); resolve(); } };
      this.t.send(cmd);
    });
  }

  analyse(fen: string, { depth = 14, multipv = 1, searchMoves }: SearchOptions = {}): Promise<EngineLine[]> {
    const key = `${fen}|${depth}|${multipv}|${searchMoves?.join(',') ?? ''}`;
    const job = this.queue.then(async () => {
      const hit = this.cache.get(key);
      if (hit) return hit;
      await this.ready;
      this.t.send(`setoption name MultiPV value ${multipv}`);
      this.t.send(`position fen ${fen}`);
      const found = new Map<number, EngineLine>();
      const restrict = searchMoves?.length ? ` searchmoves ${searchMoves.join(' ')}` : '';
      await this.until(`go depth ${depth}${restrict}`, 'bestmove', (l) => {
        const info = parseInfo(l);
        if (info) { const { multipv: idx, ...line } = info; found.set(idx, line); }
      });
      const lines = [...found.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
      this.cache.set(key, lines);
      if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value!);
      return lines;
    });
    this.queue = job.catch(() => {});
    return job;
  }
}
