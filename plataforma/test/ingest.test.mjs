import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical, mandatesFor, parseRejiggHub, normalizeDealLedger, mergeObserved, tasksFor, derive } from '../src/ingest.js';

const NOW = '2026-12-11T10:00:00.000Z';
const hub = (list) => '<html><script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ props: { pageProps: { businesses: list } } }) + '<\/script></html>';

test('canonical deduplica www, barra final y esquema', () => {
  assert.equal(canonical('http://www.Rejigg.com/businesses/112631/'), 'https://rejigg.com/businesses/112631');
  assert.equal(canonical('javascript:alert(1)'), null);
});

test('Rejigg: SDE y EBITDA nunca se mezclan; se usa el rótulo publicado', () => {
  const rows = parseRejiggHub(hub([
    { id: 1, name: 'A', price_low: 2400000, revenue: 2550000, ebitda: 695000, sde: 890000, earnings_display: 'EBITDA', address_state: 'Florida' },
    { id: 2, name: 'B', price_low: 6000000, revenue: 9500000, ebitda: 1100000, sde: 1900000, earnings_display: 'SDE', address_state: 'Texas' },
    { id: 3, name: 'C', price_low: null, revenue: 100, ebitda: null, sde: null, earnings_display: null, address_state: 'Texas' },
    { id: 4, name: 'Vendida', state: 'SOLD', revenue: 1 },
  ]), NOW);
  assert.equal(rows.length, 3);
  assert.deepEqual([rows[0].flow_type, rows[0].flow_value, rows[0].multiple, rows[0].margin_pct], ['EBITDA', 695000, 3.45, 27.3]);
  assert.match(rows[0].other_earnings, /^SDE USD 890000/);
  assert.deepEqual([rows[1].flow_type, rows[1].flow_value, rows[1].state, rows[1].mandates[0]], ['SDE', 1900000, 'TX', 'sherry_5_25m']);
  assert.equal(rows[2].flow_type, null); assert.equal(rows[2].flow_value, null);
  assert.equal(rows[0].verification, 'auto');
});

test('Rejigg con estructura desconocida falla en voz alta', () => {
  assert.throws(() => parseRejiggHub('<html>sin datos</html>', NOW));
});

test('mandato automático por ventas publicadas', () => {
  assert.deepEqual(mandatesFor(4.99e6), ['sub_5m']);
  assert.deepEqual(mandatesFor(5e6), ['sherry_5_25m']);
  assert.deepEqual(mandatesFor(26e6), []);
  assert.deepEqual(mandatesFor(null), []);
});

test('flujo >= ventas se marca y no entra a medianas', () => {
  const d = derive(1e6, 1e5, 2e5);
  assert.equal(d.multiple, null); assert.equal(d.margin, null); assert.ok(d.flag);
});

test('DealLedger: solo TX/FL y el flujo queda como Cash Flow genérico', () => {
  assert.equal(normalizeDealLedger({ id: 'x', title: 'T', state: 'CA', url: 'https://a.com/l/1' }, NOW), null);
  const r = normalizeDealLedger({ id: 'y', title: 'T', state: 'TX', city: 'Austin', url: 'https://a.com/l/2', asking_price: 500000, revenue: 1000000, cash_flow: 200000 }, NOW);
  assert.equal(r.flow_type, 'Cash Flow'); assert.equal(r.austin, true); assert.equal(r.multiple, 2.5);
});

test('una ficha verificada nunca se sobrescribe; solo se anota la observación', () => {
  const verified = { origin: 'verified', payload: JSON.stringify({ id: 'v', flow_type: 'EBITDA', flow_value: 695000, tier: 'C', mandates: ['sherry_5_25m', 'sub_5m'] }) };
  const incoming = { portal: 'Rejigg', asking_price: 1, revenue: 2, flow_value: 3, flow_type: 'SDE' };
  const { action, payload } = mergeObserved(verified, incoming, NOW);
  assert.equal(action, 'protect');
  assert.equal(payload.flow_type, 'EBITDA'); assert.equal(payload.flow_value, 695000); assert.equal(payload.tier, 'C');
  assert.equal(payload.auto_observation.flow_type, 'SDE');
});

test('ficha automática: idempotente y con historial de cambios', () => {
  const first = { id: 'auto-1', portal: 'R', asking_price: 100, revenue: 1000, flow_value: 200, flow_type: 'SDE', first_seen_at: NOW, industry: 'X', austin: true };
  const existing = { origin: 'auto', payload: JSON.stringify(first) };
  assert.equal(mergeObserved(existing, { ...first, austin: false }, NOW).action, 'touch');
  const upd = mergeObserved(existing, { ...first, asking_price: 90 }, NOW);
  assert.equal(upd.action, 'update'); assert.equal(upd.payload.source_changes[0].fields.asking_price.before, 100);
  assert.equal(upd.payload.austin, true);
});

test('tareas del cron acotadas (cabe en el plan gratuito: 1 página por disparo)', () => {
  const t = tasksFor({ INGEST_REJIGG: '1', INGEST_DEALLEDGER: '0' });
  assert.equal(t.length, 3); assert.equal(t[0].austin, true);
  assert.equal(tasksFor({ INGEST_REJIGG: '0', INGEST_DEALLEDGER: '1' }).length, 1);
});
