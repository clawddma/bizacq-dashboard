'use strict';
(function () {
  const MANDATE_KEYS = { all: null, sherry: 'sherry_5_25m', sub5m: 'sub_5m' };
  const FLOW_ORDER = ['EBITDA', 'SDE', 'Cash Flow', 'Profits'];
  const FLOW_CLS = { EBITDA: 'EBITDA', SDE: 'SDE', 'Cash Flow': 'CF', Profits: 'Profits' };
  const FLOW_COLOR = { EBITDA: '#1f6f5c', SDE: '#446cb3', 'Cash Flow': '#b7860b', Profits: '#8a8f8d' };
  const STATUS_LABEL = { active: 'Activa', dead: 'Ficha retirada', category_page: 'Página de categoría', under_offer: 'En oferta (Sale Pending)', discarded: 'Descartada' };
  const PAGE = 60;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf1 = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const nf0 = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
  function usd(v) {
    if (v === null || v === undefined) return '<span class="na">n. d.</span>';
    if (v >= 1e6) return '$' + nf1.format(v / 1e6) + 'M';
    if (v >= 1e3) return '$' + nf0.format(v / 1e3) + 'K';
    return '$' + nf0.format(v);
  }
  const usdPlain = v => (v === null || v === undefined) ? 'n. d.' : usd(v);
  const mult = v => v === null || v === undefined ? '<span class="na">n. d.</span>' : nf1.format(v) + '×';
  const pct = v => v === null || v === undefined ? '<span class="na">n. d.</span>' : nf1.format(v) + ' %';
  const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const quant = (a, q) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * q; const lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };

  let DATA = [], META = {}, shown = PAGE;
  const F = { mandate: 'all', loc: '', flow: '', tier: [], ind: '', rmin: '', rmax: '', mmax: '', gmin: '', ia: '', predd: '', smin: '', ver: '', q: '', sort: 'rank' };
  const DEFAULTS = JSON.stringify(F);

  function readURL() {
    const p = new URLSearchParams(location.search);
    const m = p.get('mandate'); if (m && m in MANDATE_KEYS) F.mandate = m;
    for (const k of ['loc', 'flow', 'ind', 'rmin', 'rmax', 'mmax', 'gmin', 'ia', 'predd', 'smin', 'ver', 'q', 'sort']) if (p.get(k) !== null) F[k] = p.get(k);
    if (p.get('tier')) F.tier = p.get('tier').split(',').filter(t => ['A', 'B', 'C'].includes(t));
  }
  function writeURL() {
    const p = new URLSearchParams();
    if (F.mandate !== 'all') p.set('mandate', F.mandate);
    for (const k of ['loc', 'flow', 'ind', 'rmin', 'rmax', 'mmax', 'gmin', 'ia', 'predd', 'smin', 'ver', 'q']) if (F[k] !== '') p.set(k, F[k]);
    if (F.tier.length) p.set('tier', F.tier.join(','));
    if (F.sort !== 'rank') p.set('sort', F.sort);
    const qs = p.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
  }

  const iaHigh = d => (d.ai_score !== null && d.ai_score !== undefined && d.ai_score >= 4) || ((d.pre_dd?.score_parts?.p3_palancas_ia_25 ?? -1) >= 18);
  const hasLevers = d => Boolean(d.ai_levers_cost || d.ai_levers_sales || d.pre_dd?.ai_levers);
  const preScore = d => d.pre_dd?.score_0_100 ?? null;
  function inLoc(d, loc) {
    if (!loc) return true;
    if (loc === 'tx') return d.state === 'TX';
    if (loc === 'fl') return d.state === 'FL';
    if (loc === 'austin') return d.state === 'TX' && d.austin;
    return d.state !== 'TX' && d.state !== 'FL';
  }
  const n = v => v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v);

  function baseFilter(d, skip = {}) {
    if (!skip.mandate && F.mandate !== 'all' && !d.mandates.includes(MANDATE_KEYS[F.mandate])) return false;
    if (F.ver === 'today') { if (d.verification !== 'verified') return false; }
    else if (F.ver !== 'all' && d.status !== 'active') return false;
    if (F.ver === '' && d.verification === 'auto') return false;
    if (F.ver === 'auto' && d.verification !== 'auto') return false;
    if (!inLoc(d, F.loc)) return false;
    if (F.flow && d.flow_type !== F.flow) return false;
    if (F.tier.length && !F.tier.includes(d.tier)) return false;
    if (!skip.ind && F.ind && d.industry !== F.ind) return false;
    const rmin = n(F.rmin), rmax = n(F.rmax), mmax = n(F.mmax), gmin = n(F.gmin), smin = n(F.smin);
    if (rmin !== null && !(d.revenue !== null && d.revenue >= rmin * 1e6)) return false;
    if (rmax !== null && !(d.revenue !== null && d.revenue <= rmax * 1e6)) return false;
    if (mmax !== null && !(d.multiple !== null && d.multiple <= mmax)) return false;
    if (gmin !== null && !(d.margin_pct !== null && d.margin_pct >= gmin)) return false;
    if (smin !== null && smin > 0 && !((preScore(d) ?? -1) >= smin)) return false;
    if (F.ia === 'doc' && !hasLevers(d)) return false;
    if (F.ia === 'alto' && !iaHigh(d)) return false;
    if (F.predd && (d.pre_dd?.status || 'pending') !== F.predd) return false;
    if (F.q) {
      const hay = [d.title, d.city, d.broker, d.portal, d.sector, d.industry, d.state].join(' ').toLowerCase();
      if (!F.q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w))) return false;
    }
    return true;
  }

  function rankKey(d) {
    const tierPts = { A: 3, B: 2, C: 1 }[d.tier] || 0;
    return [d.pre_dd?.status === 'public_pre_dd' ? 1 : 0, preScore(d) ?? -1, d.verification === 'verified' ? 1 : 0, tierPts, d.score ?? -1, d.revenue ?? -1];
  }
  function sorter(key) {
    if (key === 'rank') return (a, b) => { const x = rankKey(a), y = rankKey(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
    if (key === 'title') return (a, b) => String(a.title).localeCompare(String(b.title), 'es');
    if (key === 'multiple_asc') return (a, b) => (a.multiple ?? Infinity) - (b.multiple ?? Infinity);
    return (a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity);
  }

  function syncControls() {
    $$('.mandate').forEach(b => b.setAttribute('aria-selected', String(b.dataset.m === F.mandate)));
    $$('.chips').forEach(g => {
      const f = g.dataset.f;
      $$('button', g).forEach(b => b.setAttribute('aria-pressed', String(f === 'tier' ? F.tier.includes(b.dataset.v) : F[f] === b.dataset.v)));
    });
    $('#f-ind').value = F.ind; $('#f-rmin').value = F.rmin; $('#f-rmax').value = F.rmax; $('#f-mmax').value = F.mmax; $('#f-gmin').value = F.gmin;
    $('#f-ia').value = F.ia; $('#f-predd').value = F.predd; $('#f-smin').value = F.smin; $('#f-ver').value = F.ver; $('#f-q').value = F.q; $('#sort').value = F.sort;
    $$('th[data-s]').forEach(th => th.classList.toggle('on', th.dataset.s === F.sort));
  }

  function activeChips() {
    const L = { loc: { tx: 'Texas', fl: 'Florida', austin: 'Austin', otros: 'Otros estados' }, ia: { doc: 'Palancas IA documentadas', alto: 'Puntaje IA alto' },
      predd: { public_pre_dd: 'Pre-DD pública', pending: 'Pre-DD pendiente' }, ver: { today: 'Solo verificadas 11-dic', auto: 'Solo nuevas automáticas', all: 'Incluye automáticas e inactivas' } };
    const out = [];
    if (F.loc) out.push(L.loc[F.loc]); if (F.flow) out.push('Flujo: ' + F.flow); if (F.tier.length) out.push('Tier ' + F.tier.join('/'));
    if (F.ind) out.push(F.ind); if (F.rmin) out.push('Ventas ≥ ' + F.rmin + ' M'); if (F.rmax) out.push('Ventas ≤ ' + F.rmax + ' M');
    if (F.mmax) out.push('Múltiplo ≤ ' + F.mmax + '×'); if (F.gmin) out.push('Margen ≥ ' + F.gmin + ' %'); if (F.ia) out.push(L.ia[F.ia]);
    if (F.predd) out.push(L.predd[F.predd]); if (F.smin) out.push('Score pre-DD ≥ ' + F.smin); if (F.ver) out.push(L.ver[F.ver]); if (F.q) out.push('«' + F.q + '»');
    $('#activeChips').innerHTML = out.length ? out.map(t => '<span>' + esc(t) + '</span>').join('') : 'Sin filtros adicionales';
    $('#nActive').textContent = out.length ? '(' + out.length + ')' : '';
  }

  function kpis(rows) {
    const active = rows;
    const tierA = active.filter(d => d.tier === 'A').length;
    const withTier = active.filter(d => d.tier).length;
    const revs = active.filter(d => d.revenue !== null && !d.data_flag).map(d => d.revenue);
    const byFlow = (field) => FLOW_ORDER.map(f => {
      const v = active.filter(d => d.flow_type === f && d[field] !== null && d[field] !== undefined && !d.data_flag).map(d => d[field]);
      return { f, n: v.length, m: median(v) };
    }).filter(x => x.n > 0);
    const ver = active.filter(d => d.verification === 'verified').length;
    const split = (arr, fmt) => arr.length ? '<div class="split">' + arr.map(x => '<div><span><i class="shape s-' + FLOW_CLS[x.f] + '"></i> ' + esc(x.f) + ' <span class="na">n=' + x.n + '</span></span><b>' + fmt(x.m) + '</b></div>').join('') + '</div>' : '<div class="split"><span class="na">Sin datos en la vista</span></div>';
    const mandateTotal = DATA.filter(d => baseFilter(d, { mandate: false }) || true).length;
    $('#kpis').innerHTML = [
      '<div class="kpi"><div class="l">Oportunidades en la vista</div><div class="v" data-kpi="total">' + nf0.format(active.length) + '</div><div class="c">' + nf0.format(ver) + ' verificadas el 11-dic-2026</div></div>',
      '<div class="kpi"><div class="l">Tier A destacadas</div><div class="v" data-kpi="tierA">' + nf0.format(tierA) + '</div><div class="c">' + (withTier ? 'de ' + withTier + ' con tier (rúbrica Sherry)' : 'El tier aplica al frente Sherry') + '</div></div>',
      '<div class="kpi"><div class="l">Ventas medianas</div><div class="v">' + usd(median(revs)) + '</div><div class="c">' + (revs.length ? 'Rango intercuartil ' + usdPlain(quant(revs, .25)) + '–' + usdPlain(quant(revs, .75)) + ' · n=' + revs.length : 'Sin ventas publicadas') + '</div></div>',
      '<div class="kpi"><div class="l">Múltiplo mediano por flujo</div>' + split(byFlow('multiple'), v => nf1.format(v) + '×') + '<div class="c">Precio ÷ flujo; cada tipo por separado</div></div>',
      '<div class="kpi"><div class="l">Margen mediano por flujo</div>' + split(byFlow('margin_pct'), v => nf1.format(v) + ' %') + '<div class="c">Flujo ÷ ventas; sin mezclar tipos</div></div>',
      '<div class="kpi"><div class="l">% verificadas hoy</div><div class="v" data-kpi="pctver">' + (active.length ? nf1.format(ver / active.length * 100) + ' %' : 'n. d.') + '</div><div class="c">' + (META.verified_on ? 'Corte 11-dic-2026, 11:15 a. m. hora Bogotá' : '') + '</div></div>',
    ].join('');
    void mandateTotal;
    const ebit = byFlow('multiple').find(x => x.f === 'EBITDA'), sde = byFlow('multiple').find(x => x.f === 'SDE');
    const predd = active.filter(d => d.pre_dd?.status === 'public_pre_dd').length;
    let txt = '💡 ' + nf0.format(active.length) + ' oportunidades en esta vista';
    if (tierA) txt += ', ' + tierA + ' en Tier A';
    if (predd) txt += ' y ' + predd + ' con pre-due diligence pública lista';
    txt += '.';
    if (ebit && sde) txt += ' El múltiplo mediano sobre EBITDA es ' + nf1.format(ebit.m) + '× (n=' + ebit.n + ') y sobre SDE ' + nf1.format(sde.m) + '× (n=' + sde.n + '): son bases distintas y no se comparan entre sí.';
    txt += ' Ninguna está habilitada para oferta sin CIM, estados financieros y add-backs.';
    $('#insight').textContent = txt;
  }

  function scatter(rows) {
    const W = 760, H = 360, m = { l: 48, r: 16, t: 12, b: 40 };
    const pts = rows.filter(d => d.multiple !== null && d.margin_pct !== null && d.flow_type && !d.data_flag);
    const XMAX = 12, YMAX = 60;
    const inside = pts.filter(d => d.multiple <= XMAX && d.margin_pct <= YMAX);
    const out = pts.length - inside.length;
    const x = v => m.l + v / XMAX * (W - m.l - m.r), y = v => H - m.b - v / YMAX * (H - m.t - m.b);
    let g = '';
    for (let v = 0; v <= XMAX; v += 2) g += '<line x1="' + x(v) + '" x2="' + x(v) + '" y1="' + m.t + '" y2="' + (H - m.b) + '" stroke="#e3e9e7"/><text x="' + x(v) + '" y="' + (H - m.b + 16) + '" font-size="10" text-anchor="middle" fill="#607d76">' + v + '×</text>';
    for (let v = 0; v <= YMAX; v += 10) g += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#e3e9e7"/><text x="' + (m.l - 6) + '" y="' + (y(v) + 3) + '" font-size="10" text-anchor="end" fill="#607d76">' + v + ' %</text>';
    g += '<text x="' + ((W + m.l) / 2) + '" y="' + (H - 6) + '" font-size="11" text-anchor="middle" fill="#607d76">Múltiplo (precio ÷ flujo publicado)</text>';
    g += '<text transform="translate(12 ' + ((H - m.b + m.t) / 2) + ') rotate(-90)" font-size="11" text-anchor="middle" fill="#607d76">Margen (flujo ÷ ventas)</text>';
    const shape = (d) => {
      const cx = x(d.multiple), cy = y(d.margin_pct), c = FLOW_COLOR[d.flow_type], r = d.tier === 'A' ? 7 : 5.5;
      const ring = d.tier === 'A' ? ' stroke="#17241f" stroke-width="1.8"' : ' stroke="#fff" stroke-width="1"';
      const attrs = ' class="pt" data-id="' + esc(d.id) + '" fill="' + c + '" fill-opacity="' + (d.verification === 'verified' ? '.95' : '.45') + '"' + ring;
      if (d.flow_type === 'SDE') return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '"' + attrs + '/>';
      if (d.flow_type === 'EBITDA') return '<rect x="' + (cx - r) + '" y="' + (cy - r) + '" width="' + 2 * r + '" height="' + 2 * r + '"' + attrs + '/>';
      if (d.flow_type === 'Cash Flow') return '<path d="M' + cx + ' ' + (cy - r - 1) + 'L' + (cx + r + 1) + ' ' + (cy + r) + 'L' + (cx - r - 1) + ' ' + (cy + r) + 'Z"' + attrs + '/>';
      return '<path d="M' + cx + ' ' + (cy - r - 1) + 'L' + (cx + r + 1) + ' ' + cy + 'L' + cx + ' ' + (cy + r + 1) + 'L' + (cx - r - 1) + ' ' + cy + 'Z"' + attrs + '/>';
    };
    const order = [...inside].sort((a, b) => (a.verification === 'verified') - (b.verification === 'verified'));
    $('#scatter').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Dispersión de múltiplo contra margen">' + g + order.map(shape).join('') + '</svg>';
    $('#legend').innerHTML = FLOW_ORDER.map(f => '<span><i class="shape s-' + FLOW_CLS[f] + '"></i>' + f + '</span>').join('') + '<span>Borde oscuro = Tier A · opaco = verificada 11-dic</span>';
    $('#scatterNote').textContent = inside.length + ' fichas con precio, ventas y flujo publicados' + (out ? ' · ' + out + ' fuera de escala (múltiplo > 12× o margen > 60 %)' : '') + ' · ' + (rows.length - pts.length) + ' sin datos suficientes o con cifras anómalas.';
  }

  function bars(rows) {
    const all = DATA.filter(d => baseFilter(d, { ind: true }));
    const c = {}; all.forEach(d => { c[d.industry] = (c[d.industry] || 0) + 1; });
    const list = Object.entries(c).sort((a, b) => b[1] - a[1]);
    const max = list.length ? list[0][1] : 1;
    $('#bars').innerHTML = '<div class="bars">' + list.map(([k, v]) => '<button class="bar" type="button" data-ind="' + esc(k) + '" aria-pressed="' + (F.ind === k) + '"><span class="t" title="' + esc(k) + '">' + esc(k) + '</span><span class="track"><span class="fill" style="width:' + (v / max * 100).toFixed(1) + '%"></span></span><span class="n">' + v + '</span></button>').join('') + '</div>';
    $('#barsNote').textContent = F.ind ? 'Filtrando por «' + F.ind + '». Clic de nuevo para quitar.' : 'Industrias agrupadas por reglas fijas sobre el sector publicado.';
    void rows;
  }

  function pills(d) {
    let h = '';
    if (d.mandates.includes('sherry_5_25m')) h += '<span class="pill p-sherry">Sherry 5–25 M</span>';
    if (d.mandates.includes('sub_5m')) h += '<span class="pill p-sub5m">&lt; 5 M</span>';
    return h || '<span class="na">—</span>';
  }
  function tierScore(d) {
    let h = '';
    if (d.tier) h += '<span class="pill p-tier-' + d.tier + '">Tier ' + d.tier + '</span>';
    if (preScore(d) !== null) h += '<span class="pill p-predd" title="Score pre-DD 0–100 (rúbrica top 16)">' + nf1.format(preScore(d)) + '</span>';
    else if (d.score !== null && d.score !== undefined) h += '<span class="pill p-flow" title="Score preliminar del frente &lt; 5 M (0–100)">' + d.score + ' frente</span>';
    return h || '<span class="na">—</span>';
  }
  function statusPill(d) {
    if (d.status !== 'active') return '<span class="pill p-dead">' + esc(STATUS_LABEL[d.status] || d.status) + '</span>';
    if (d.verification === 'verified') return '<span class="pill p-ver">Verificada 11-dic</span>';
    if (d.verification === 'auto') return '<span class="pill p-auto">Automática</span>';
    return '<span class="pill p-base">Base Radar</span>';
  }
  const flowCell = d => d.flow_value === null ? '<span class="na">n. d.</span>' : '<span class="flowv">' + usd(d.flow_value) + '</span> <span class="pill p-flow"><i class="shape s-' + FLOW_CLS[d.flow_type] + '"></i>' + esc(d.flow_type) + '</span>';

  function table(rows) {
    const sorted = [...rows].sort(sorter(F.sort));
    const page = sorted.slice(0, shown);
    $('#rows').innerHTML = page.length ? page.map(d => '<tr data-id="' + esc(d.id) + '" tabindex="0">' +
      '<td class="c-title"><div class="t-title">' + esc(d.title) + '</div><div class="t-meta">' + esc([d.state, d.city].filter(Boolean).join(' · ') || 'Ubicación n. d.') + ' · ' + esc(d.industry) + '</div></td>' +
      '<td data-l="Mandato">' + pills(d) + '</td><td data-l="Tier · Score">' + tierScore(d) + '</td>' +
      '<td class="r" data-l="Ventas">' + usd(d.revenue) + '</td><td class="r" data-l="Flujo">' + flowCell(d) + '</td>' +
      '<td class="r" data-l="Múltiplo">' + mult(d.multiple) + '</td><td class="r" data-l="Margen">' + pct(d.margin_pct) + '</td>' +
      '<td class="r" data-l="Precio">' + usd(d.asking_price) + '</td><td data-l="Estado">' + statusPill(d) + (d.data_flag ? '<span class="pill p-warn" title="' + esc(d.data_flag) + '">Revisar cifras</span>' : '') + '</td></tr>').join('')
      : '<tr><td colspan="9" class="empty">Ninguna oportunidad cumple estos filtros. Use «Limpiar filtros».</td></tr>';
    $('#more').hidden = sorted.length <= shown;
    $('#more').textContent = 'Ver más (' + (sorted.length - shown) + ' restantes)';
    $('#listTitle').textContent = 'Oportunidades · ' + nf0.format(sorted.length);
  }

  function counts() {
    for (const k of Object.keys(MANDATE_KEYS)) {
      const save = F.mandate; F.mandate = k;
      const c = DATA.filter(d => baseFilter(d)).length; F.mandate = save;
      $('[data-count="' + k + '"]').textContent = nf0.format(c);
    }
  }

  function render() {
    syncControls(); activeChips(); writeURL();
    const rows = DATA.filter(d => baseFilter(d));
    counts(); kpis(rows); scatter(rows); bars(rows); table(rows);
  }

  // ── Detalle ──
  function li(arr) { return arr && arr.length ? '<ul>' + arr.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '<p class="na">Sin datos publicados.</p>'; }
  function kv(pairs) { const p = pairs.filter(([, v]) => v !== null && v !== undefined && v !== ''); return p.length ? '<dl class="kv">' + p.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' : '<p class="na">Sin datos publicados.</p>'; }
  function preddBlock(d) {
    const p = d.pre_dd || {};
    let h = '<div class="predd-box"><b>' + esc(p.status === 'public_pre_dd' ? 'Pre-DD pública lista' : 'Pre-DD pendiente') + ':</b> ' + esc(p.label || 'Pendiente CIM, estados financieros y add-backs — no habilitado para oferta') + '</div>';
    if (p.status !== 'public_pre_dd') return h;
    const parts = p.score_parts || {};
    const L = [['p1_calidad_financials_20', 'Calidad de financials', 20], ['p2_valuacion_margen_25', 'Valuación y margen', 25], ['p3_palancas_ia_25', 'Palancas IA', 25], ['p4_estructura_financiabilidad_15', 'Estructura y financiabilidad', 15], ['p5_riesgo_15', 'Riesgo', 15]];
    h += '<h4 style="margin-top:12px">Score pre-DD: ' + nf1.format(p.score_0_100) + ' / 100' + (p.rank_in_segment ? ' · puesto ' + p.rank_in_segment + ' en su segmento' : '') + '</h4><div class="score-bars">' +
      L.map(([k, l, mx]) => '<div class="sb"><span>' + l + '</span><span class="track"><span class="fill" style="width:' + ((parts[k] || 0) / mx * 100).toFixed(0) + '%"></span></span><span>' + (parts[k] ?? '–') + ' / ' + mx + '</span></div>').join('') + '</div>';
    if (p.score_notes) h += '<details style="margin-top:8px"><summary>Cómo se calculó</summary>' + kv(Object.entries(p.score_notes)) + '</details>';
    if (p.sba_estimate) { const s = p.sba_estimate; h += '<h4 style="margin-top:12px">Estimado SBA (indicativo, no es oferta)</h4>' + kv([['Estructura', s.estructura], ['Equity', usdPlain(s.equity_usd)], ['Préstamo SBA', usdPlain(s.prestamo_sba_usd)], ['Nota del vendedor', usdPlain(s.seller_note_usd)], ['Servicio de deuda/año', usdPlain(s.servicio_deuda_anual_usd)], ['Flujo usado', s.tipo_flujo_usado], ['DSCR sobre flujo publicado', s.dscr_sobre_flujo_publicado], ['DSCR con tasa +100 pb', s.dscr_ajustado_tasa_mas_100pb], ['Advertencia', s.advertencia]]); }
    if (p.unit_economics) { const u = p.unit_economics; h += '<h4 style="margin-top:12px">Economía unitaria (proxies públicos)</h4>' + kv([['Ventas por empleado', u.ventas_por_empleado_usd != null ? usdPlain(u.ventas_por_empleado_usd) : null], ['Flujo por empleado', u.flujo_por_empleado_usd != null ? usdPlain(u.flujo_por_empleado_usd) : null], ['Base de empleados', u.calculo_empleados], ['Renta anual', u.renta_anual_usd != null ? usdPlain(u.renta_anual_usd) : null], ['Renta / ventas', u.renta_pct_ventas != null ? nf1.format(u.renta_pct_ventas) + ' %' : null]]); }
    if (p.benchmark) h += '<h4 style="margin-top:12px">Referencia de mercado</h4>' + kv([['Reporte', p.benchmark.reporte], ['Subsector', p.benchmark.subsector], ['Comparación', p.benchmark.comparacion], ['Advertencia', p.benchmark.advertencia]]);
    if (p.facts?.length) h += '<h4 style="margin-top:12px">Datos adicionales de la ficha</h4>' + li(p.facts);
    if (p.pending_for_dd?.length) h += '<h4 style="margin-top:12px">Pendiente para DD y CIM (bajo NDA)</h4>' + li(p.pending_for_dd);
    if (p.official_checks_after_nda?.length) h += '<h4 style="margin-top:12px">Chequeos oficiales después del NDA</h4>' + li(p.official_checks_after_nda);
    if (p.identity) h += '<p class="t-meta" style="margin-top:8px">Identidad: ' + esc(p.identity) + '</p>';
    return h;
  }
  let lastFocus = null;
  function openDrawer(id) {
    const d = DATA.find(x => x.id === id); if (!d) return;
    lastFocus = document.activeElement;
    const levers = d.ai_levers_cost || d.ai_levers_sales || d.pre_dd?.ai_levers;
    const lv = d.pre_dd?.ai_levers || {};
    $('#drawer').innerHTML =
      '<div class="d-head"><button class="d-close" type="button" aria-label="Cerrar">×</button><h3 id="dTitle">' + esc(d.title) + '</h3>' +
      '<div>' + pills(d) + (d.tier ? '<span class="pill p-tier-' + d.tier + '">Tier ' + d.tier + '</span>' : '') + statusPill(d) + (d.flow_type ? '<span class="pill p-flow"><i class="shape s-' + FLOW_CLS[d.flow_type] + '"></i>' + esc(d.flow_type) + '</span>' : '') + '</div>' +
      '<div class="t-meta">' + esc([d.city, d.state].filter(Boolean).join(' · ')) + ' · ' + esc(d.sector || d.industry) + ' · ' + esc(d.portal || '') + '</div></div>' +
      '<div class="d-sec"><h4>Métricas publicadas</h4><div class="metrics">' +
        '<div class="metric"><div class="l">Precio pedido</div><div class="v">' + usd(d.asking_price) + '</div></div>' +
        '<div class="metric"><div class="l">Ventas</div><div class="v">' + usd(d.revenue) + '</div><div class="c">' + esc(d.revenue_period || '') + '</div></div>' +
        '<div class="metric"><div class="l">Flujo · ' + esc(d.flow_type || 'n. d.') + '</div><div class="v">' + usd(d.flow_value) + '</div><div class="c">' + esc(d.flow_label_raw || '') + '</div></div>' +
        '<div class="metric"><div class="l">Múltiplo (precio ÷ ' + esc(d.flow_type || 'flujo') + ')</div><div class="v">' + mult(d.multiple) + '</div></div>' +
        '<div class="metric"><div class="l">Margen (' + esc(d.flow_type || 'flujo') + ' ÷ ventas)</div><div class="v">' + pct(d.margin_pct) + '</div></div>' +
        '<div class="metric"><div class="l">Score</div><div class="v">' + (preScore(d) !== null ? nf1.format(preScore(d)) : (d.score ?? '<span class="na">n. d.</span>')) + '</div><div class="c">' + (preScore(d) !== null ? 'pre-DD 0–100' : d.score !== null && d.score !== undefined ? 'preliminar frente < 5 M' : '') + '</div></div>' +
      '</div>' + (d.other_earnings ? '<p class="t-meta">Otro flujo publicado (no se mezcla): ' + esc(d.other_earnings) + '</p>' : '') +
      (d.data_flag ? '<p class="pill p-warn" style="white-space:normal">' + esc(d.data_flag) + '</p>' : '') + (d.reconciliation_note ? '<p class="t-meta">' + esc(d.reconciliation_note) + '</p>' : '') + '</div>' +
      '<div class="d-sec"><h4>Palancas de IA</h4>' + (levers ? kv([['Reducción de costos', d.ai_levers_cost || lv.costos], ['Agentes IA de ventas', d.ai_levers_sales || lv.ventas], ['Puntaje IA (1–5, frente < 5 M)', d.ai_score], ['Palancas IA pre-DD (0–25)', d.pre_dd?.score_parts?.p3_palancas_ia_25]]) : '<p class="na">Sin análisis de palancas todavía.</p>') + '</div>' +
      '<div class="d-sec"><h4>Alertas y riesgos</h4>' + li(d.alerts) + '</div>' +
      '<div class="d-sec"><h4>Estado de pre-due diligence</h4>' + preddBlock(d) + '</div>' +
      '<div class="d-sec"><h4>Datos del negocio</h4>' + kv([['Años de operación', d.years_operating], ['Empleados', d.employees], ['Inmueble', d.real_estate], ['Financiación del vendedor', d.seller_financing], ['SBA', d.sba_hint], ['Motivo de venta', d.reason_for_sale], ['Filtro Sherry', d.sherry_gate], ['Broker', d.broker], ['Nota', d.notes], ['Resumen público', d.teaser]]) + '</div>' +
      '<div class="d-sec"><h4>Verificación</h4>' + kv([['Estado', STATUS_LABEL[d.status] + (d.status_note ? ' — ' + d.status_note : '')], ['Verificada', d.verified_on ? '11-dic-2026' : (d.verification === 'auto' ? 'Automática, sin verificar' : 'Base del Radar (sin reverificar)')], ['Método', d.capture_method], ['HTTP', d.http_status]]) +
      '<p style="margin-top:12px"><a class="cta" href="' + esc(d.url) + '" target="_blank" rel="noopener noreferrer">Abrir ficha oficial del broker ↗</a></p></div>';
    $('#drawer').hidden = false; $('#scrim').hidden = false; document.body.style.overflow = 'hidden';
    $('.d-close').addEventListener('click', closeDrawer); $('.d-close').focus();
  }
  function closeDrawer() { $('#drawer').hidden = true; $('#scrim').hidden = true; document.body.style.overflow = ''; if (lastFocus) lastFocus.focus(); }

  function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2200); }

  function bind() {
    $$('.mandate').forEach(b => b.addEventListener('click', () => { F.mandate = b.dataset.m; shown = PAGE; render(); }));
    $$('.chips').forEach(g => g.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return; const f = g.dataset.f, v = b.dataset.v;
      if (f === 'tier') F.tier = F.tier.includes(v) ? F.tier.filter(x => x !== v) : [...F.tier, v].sort(); else F[f] = F[f] === v ? '' : v;
      shown = PAGE; render();
    }));
    const map = { '#f-ind': 'ind', '#f-rmin': 'rmin', '#f-rmax': 'rmax', '#f-mmax': 'mmax', '#f-gmin': 'gmin', '#f-ia': 'ia', '#f-predd': 'predd', '#f-smin': 'smin', '#f-ver': 'ver', '#sort': 'sort' };
    for (const [sel, k] of Object.entries(map)) $(sel).addEventListener('change', e => { F[k] = e.target.value; shown = PAGE; render(); });
    let t; $('#f-q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value.trim(); shown = PAGE; render(); }, 250); });
    $('#clear').addEventListener('click', () => { const m = F.mandate; Object.assign(F, JSON.parse(DEFAULTS)); F.mandate = m; shown = PAGE; render(); });
    $('#bars').addEventListener('click', e => { const b = e.target.closest('.bar'); if (!b) return; F.ind = F.ind === b.dataset.ind ? '' : b.dataset.ind; shown = PAGE; render(); });
    $('#rows').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) openDrawer(tr.dataset.id); });
    $('#rows').addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDrawer(tr.dataset.id); } });
    $$('th[data-s]').forEach(th => th.addEventListener('click', () => { F.sort = th.dataset.s; render(); }));
    $('#more').addEventListener('click', () => { shown += PAGE; render(); });
    $('#scrim').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#drawer').hidden) closeDrawer(); });
    $('#filtersToggle').addEventListener('click', () => { const o = $('#filters').classList.toggle('open'); $('#filtersToggle').setAttribute('aria-expanded', String(o)); });
    $('#copyLink').addEventListener('click', async () => {
      writeURL();
      try { await navigator.clipboard.writeText(location.href); toast('Enlace copiado con los filtros actuales'); }
      catch { const i = document.createElement('input'); i.value = location.href; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); toast('Enlace copiado'); }
    });
    const tip = $('#tip');
    $('#scatter').addEventListener('mousemove', e => {
      const p = e.target.closest('.pt'); if (!p) { tip.hidden = true; return; }
      const d = DATA.find(x => x.id === p.dataset.id); if (!d) return;
      tip.innerHTML = '<b>' + esc(d.title) + '</b><br>' + esc(d.state || '') + ' · ' + esc(d.flow_type) + (d.tier ? ' · Tier ' + d.tier : '') + '<br>Múltiplo ' + nf1.format(d.multiple) + '× · margen ' + nf1.format(d.margin_pct) + ' %<br>Ventas ' + usdPlain(d.revenue) + ' · ' + esc(d.flow_type) + ' ' + usdPlain(d.flow_value);
      tip.hidden = false; const w = tip.offsetWidth; tip.style.left = Math.min(e.clientX + 12, innerWidth - w - 8) + 'px'; tip.style.top = (e.clientY + 14) + 'px';
    });
    $('#scatter').addEventListener('mouseleave', () => { tip.hidden = true; });
    $('#scatter').addEventListener('click', e => { const p = e.target.closest('.pt'); if (p) { tip.hidden = true; openDrawer(p.dataset.id); } });
  }

  async function load() {
    let body = null;
    try { const r = await fetch('/api/listings', { headers: { Accept: 'application/json' } }); if (r.ok) body = await r.json(); } catch (e) { /* sin API: datos estáticos */ }
    if (!body || !Array.isArray(body.listings) || !body.listings.length) {
      const r = await fetch('./data/plataforma.json', { cache: 'no-cache' }); body = await r.json(); body.source = 'static';
    }
    DATA = body.listings.map(d => ({ ...d, mandates: d.mandates || [], alerts: d.alerts || [] }));
    META = { verified_on: '2026-12-11', source: body.source };
    const inds = [...new Set(DATA.map(d => d.industry))].sort((a, b) => a.localeCompare(b, 'es'));
    $('#f-ind').innerHTML = '<option value="">Todas</option>' + inds.map(i => '<option>' + esc(i) + '</option>').join('');
    $('#freshness').textContent = 'fichas verificadas el 11-dic-2026' + (body.source === 'd1' ? ' · base en la nube' : '');
  }

  readURL(); bind();
  load().then(render).catch(e => { console.error(e); $('#rows').innerHTML = '<tr><td class="empty">No se pudieron cargar los datos.</td></tr>'; });
})();
