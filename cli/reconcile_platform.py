"""Reconciliación 100 %: cada ficha verificada de Relevo está en deals.json y en la plataforma con cifras exactas."""
import json
import math
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'cli'))
from build_platform import FLOW_TYPES, canonical, num  # noqa: E402


def main(relevo):
    relevo = Path(relevo)
    sh = json.loads((relevo / 'frente-sherry-5-25m.json').read_text())['records']
    sb = json.loads((relevo / 'frente-sub5m.json').read_text())['records']
    plat = json.loads((ROOT / 'plataforma/public/data/plataforma.json').read_text())['listings']
    deals = json.loads((ROOT / 'data/deals.json').read_text())['deals']
    by_url = {canonical(r['url']): r for r in plat}
    deals_by_url = {canonical(d['source_url']): d for d in deals}
    errors = []
    for rec, mandate in [(r, 'sherry_5_25m') for r in sh] + [(r, 'sub_5m') for r in sb]:
        key = canonical(rec['url'])
        p, d = by_url.get(key), deals_by_url.get(key)
        if not p or not d:
            errors.append(f"{rec['id']}: falta en {'plataforma' if not p else 'deals.json'}")
            continue
        if mandate not in p['mandates'] or mandate not in d.get('mandates', []):
            errors.append(f"{rec['id']}: sin mandato {mandate}")
        if p['flow_type'] != rec['cashflow_type'] or d.get('flow_type') != rec['cashflow_type']:
            errors.append(f"{rec['id']}: flow_type perdido o cambiado")
        expected = dict(asking_price=num(rec['asking_price_usd']), flow_value=num(rec['cashflow_usd']), multiple=num(rec['implied_multiple']))
        if not p.get('reconciliation_note'):
            expected.update(revenue=num(rec['revenue_usd']), margin_pct=num(rec['margin_pct']))
        for k, v in expected.items():
            if p[k] != v:
                errors.append(f"{rec['id']}: {k} {p[k]!r} != {v!r}")
        if p['url'] != rec['url']:
            errors.append(f"{rec['id']}: URL distinta")
        if p['status'] != 'active' or p['verification'] != 'verified' or p['verified_on'] != '2026-12-11':
            errors.append(f"{rec['id']}: estado/verificación incorrectos")
    for r in plat:
        for k, v in r.items():
            if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
                errors.append(f"{r['id']}: {k} NaN/Inf")
        u = urlsplit(r['url'] or '')
        if u.scheme not in ('http', 'https') or not u.netloc or ' ' in (r['url'] or ''):
            errors.append(f"{r['id']}: URL inválida {r['url']!r}")
        if r['flow_value'] is not None and r['flow_type'] not in FLOW_TYPES:
            errors.append(f"{r['id']}: flujo sin tipo")
    sherry = sum('sherry_5_25m' in r['mandates'] for r in plat)
    sub5 = sum('sub_5m' in r['mandates'] for r in plat)
    verified = sum(r['verification'] == 'verified' for r in plat)
    status = {}
    for r in plat:
        status[r['status']] = status.get(r['status'], 0) + 1
    flows = {}
    for r in plat:
        if r['verification'] == 'verified':
            flows[r['flow_type']] = flows.get(r['flow_type'], 0) + 1
    predd = [r for r in plat if r['pre_dd']['status'] == 'public_pre_dd']
    top_path = relevo / 'top16-financials-pre-dd.json'
    if top_path.exists():
        top = json.loads(top_path.read_text())['records']
        for t in top:
            p = by_url.get(canonical(t['url']))
            v = t['verificado_hoy']
            if not p or p['pre_dd'].get('status') != 'public_pre_dd':
                errors.append(f"top16 {t['id']}: sin pre-DD en plataforma")
                continue
            if p['flow_type'] != v['tipo_flujo'] or p['flow_value'] != num(v['flujo_publicado_usd']) or p['asking_price'] != num(v['precio_usd']):
                errors.append(f"top16 {t['id']}: cifras distintas a la plataforma")
            if p['pre_dd']['score_0_100'] != num(t['scoring']['total_0_100']):
                errors.append(f"top16 {t['id']}: score distinto")
        if len(predd) != len(top):
            errors.append(f'pre-DD: {len(predd)} en plataforma vs {len(top)} en top16')
    if sherry != 44 or sub5 != 44 or verified != 87:
        errors.append(f'conteos: sherry={sherry} sub5m={sub5} verificadas_unicas={verified}')
    print(json.dumps(dict(total_plataforma=len(plat), total_deals_json=len(deals), sherry=sherry, sub5m=sub5, verificadas_unicas=verified,
                          en_ambos_mandatos=sum(len(r['mandates']) == 2 for r in plat), con_pre_dd=len(predd), por_estado=status,
                          flujo_verificadas=flows, errores=len(errors)), ensure_ascii=False))
    for e in errors:
        print('ERROR', e)
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else '/workspace/relevo/data'))
