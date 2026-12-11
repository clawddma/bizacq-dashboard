// BizAcq · Plataforma de mandatos. API de solo lectura + ingesta por Cron. Sin secretos: no escribe en GitHub.
import { runIngestStep } from './ingest.js';

const SEC = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
};

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...SEC, ...extra } });
}

async function listings(env) {
  const { results } = await env.DB.prepare('SELECT payload FROM listings').all();
  const runs = await env.DB.prepare('SELECT task, status, started_at, seen, added, updated, protected, error FROM ingest_runs ORDER BY started_at DESC LIMIT 12').all();
  return { source: 'd1', count: results.length, listings: results.map(r => JSON.parse(r.payload)), ingest: runs.results };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'solo lectura' }, 405, { Allow: 'GET, HEAD' });
      try {
        if (url.pathname === '/api/health') {
          const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM listings').first();
          return json({ ok: true, service: 'bizacq-plataforma', listings: row.n });
        }
        if (url.pathname === '/api/listings') return json(await listings(env), 200, { 'Cache-Control': 'public, max-age=120' });
        if (url.pathname === '/api/ingest-runs') {
          const { results } = await env.DB.prepare('SELECT * FROM ingest_runs ORDER BY started_at DESC LIMIT 50').all();
          return json({ runs: results });
        }
        return json({ error: 'no encontrado' }, 404);
      } catch (e) {
        return json({ error: 'base no disponible' }, 503);
      }
    }
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SEC)) out.headers.set(k, v);
    return out;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runIngestStep(env).then(r => console.log(JSON.stringify({ ingest: r }))));
  },
};
