import type { IncomingMessage, ServerResponse } from 'node:http';
import { SYSTEM, REVIEW } from '../src/core/prompts';

export interface ApiConfig { apiKey?: string; moveModel: string; reviewModel: string; dailyLimit: number; baseUrl: string; hosts: string[] }

export const configFromEnv = (env = process.env): ApiConfig => ({
  apiKey: env.ANTHROPIC_API_KEY,
  moveModel: env.COACH_MOVE_MODEL || 'claude-haiku-5-5',
  reviewModel: env.COACH_REVIEW_MODEL || 'claude-sonnet-5-5',
  dailyLimit: Number(env.COACH_DAILY_LIMIT) || 500,
  baseUrl: env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
  // Hostnames this app may be opened under. Blocks other sites that point their domain at your computer.
  hosts: ['localhost', '127.0.0.1', '[::1]', ...(env.ALLOWED_HOSTS?.split(',').map((h) => h.trim()) ?? [])],
});

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

export function coachApi(cfg: ApiConfig) {
  let day = '', used = 0;
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    if (!req.url?.startsWith('/api/')) return false;
    if (req.url === '/api/status') { send(res, 200, { claude: !!cfg.apiKey, moveModel: cfg.moveModel, reviewModel: cfg.reviewModel }); return true; }
    if (req.url !== '/api/coach' || req.method !== 'POST') { send(res, 404, { error: 'Not found' }); return true; }
    // Only this app's own pages may spend your API credit.
    const origin = req.headers.origin;
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!cfg.hosts.includes(host) || (origin && new URL(origin).host !== req.headers.host) || !req.headers['content-type']?.startsWith('application/json')) {
      send(res, 403, { error: 'Forbidden' }); return true;
    }
    if (!cfg.apiKey) { send(res, 503, { error: 'No API key configured' }); return true; }
    const today = new Date().toISOString().slice(0, 10);
    if (today !== day) { day = today; used = 0; }
    if (used >= cfg.dailyLimit) { send(res, 429, { error: 'Daily coach limit reached' }); return true; }

    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 8000) { send(res, 413, { error: 'Too large' }); return true; } }
    let body: { kind?: string; packet?: unknown };
    try { body = JSON.parse(raw); } catch { send(res, 400, { error: 'Bad JSON' }); return true; }
    if (typeof body.packet !== 'object' || !body.packet) { send(res, 400, { error: 'Missing packet' }); return true; }
    used++;
    const review = body.kind === 'review';
    try {
      const r = await fetch(`${cfg.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: review ? cfg.reviewModel : cfg.moveModel,
          max_tokens: 2000,
          output_config: { effort: 'low' },
          system: review ? REVIEW : SYSTEM,
          messages: [{ role: 'user', content: JSON.stringify(body.packet) }],
        }),
        signal: AbortSignal.timeout(30000),
      });
      const data: any = await r.json();
      if (!r.ok) { console.error('Claude API error', r.status, data?.error?.message); send(res, 502, { error: data?.error?.message ?? 'Claude API error' }); return true; }
      const text = (data.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join(' ').trim();
      send(res, 200, { text, usage: data.usage });
    } catch (e) {
      send(res, 502, { error: e instanceof Error ? e.message : 'Request failed' });
    }
    return true;
  };
}
