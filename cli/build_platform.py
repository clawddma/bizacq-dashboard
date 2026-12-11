"""Integra las fichas verificadas por mandato en deals.json y genera la base de la plataforma.

Uso:  python3 cli/build_platform.py --relevo /ruta/relevo/data [--apply]
- Sin --apply: solo escribe la base de la plataforma (plataforma/public/data/plataforma.json y plataforma/seed.sql).
- Con --apply: además integra las fichas verificadas y el marcado de estado en data/deals.json.
Determinista e idempotente: correrlo dos veces deja los mismos archivos. Sin red, sin LLM, sin secretos.
Regla: SDE, EBITDA, Cash Flow y Profits se guardan con su tipo exacto; nunca se convierten entre sí.
"""
import argparse
import hashlib
import json
import math
import re
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[1]
VERIFIED_ON = '2026-12-11'
VERIFIED_AT = '2026-12-11T16:15:00+00:00'  # 11:15 a. m. hora Bogotá, corte de Relevo
PRE_DD_PENDING = 'Pendiente CIM, estados financieros y add-backs — no habilitado para oferta'
FLOW_TYPES = ('SDE', 'EBITDA', 'Cash Flow', 'Profits')
MANDATES = {'sherry_5_25m': 'Sherry Ventures · ventas USD 5–25 M', 'sub_5m': 'Plan B · ventas < USD 5 M'}
AUDIT_STATUS = {
    'muerta_410': ('dead', 'La ficha responde HTTP 410 (retirada) el 11-dic-2026.'),
    'muerta_redirect_generico': ('dead', 'La URL redirige a una página genérica el 11-dic-2026: la ficha ya no existe.'),
    'viva_pero_es_categoria': ('category_page', 'La URL es una página de categoría, no una ficha individual.'),
    'viva_en_oferta(Sale Pending)': ('under_offer', 'La ficha dice «Sale Pending» (en oferta) el 11-dic-2026.'),
}


INDUSTRY_RULES = (
    ('Distribución y logística', r'distribu|\broute|\bruta|transport|fedex|\bcarga\b|vending|mayorista|wine|vinos'),
    ('Oficios técnicos (HVAC, eléctrico, techos)', r'hvac|plumb|plomer|electric|eléctric|roof|techo|pest|pool|pressure washing|landscap|septic|fosas|ductos|home services|aislamiento|puertas comerciales'),
    ('Construcción e ingeniería', r'construc|contratista|contractor|remodel|ingenier|\bmep\b|topograf|marina|bombeo|civil|restauración|builder'),
    ('Salud', r'health|medic|médic|dental|med spa|veterin|\baba\b|salud|\bdme\b|clínic|pharma|farmac|gastro|heridas'),
    ('Manufactura', r'manufact|fabric|carpinter|\bcnc\b|instrumentación'),
    ('Tecnología y software', r'saas|software|technology|tecnolog|\bit\b|hardware'),
    ('E-commerce y negocios digitales', r'e-commerce|ecommerce|digital|online|afiliados'),
    ('Ambiental', r'ambiental|environment'),
    ('Servicios a empresas e instalaciones', r'business services|professional|consult|staffing|back-office|rr\. hh|nómina|insurance|seguros|ajustador|instalaciones|custodia|edificios|parqueader|reubicación|inmobiliari|correo directo|editorial|cleaning|limpieza|agency|agencia|marketing|branding|workforce'),
    ('Restaurantes y alimentos', r'restaurant|food|aliment|bread'),
    ('Comercio y servicios al consumidor', r'retail|salon|laundromat|automotive|auto repair|franchise|muebles'),
)


def industry_for(sector, title):
    text = f'{sector or ""} {title or ""}'.lower()
    for name, pattern in INDUSTRY_RULES:
        if re.search(pattern, text):
            return name
    return 'Otros / sin categoría'


def canonical(url):
    p = urlsplit(str(url or '').strip())
    if p.scheme not in ('https', 'http') or not p.netloc:
        return None
    return urlunsplit(('https', p.netloc.lower().removeprefix('www.'), p.path.rstrip('/'), p.query, ''))


def num(v):
    if v is None or isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f) or f < 0:
        return None
    return int(f) if f.is_integer() else f


def flags_list(v):
    if v is None:
        return []
    if isinstance(v, list):
        return [str(x).strip() for x in v if str(x).strip()]
    return [x.strip().rstrip('.') for x in re.split(r';\s+', str(v)) if x.strip()]


def is_austin(*texts):
    return any(re.search(r'\baustin\b', str(t or ''), re.I) for t in texts)


def source_slug(url):
    return urlsplit(url).netloc.lower().removeprefix('www.')


def uid_for(url):
    return 'v-' + hashlib.sha256(canonical(url).encode()).hexdigest()[:16]


def from_relevo(rec, mandate):
    ex = rec.get('extra') or {}
    flow_type = rec.get('cashflow_type')
    if flow_type not in FLOW_TYPES:
        raise ValueError(f"{rec['id']}: tipo de flujo no reconocido {flow_type!r}")
    price, revenue, flow = num(rec.get('asking_price_usd')), num(rec.get('revenue_usd')), num(rec.get('cashflow_usd'))
    return dict(
        relevo_ids={mandate: rec['id']}, mandates=[mandate], title=rec['title'].strip(), url=rec['url'],
        portal=rec.get('source'), broker=rec.get('broker') or ex.get('broker_ref'), state=rec['state'],
        city=rec.get('city_region'), austin=is_austin(rec.get('city_region'), rec.get('title')), sector=rec.get('sector'),
        asking_price=price, revenue=revenue, revenue_period=rec.get('revenue_period'), flow_value=flow, flow_type=flow_type,
        flow_label_raw=rec.get('cashflow_label_raw') or ex.get('cashflow_label_portal'),
        other_earnings=rec.get('other_earnings_published'), multiple=num(rec.get('implied_multiple')),
        margin_pct=num(rec.get('margin_pct')), tier=rec.get('fit_tier'), score=num(ex.get('score')),
        score_detail=({k: ex.get(k) for k in ('rank', 'fin_score', 'ai_score_1_5', 'risk_penalty')} if ex.get('score') is not None else None),
        ai_score=num(ex.get('ai_score_1_5')), ai_levers_cost=rec.get('ai_levers_cost'), ai_levers_sales=rec.get('ai_levers_sales'),
        alerts=flags_list(rec.get('red_flags')), data_flag=ex.get('data_flag'), years_operating=rec.get('years_operating'),
        employees=rec.get('employees'), real_estate=rec.get('real_estate_included'), seller_financing=rec.get('seller_financing'),
        sba_hint=rec.get('sba_eligible_hint'), reason_for_sale=rec.get('reason_for_sale'), sherry_gate=rec.get('sherry_gate'),
        teaser=rec.get('teaser_rejigg'), notes=rec.get('notes') or ex.get('notes'),
        capture_method=rec.get('capture_method') or ex.get('http_check'), http_status=rec.get('http_status'),
        verified_on=VERIFIED_ON,
    )


def merge_same(a, b):
    """Misma URL en ambos frentes: se conserva la cifra exacta (no la redondeada) y se anota la diferencia."""
    out = dict(a)
    out['mandates'] = sorted(set(a['mandates']) | set(b['mandates']))
    out['relevo_ids'] = {**a['relevo_ids'], **b['relevo_ids']}
    diffs = {k: [a[k], b[k]] for k in ('asking_price', 'revenue', 'flow_value', 'flow_type', 'multiple', 'margin_pct') if a[k] != b[k]}
    if diffs:
        out['reconciliation_note'] = ('Cifras distintas entre frentes ' + json.dumps(diffs) +
                                      '; se usa la del frente Sherry (ficha releída con cifra exacta).')
    for k, v in b.items():
        if out.get(k) in (None, '', []) and v not in (None, '', []):
            out[k] = v
    return out


def load_verified(relevo):
    sh = json.loads((relevo / 'frente-sherry-5-25m.json').read_text())['records']
    sb = json.loads((relevo / 'frente-sub5m.json').read_text())['records']
    assert len(sh) == 44 and len(sb) == 44, (len(sh), len(sb))
    by_url = {}
    for rec, mandate in [(r, 'sherry_5_25m') for r in sh] + [(r, 'sub_5m') for r in sb]:
        v = from_relevo(rec, mandate)
        key = canonical(v['url'])
        by_url[key] = merge_same(by_url[key], v) if key in by_url else v
    return by_url, len(sh), len(sb)


def base_flow(d):
    for field, label in (('reported_sde', 'SDE'), ('reported_ebitda', 'EBITDA'), ('reported_cash_flow', 'Cash Flow'), ('reported_net_profit', 'Profits')):
        if num(d.get(field)):
            return num(d.get(field)), label
    return None, None


def derived(price, revenue, flow):
    flag = None
    multiple = round(price / flow, 2) if price and flow else None
    margin = round(flow / revenue * 100, 1) if flow and revenue else None
    if flow and revenue and flow >= revenue:
        flag = 'Flujo publicado ≥ ventas: dato mal capturado; excluido de medianas.'
        multiple = margin = None
    return multiple, margin, flag


def apply_to_deals(deals_doc, verified, audit, top16):
    """Integra en deals.json sin borrar nada: CRM, notas y eventos se conservan."""
    deals = deals_doc['deals']
    by_url = {canonical(d.get('source_url')): d for d in deals}
    stats = dict(updated=0, added=0, marked={})
    for key, v in sorted(verified.items()):
        fields = dict(
            mandates=v['mandates'], flow_type=v['flow_type'], tier=v['tier'], scoring=v['score'],
            ai_levers={'costos': v['ai_levers_cost'], 'ventas': v['ai_levers_sales'], 'score_1_5': v['ai_score']},
            alerts=v['alerts'], data_flag=v['data_flag'],
            verification=dict(status='verified', verified_on=VERIFIED_ON, capture_method=v['capture_method'],
                              http_status=v['http_status'], url=v['url'], relevo_ids=v['relevo_ids']),
            pre_dd=(dict(status='public_pre_dd', score_0_100=top16[key]['score_0_100'], label=top16[key]['label'])
                    if key in top16 else dict(status='pending', label=PRE_DD_PENDING)),
        )
        facts = dict(asking_price=v['asking_price'], reported_revenue=v['revenue'])
        flow_field = {'SDE': 'reported_sde', 'EBITDA': 'reported_ebitda', 'Cash Flow': 'reported_cash_flow', 'Profits': 'reported_net_profit'}[v['flow_type']]
        facts[flow_field] = v['flow_value']
        d = by_url.get(key)
        if d is not None:
            diff = {k: {'before': d.get(k), 'after': val} for k, val in facts.items() if d.get(k) != val}
            if diff:
                changes = d.setdefault('source_changes', [])
                if not changes or changes[0].get('at') != VERIFIED_AT:
                    changes.insert(0, {'at': VERIFIED_AT, 'fields': diff, 'reason': 'Ficha releída y verificada el 11-dic-2026'})
                    del changes[60:]
            d.update(facts)
            d.update(fields)
            stats['updated'] += 1
        else:
            d = dict(id=uid_for(v['url']), source=source_slug(v['url']), source_url=v['url'], source_url_kind='listing',
                     title=v['title'], state=v['state'], city=v['city'] or '', business_type=v['sector'] or 'Sin categoría',
                     pipeline_status='RADAR', pending_analysis=True, reported_sde=None, reported_cash_flow=None,
                     source_broker=v['broker'] or '', created_at=VERIFIED_AT, source_imported_at=VERIFIED_AT,
                     notes=[], documents=[], legal_check={'done': False}, added_manually=False, source_url_verified=True,
                     events=[{'created_at': VERIFIED_AT, 'description': 'Ficha verificada el 11-dic-2026 e incorporada al mandato ' + ' + '.join(MANDATES[m] for m in v['mandates']) + '.'}])
            d.update(facts)
            d.update(fields)
            deals.append(d)
            by_url[key] = d
            stats['added'] += 1
    for row in audit['detalle_tx_fl']:
        status = AUDIT_STATUS.get(row['clasificacion_hoy'])
        if status is None and row.get('url_kind') == 'category':
            status = ('category_page', 'La URL guardada es una página de categoría, no una ficha individual (HTTP ' + str(row.get('http_status_hoy')) + ' el 11-dic-2026).')
        if status is None:
            continue
        d = next((x for x in deals if x['id'] == row['id']), None)
        if d is None:
            raise ValueError('ficha de la auditoría no está en deals.json: ' + row['id'])
        d['listing_status'] = dict(status=status[0], checked_on=VERIFIED_ON, evidence=status[1], http_status=row.get('http_status_hoy'))
        stats['marked'][status[0]] = stats['marked'].get(status[0], 0) + 1
    return stats


def platform_rows(deals_doc, verified, audit, top16):
    audit_by_id = {r['id']: r for r in audit['detalle_tx_fl']}
    anomalies = {a['title'] for a in audit.get('anomalias_de_datos_tx_fl', [])}
    rows = []
    for d in deals_doc['deals']:
        key = canonical(d.get('source_url'))
        v = verified.get(key)
        ls = d.get('listing_status') or {}
        if d.get('pipeline_status') == 'DESCARTADO':
            status, status_note = 'discarded', (d.get('discard_reason') or 'Descartada en el Radar.')
        elif ls.get('status'):
            status, status_note = ls['status'], ls.get('evidence')
        else:
            status, status_note = 'active', None
        if isinstance(status_note, dict):
            status_note = status_note.get('text') or json.dumps(status_note, ensure_ascii=False)
        if v:
            row = {k: v[k] for k in ('title', 'url', 'portal', 'broker', 'state', 'city', 'austin', 'sector', 'asking_price', 'revenue',
                                     'revenue_period', 'flow_value', 'flow_type', 'flow_label_raw', 'other_earnings', 'multiple',
                                     'margin_pct', 'tier', 'score', 'score_detail', 'ai_score', 'ai_levers_cost', 'ai_levers_sales',
                                     'alerts', 'data_flag', 'years_operating', 'employees', 'real_estate', 'seller_financing',
                                     'sba_hint', 'reason_for_sale', 'sherry_gate', 'teaser', 'notes', 'capture_method',
                                     'http_status', 'mandates', 'relevo_ids')}
            row.update(verification='verified', verified_on=VERIFIED_ON, reconciliation_note=v.get('reconciliation_note'))
        else:
            flow, ftype = base_flow(d)
            price, revenue = num(d.get('asking_price')), num(d.get('reported_revenue'))
            multiple, margin, flag = derived(price, revenue, flow)
            if d.get('title') in anomalies and not flag:
                flag = 'Anomalía de cifras señalada en la auditoría del 11-dic-2026.'
            a = audit_by_id.get(d['id'])
            row = dict(title=d.get('title'), url=d.get('source_url'), portal=d.get('source'), broker=d.get('source_broker') or None,
                       state=(d.get('state') or '').upper()[:2] or None, city=d.get('city') or None,
                       austin=is_austin(d.get('city'), d.get('title')), sector=d.get('business_type'), asking_price=price,
                       revenue=revenue, revenue_period=None, flow_value=flow, flow_type=ftype, flow_label_raw=None,
                       other_earnings=None, multiple=multiple, margin_pct=margin, tier=None, score=None, score_detail=None,
                       ai_score=None, ai_levers_cost=None, ai_levers_sales=None, alerts=[], data_flag=flag,
                       years_operating=d.get('years_operation'), employees=None, real_estate=None, seller_financing=None,
                       sba_hint=None, reason_for_sale=None, sherry_gate=None, teaser=None, notes=None, capture_method=None,
                       http_status=(a or {}).get('http_status_hoy'), mandates=[], relevo_ids={},
                       verification='base', verified_on=None, reconciliation_note=None,
                       url_check=(a or {}).get('clasificacion_hoy'))
        row.update(id=d['id'], status=status, status_note=status_note, pipeline_status=d.get('pipeline_status'),
                   industry=industry_for(row['sector'], row['title']))
        pre = top16.get(key)
        row['pre_dd'] = pre or dict(status='pending', label=PRE_DD_PENDING)
        rows.append(row)
    return rows


def load_top16(relevo):
    p = relevo / 'top16-financials-pre-dd.json'
    if not p.exists():
        return {}, 'no existe todavía'
    doc = json.loads(p.read_text())
    out = {}
    for r in doc['records']:
        key = canonical(r.get('url'))
        v, px, sc = r['verificado_hoy'], r['proxies_y_estimaciones'], r['scoring']
        sba = px.get('pre_modelo_sba_dscr') or {}
        bench = px.get('benchmark_sector') or {}
        ident = r.get('identidad_y_pre_dd_publica') or {}
        out[key] = dict(
            status='public_pre_dd',
            label='Pre-DD pública lista (ficha, proxies y scoring); pendiente CIM, estados financieros y add-backs bajo NDA — no habilitado para oferta',
            relevo_id=r['id'], score_0_100=num(sc.get('total_0_100')), rank_in_segment=sc.get('rank_en_segmento'),
            score_parts={k: num(sc.get(k)) for k in ('p1_calidad_financials_20', 'p2_valuacion_margen_25', 'p3_palancas_ia_25',
                                                      'p4_estructura_financiabilidad_15', 'p5_riesgo_15')},
            score_notes=sc.get('detalle'), flow_type_checked=v.get('tipo_flujo'), flow_label_raw=v.get('rotulo_flujo_original'),
            revenue_period=v.get('periodo_ventas'), employees=v.get('empleados'), rent_month_usd=num(v.get('renta_mensual_usd')),
            facts=v.get('otros_datos_ficha') or [], cross_urls=r.get('urls_cruzadas') or [],
            unit_economics=px.get('economia_unitaria'),
            sba_estimate=({k: sba.get(k) for k in ('etiqueta', 'estructura', 'equity_usd', 'prestamo_sba_usd', 'seller_note_usd',
                                                    'servicio_deuda_anual_usd', 'tipo_flujo_usado', 'dscr_sobre_flujo_publicado',
                                                    'dscr_ajustado', 'dscr_ajustado_tasa_mas_100pb', 'advertencia')} if sba.get('calculable') else None),
            benchmark=({k: bench.get(k) for k in ('reporte', 'subsector', 'multiplo_cash_flow_promedio_subsector', 'comparacion', 'advertencia', 'fuente')} if bench else None),
            identity=ident.get('detalle'), official_checks_after_nda=ident.get('fuentes_oficiales_pendientes_post_nda') or [],
            ai_levers=r.get('palancas_ia'), pending_for_dd=r.get('pendiente_para_dd_y_cim') or [],
        )
    return out, f'{len(out)} fichas con pre-DD pública'


def sql_text(v):
    if v is None:
        return 'NULL'
    if isinstance(v, bool):
        return '1' if v else '0'
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def seed_sql(rows):
    lines = ['-- Generado por cli/build_platform.py. No editar a mano.', 'DELETE FROM listings WHERE origin IN (\'verified\',\'base\');']
    for r in rows:
        payload = json.dumps(r, ensure_ascii=False, sort_keys=True)
        vals = [r['id'], canonical(r['url']), 'verified' if r['verification'] == 'verified' else 'base', r['state'], r['flow_type'],
                r['status'], json.dumps(r['mandates']), payload, VERIFIED_AT]
        lines.append('INSERT OR REPLACE INTO listings (id,url_key,origin,state,flow_type,status,mandates,payload,updated_at) VALUES (' + ','.join(sql_text(v) for v in vals) + ');')
    return '\n'.join(lines) + '\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--relevo', type=Path, required=True)
    ap.add_argument('--apply', action='store_true')
    opt = ap.parse_args()
    deals_path = ROOT / 'data/deals.json'
    doc = json.loads(deals_path.read_text())
    audit = json.loads((opt.relevo / 'auditoria-base-actual.json').read_text())
    verified, n_sh, n_sb = load_verified(opt.relevo)
    top16, top16_note = load_top16(opt.relevo)
    missing = [k for k in top16 if k not in verified]
    if missing:
        raise SystemExit('top16 con fichas fuera de los frentes: ' + ', '.join(missing))
    stats = apply_to_deals(doc, verified, audit, top16)
    if opt.apply:
        deals_path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + '\n')
    rows = platform_rows(doc, verified, audit, top16)
    rows.sort(key=lambda r: (r['verification'] != 'verified', r['title'] or ''))
    out = dict(generated_from='data/deals.json + fichas verificadas 11-dic-2026', verified_on=VERIFIED_ON,
               mandates=MANDATES, pre_dd_default=PRE_DD_PENDING, top16=top16_note, count=len(rows), listings=rows)
    pub = ROOT / 'plataforma/public/data'
    pub.mkdir(parents=True, exist_ok=True)
    (pub / 'plataforma.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n')
    (ROOT / 'plataforma/seed.sql').write_text(seed_sql(rows))
    print(json.dumps(dict(sherry=n_sh, sub5m=n_sb, unicas=len(verified), deals_json=stats, plataforma=len(rows), top16=top16_note), ensure_ascii=False))


if __name__ == '__main__':
    main()
