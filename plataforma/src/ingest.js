// Ingesta automática de fuentes abiertas (sin usuario ni contraseña). Determinista, sin IA.
// Regla de oro: el tipo de flujo publicado (SDE, EBITDA, Cash Flow, Profits) se guarda tal cual; nunca se convierte ni se mezcla.

export const FLOW_TYPES = ['SDE', 'EBITDA', 'Cash Flow', 'Profits'];
const UA = 'BizAcq-Plataforma/1.0 (+https://bizacq-plataforma.clawddma.workers.dev; lectura publica diaria)';

export function canonical(url) {
  try {
    const u = new URL(String(url || '').trim());
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return 'https://' + host + u.pathname.replace(/\/+$/, '') + u.search;
  } catch { return null; }
}

export function num(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function mandatesFor(revenue) {
  // Regla objetiva sobre la cifra publicada; la ficha queda como «automática, sin verificar».
  if (revenue === null) return [];
  if (revenue >= 5e6 && revenue <= 25e6) return ['sherry_5_25m'];
  if (revenue < 5e6) return ['sub_5m'];
  return [];
}

export function derive(price, revenue, flow) {
  let multiple = price && flow ? Math.round(price / flow * 100) / 100 : null;
  let margin = flow && revenue ? Math.round(flow / revenue * 1000) / 10 : null;
  let flag = null;
  if (flow && revenue && flow >= revenue) { flag = 'Flujo publicado ≥ ventas: dato mal capturado; excluido de medianas.'; multiple = margin = null; }
  return { multiple, margin, flag };
}

export function nextData(html) {
  const start = html.indexOf('<script id="__NEXT_DATA__"');
  if (start < 0) return null;
  const open = html.indexOf('>', start) + 1;
  const end = html.indexOf('<\/script>', open);
  try { return JSON.parse(html.slice(open, end)); } catch { return null; }
}

const STATE_CODES = { Texas: 'TX', Florida: 'FL' };

export function normalizeRejigg(b, now, { austin = false } = {}) {
  const display = String(b.earnings_display || '').toUpperCase();
  const flowType = display === 'SDE' ? 'SDE' : display === 'EBITDA' ? 'EBITDA' : null;
  const flow = flowType ? num(b[flowType.toLowerCase()]) : null;
  const other = flowType === 'SDE' ? num(b.ebitda) : flowType === 'EBITDA' ? num(b.sde) : null;
  const price = num(b.price_low), revenue = num(b.revenue);
  const url = 'https://www.rejigg.com/businesses/' + encodeURIComponent(String(b.id));
  if (!b.id || !b.name) return null;
  const { multiple, margin, flag } = derive(price, revenue, flow);
  return {
    id: 'auto-rejigg-' + b.id, title: String(b.name).slice(0, 300), url, portal: 'Rejigg (vista pública)', broker: null,
    state: STATE_CODES[b.address_state] || null, city: b.address_city || null, austin, sector: null,
    asking_price: price, revenue, revenue_period: null, flow_value: flow, flow_type: flow ? flowType : null,
    flow_label_raw: flowType ? 'Rejigg earnings_display=' + flowType : null,
    other_earnings: other ? (flowType === 'SDE' ? 'EBITDA' : 'SDE') + ' USD ' + other + ' (también publicado; no se mezcla)' : null,
    multiple, margin_pct: margin, tier: null, score: null, score_detail: null, ai_score: null, ai_levers_cost: null, ai_levers_sales: null,
    alerts: [], data_flag: flag, teaser: b.description ? String(b.description).slice(0, 600) : null, notes: null,
    capture_method: 'Cron Cloudflare · página pública de Rejigg (__NEXT_DATA__)', http_status: 200,
    mandates: mandatesFor(revenue), relevo_ids: {}, verification: 'auto', verified_on: null, status: 'active', status_note: null,
    pipeline_status: null, industry: 'Otros / sin categoría', pre_dd: { status: 'pending', label: 'Pendiente CIM, estados financieros y add-backs — no habilitado para oferta' },
    first_seen_at: now, last_seen_at: now,
  };
}

export function parseRejiggHub(html, now, opts = {}) {
  const data = nextData(html);
  const list = data?.props?.pageProps?.businesses;
  if (!Array.isArray(list)) throw new Error('Rejigg: estructura no reconocida');
  return list.filter(b => b && b.state !== 'SOLD').map(b => normalizeRejigg(b, now, opts)).filter(Boolean);
}

export function normalizeDealLedger(r, now) {
  const state = String(r.state || '').trim().toUpperCase();
  if (!['TX', 'FL'].includes(state) || !r.id || !r.title) return null;
  const url = canonical(r.url);
  if (!url) return null;
  const price = num(r.asking_price), revenue = num(r.revenue), flow = num(r.cash_flow);
  const { multiple, margin, flag } = derive(price, revenue, flow);
  return {
    id: 'auto-dl-' + r.id, title: String(r.title).slice(0, 300), url: r.url, portal: 'DealLedger (feed abierto)', broker: r.broker_name || null,
    state, city: r.city || null, austin: /\baustin\b/i.test(String(r.city || '')), sector: r.vertical || null,
    asking_price: price, revenue, revenue_period: null, flow_value: flow, flow_type: flow ? 'Cash Flow' : null,
    flow_label_raw: flow ? 'DealLedger cash_flow (el feed no distingue SDE/EBITDA)' : null, other_earnings: null,
    multiple, margin_pct: margin, tier: null, score: null, score_detail: null, ai_score: null, ai_levers_cost: null, ai_levers_sales: null,
    alerts: [], data_flag: flag, teaser: null, notes: null, capture_method: 'Cron Cloudflare · feed público DealLedger', http_status: null,
    mandates: mandatesFor(revenue), relevo_ids: {}, verification: 'auto', verified_on: null, status: 'active', status_note: null,
    pipeline_status: null, industry: 'Otros / sin categoría', pre_dd: { status: 'pending', label: 'Pendiente CIM, estados financieros y add-backs — no habilitado para oferta' },
    first_seen_at: now, last_seen_at: now,
  };
}

// Fusión: una ficha verificada o de la base NUNCA se sobrescribe; solo se anota la observación automática.
export function mergeObserved(existing, incoming, now) {
  if (!existing) return { action: 'insert', payload: incoming };
  if (existing.origin !== 'auto') {
    const p = JSON.parse(existing.payload);
    p.auto_observation = { at: now, portal: incoming.portal, asking_price: incoming.asking_price, revenue: incoming.revenue,
      flow_value: incoming.flow_value, flow_type: incoming.flow_type };
    return { action: 'protect', payload: p };
  }
  const p = JSON.parse(existing.payload);
  const keep = { id: p.id, first_seen_at: p.first_seen_at || now, industry: p.industry };
  const changes = ['asking_price', 'revenue', 'flow_value', 'flow_type'].filter(k => p[k] !== incoming[k]);
  const merged = { ...incoming, ...keep, austin: Boolean(p.austin || incoming.austin), last_seen_at: now };
  if (changes.length) merged.source_changes = [{ at: now, fields: Object.fromEntries(changes.map(k => [k, { before: p[k] ?? null, after: incoming[k] ?? null }])) }, ...(p.source_changes || [])].slice(0, 20);
  else if (p.source_changes) merged.source_changes = p.source_changes;
  return { action: changes.length ? 'update' : 'touch', payload: merged };
}

export function tasksFor(env) {
  const t = [];
  if (env.INGEST_REJIGG !== '0') {
    t.push({ key: 'rejigg:texas/austin:1', url: 'https://www.rejigg.com/for-sale/texas/austin', kind: 'rejigg', austin: true });
    // El hub público entrega las 50 fichas más recientes por estado (el parámetro ?page no pagina: verificado 11-dic-2026).
    for (const st of ['texas', 'florida']) t.push({ key: 'rejigg:' + st, url: 'https://www.rejigg.com/for-sale/' + st, kind: 'rejigg' });
  }
  if (env.INGEST_DEALLEDGER === '1') t.push({ key: 'dealledger:feed', url: 'https://raw.githubusercontent.com/jeffsosville/dealledger/main/data/public/listings.json', kind: 'dealledger' });
  return t;
}

async function upsertAll(db, rows, now) {
  const stats = { seen: rows.length, added: 0, updated: 0, protected: 0 };
  const seen = new Set();
  for (const row of rows) {
    const key = canonical(row.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const existing = await db.prepare("SELECT id, origin, payload FROM listings WHERE url_key = ? ORDER BY CASE origin WHEN 'verified' THEN 0 WHEN 'base' THEN 1 ELSE 2 END LIMIT 1").bind(key).first();
    const { action, payload } = mergeObserved(existing, row, now);
    if (action === 'insert') {
      await db.prepare('INSERT INTO listings (id,url_key,origin,state,flow_type,status,mandates,payload,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(payload.id, key, 'auto', payload.state, payload.flow_type, payload.status, JSON.stringify(payload.mandates), JSON.stringify(payload), now).run();
      stats.added++;
    } else {
      await db.prepare('UPDATE listings SET payload = ?, updated_at = ?, flow_type = COALESCE(?, flow_type) WHERE id = ?')
        .bind(JSON.stringify(payload), now, existing.origin === 'auto' ? payload.flow_type : null, existing.id).run();
      if (action === 'protect') stats.protected++; else if (action === 'update') stats.updated++;
    }
  }
  return stats;
}

export async function runIngestStep(env, fetcher = fetch, now = new Date().toISOString()) {
  const day = now.slice(0, 10);
  const tasks = tasksFor(env);
  const state = await env.DB.prepare("SELECT v FROM ingest_state WHERE k = 'cursor'").first();
  let cursor = state ? JSON.parse(state.v) : { day, index: 0 };
  if (cursor.day !== day) cursor = { day, index: 0 };
  if (cursor.index >= tasks.length) return { status: 'done_for_today' };
  const task = tasks[cursor.index];
  const run = { id: crypto.randomUUID(), started_at: now, task: task.key };
  let result;
  try {
    const res = await fetcher(task.url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/json' }, cf: { cacheTtl: 0 } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    let rows;
    if (task.kind === 'rejigg') rows = parseRejiggHub(await res.text(), now, { austin: Boolean(task.austin) });
    else rows = (await res.json()).map(r => normalizeDealLedger(r, now)).filter(Boolean);
    result = { status: 'success', ...(await upsertAll(env.DB, rows, now)) };
  } catch (e) {
    result = { status: 'error', error: String(e && e.message || e).slice(0, 200) };
  }
  await env.DB.prepare('INSERT INTO ingest_runs (id,started_at,finished_at,task,status,seen,added,updated,protected,error) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(run.id, now, new Date().toISOString(), task.key, result.status, result.seen || 0, result.added || 0, result.updated || 0, result.protected || 0, result.error || null).run();
  cursor.index++;
  await env.DB.prepare("INSERT INTO ingest_state (k, v) VALUES ('cursor', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(cursor)).run();
  return { task: task.key, ...result };
}
