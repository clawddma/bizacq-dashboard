import json, sys, re
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8797'
MOCK_API = len(sys.argv) < 3 or sys.argv[2] != 'real'
OUT = '/workspace/bizacq-preview'
data = json.load(open('/workspace/bizacq-dashboard-work/bizacq-dashboard/plataforma/public/data/plataforma.json'))
if not MOCK_API:
    import urllib.request
    data = json.load(urllib.request.urlopen(urllib.request.Request(BASE + '/api/listings', headers={'User-Agent': 'Mozilla/5.0 e2e-bizacq'})))
res = {'console_errors': [], 'http_errors': [], 'checks': {}}
def ok(name, cond, info=''):
    res['checks'][name] = {'ok': bool(cond), 'info': info}
def page_for(b, w, h):
    ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1)
    p = ctx.new_page()
    p.on('console', lambda m: m.type == 'error' and res['console_errors'].append(f'{w}: {m.text}'))
    p.on('pageerror', lambda e: res['console_errors'].append(f'{w}: pageerror {e}'))
    p.on('response', lambda r: r.status >= 400 and res['http_errors'].append(f'{w}: {r.status} {r.url}'))
    if MOCK_API:
        body = json.dumps({'source': 'd1', 'count': data['count'], 'listings': data['listings'], 'ingest': []})
        p.route('**/api/listings', lambda route: route.fulfill(status=200, content_type='application/json', body=body))
    return p
def count(p): return int(re.sub(r'\D', '', p.inner_text('#listTitle')) or 0)
def kpi(p, k): return p.inner_text(f'[data-kpi="{k}"]')
def overflow(p): return p.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    p = page_for(b, 1440, 900)
    p.goto(BASE + '/', wait_until='networkidle'); p.wait_for_selector('#rows tr[data-id]')
    c_all = p.inner_text('[data-count="all"]'); c_sh = p.inner_text('[data-count="sherry"]'); c_sb = p.inner_text('[data-count="sub5m"]')
    ok('conteos_mandato_44_44', c_sh == '44' and c_sb == '44', f'todos={c_all} sherry={c_sh} sub5m={c_sb}')
    p.click('.mandate[data-m="sherry"]'); ok('sherry_lista_44', count(p) == 44, str(count(p))); ok('url_param_sherry', 'mandate=sherry' in p.url, p.url)
    p.wait_for_timeout(300); p.screenshot(path=f'{OUT}/desktop-sherry.png', full_page=False)
    p.click('.chips[data-f="tier"] button[data-v="A"]'); ok('tier_A_sherry_8', count(p) == 8, str(count(p)))
    p.click('.chips[data-f="tier"] button[data-v="A"]')
    p.click('.chips[data-f="loc"] button[data-v="tx"]'); tx = count(p); ok('tx_sherry_15', tx == 15, str(tx))
    p.click('.chips[data-f="loc"] button[data-v="fl"]'); fl = count(p); ok('fl_sherry_29', fl == 29, str(fl))
    p.click('.chips[data-f="loc"] button[data-v="fl"]')
    for ft, exp in (('SDE', 16), ('EBITDA', 12), ('Cash Flow', 16)):
        p.click(f'.chips[data-f="flow"] button[data-v="{ft}"]'); n = count(p); ok(f'flujo_{ft}_sherry_{exp}', n == exp, str(n))
        types = set(p.eval_on_selector_all('#rows td[data-l="Flujo"] .pill', 'els => els.map(e => e.textContent.trim())'))
        ok(f'flujo_{ft}_sin_mezcla', types == {ft}, str(types))
    p.click('.chips[data-f="flow"] button[data-v=""]')
    p.fill('#f-q', 'HVAC'); p.wait_for_timeout(600); ok('busqueda_hvac', 0 < count(p) < 44, str(count(p))); p.fill('#f-q', ''); p.wait_for_timeout(600)
    p.select_option('#f-predd', 'public_pre_dd'); exp_pd = sum(1 for r in data['listings'] if 'sherry_5_25m' in r['mandates'] and r['pre_dd']['status'] == 'public_pre_dd'); ok('predd_sherry', count(p) == exp_pd and exp_pd == 9, f'{count(p)} (8 Sherry + 1 ficha en ambos mandatos)')
    # Modal Sherry Tier A con pre-DD (N01)
    p.click('#rows tr[data-id] >> nth=0'); p.wait_for_selector('#drawer:not([hidden])')
    dtxt = p.text_content('#drawer')
    ok('modal_sherry_contenido', all(s in dtxt for s in ('Palancas de IA', 'Alertas y riesgos', 'Score pre-DD', 'Economía unitaria', 'Estimado SBA', 'Pendiente para DD')), dtxt[:200].replace('\n', ' '))
    href = p.get_attribute('#drawer a.cta', 'href'); tgt = p.get_attribute('#drawer a.cta', 'target'); rel = p.get_attribute('#drawer a.cta', 'rel')
    ok('modal_sherry_enlace', href and href.startswith('http') and tgt == '_blank' and 'noopener' in rel, href)
    ok('modal_flujo_exacto', any(f'Flujo · {t}' in dtxt for t in ('SDE', 'EBITDA', 'Cash Flow')), '')
    p.screenshot(path=f'{OUT}/desktop-modal.png')
    p.keyboard.press('Escape'); ok('modal_cierra', p.is_hidden('#drawer'))
    # Clear + sub5m
    p.click('#clear'); p.click('.mandate[data-m="sub5m"]'); ok('sub5m_lista_44', count(p) == 44, str(count(p)))
    p.wait_for_timeout(300); p.screenshot(path=f'{OUT}/desktop-sub5m.png')
    p.click('.chips[data-f="loc"] button[data-v="austin"]'); ok('austin_sub5m', count(p) >= 1, str(count(p))); p.click('.chips[data-f="loc"] button[data-v="austin"]')
    p.fill('#f-q', 'Back-Office'); p.wait_for_timeout(600)
    p.click('#rows tr[data-id] >> nth=0'); p.wait_for_selector('#drawer:not([hidden])'); d2 = p.text_content('#drawer')
    ok('modal_sub5m', 'Cash Flow' in d2 and 'Reducción de costos' in d2 and 'Agentes IA de ventas' in d2 and 'Score pre-DD' in d2, d2[:150].replace('\n', ' '))
    ok('modal_sub5m_enlace', (p.get_attribute('#drawer a.cta', 'href') or '').startswith('https://www.businessbroker.net/'), '')
    p.keyboard.press('Escape')
    # Query params directos
    p.goto(BASE + '/?mandate=sub5m', wait_until='networkidle'); p.wait_for_selector('#rows tr[data-id]'); ok('qp_sub5m', count(p) == 44 and p.get_attribute('.mandate[data-m="sub5m"]', 'aria-selected') == 'true', str(count(p)))
    p.goto(BASE + '/?mandate=sherry&loc=tx&flow=SDE', wait_until='networkidle'); p.wait_for_selector('#rows tr'); n = count(p)
    exp = sum(1 for r in data['listings'] if 'sherry_5_25m' in r['mandates'] and r['state'] == 'TX' and r['flow_type'] == 'SDE' and r['verification'] != 'auto' and r['status'] == 'active')
    ok('qp_combinado', n == exp, f'{n} vs {exp}')
    p.goto(BASE + '/', wait_until='networkidle'); p.wait_for_selector('#rows tr[data-id]')
    act = sum(1 for r in data['listings'] if r['status'] == 'active' and r['verification'] != 'auto'); ok('todos_activas', count(p) == act, f'{count(p)} vs {act}')
    p.select_option('#f-ver', 'all'); ok('incluye_inactivas', count(p) == len(data['listings']), str(count(p)))
    p.select_option('#f-ver', 'today'); ok('solo_verificadas_87', count(p) == 87, str(count(p)))
    ok('overflow_1440', overflow(p) <= 0, str(overflow(p)))
    for w, h, name in ((768, 1024, 'tablet-768.png'), (390, 844, 'mobile-390.png')):
        q = page_for(b, w, h); q.goto(BASE + '/?mandate=sherry', wait_until='networkidle'); q.wait_for_selector('#rows tr[data-id]')
        ok(f'overflow_{w}', overflow(q) <= 0, str(overflow(q)))
        q.screenshot(path=f'{OUT}/{name}', full_page=False)
        if w == 390:
            q.screenshot(path=f'{OUT}/mobile-390-full.png', full_page=True)
            q.click('#filtersToggle'); ok('mobile_filtros_abre', q.is_visible('#filters'))
            q.click('#rows tr[data-id] >> nth=0'); q.wait_for_selector('#drawer:not([hidden])')
            ok('mobile_drawer_ancho', q.evaluate("document.querySelector('#drawer').getBoundingClientRect().width") <= 390)
            q.screenshot(path=f'{OUT}/mobile-390-modal.png')
            small = q.evaluate("Array.from(document.querySelectorAll('input,select')).filter(e=>e.offsetParent).map(e=>parseFloat(getComputedStyle(e).fontSize)).filter(s=>s<16).length")
            ok('mobile_inputs_16px', small == 0, str(small))
    b.close()
res['console_errors'] = sorted(set(res['console_errors'])); res['http_errors'] = sorted(set(res['http_errors']))
fails = [k for k, v in res['checks'].items() if not v['ok']]
print(json.dumps({'total': len(res['checks']), 'fallas': fails, 'console_errors': res['console_errors'], 'http_errors': res['http_errors'], 'detalle': {k: v['info'] for k, v in res['checks'].items()}}, ensure_ascii=False, indent=1))
