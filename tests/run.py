"""METAPLEX STEEL order system: checks to run before every publish. Made-up data only; every outside address is blocked."""
import datetime, functools, http.server, json, os, re, shutil, sys, tempfile, threading
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AR = re.compile('[\u0621-\u064a]')
NOW = datetime.date.today()
FAILS = []
def day(k=0): return (NOW - datetime.timedelta(days=k)).isoformat()
def order(i, no, div, items, **k):
    o = dict(id=i, no=no, division=div, title='PROJ ' + no, site='SITE ' + no, client='ACME', owner='', pdoDate=day(20), due='', status='active', createdAt=day(20) + 'T08:00:00Z',
             items=[dict(id=f'{i}-{n}', type='', code=f'D{n}', name=f'D{n}', qty=q, finish=f) for n, (q, f) in enumerate(items)])
    o.update(k); return o
def rec(i, oid, lines, k=0, **x):
    return dict(id=i, orderId=oid, lines=[dict(itemId=f'{oid}-{n}', qty=q) for n, q in lines], date=day(k), createdAt=day(k) + 'T09:00:00Z', notes='', **x)
def data():
    D = {c: [] for c in ['orders', 'mats', 'prod', 'galv', 'qc', 'deliv', 'docs', 'settings', 'stock', 'log']}
    D['orders'] = [order('s1', '3001', 'steel', [(10, 'galv'), (6, 'tbc')], priority=True), order('s2', '3002', 'steel', [(20, 'galv')], due=day(-3)),
                   order('s3', '3003', 'steel', [(5, 'none')], client='', title='P', site='S'), order('b1', '4001', 'bracket', [(10, 'none'), (8, 'powder')])]
    D['prod'] = [rec('p1', 's1', [(0, 10)], 3, type='prod', by='A'), rec('p2', 'b1', [(0, 10)], 1, type='prod', by='A')]
    D['galv'] = [rec('g1', 's1', [(0, 6)], 2, dn='GD1-26', galvanizer='Z', returns=[])]
    D['mats'] = [dict(id='m1', orderId='s3', code='C1', name='TUBE', unit='PCS', required=10, received=2, expected=''), dict(id='m2', orderId='s3', code='C2', name='TUBE', unit='PCS', required=4, received=0, expected=day(-9))]
    return D
def check(name, ok, info=''):
    print(('ok    ' if ok else 'FAIL  ') + name + ('' if ok else '   ' + str(info)[:300]))
    if not ok: FAILS.append(name)

class Page:
    def __init__(s, br, base, lang='ar', d=None, q='', size=(1300, 900)):
        s.c = br.new_context(viewport=dict(width=size[0], height=size[1])); s.err = []
        s.c.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) or r.request.url[:5] in ('blob:', 'data:') else r.abort())
        s.p = s.c.new_page(); s.p.on('pageerror', lambda e: s.err.append(str(e))); s.p.on('dialog', lambda x: x.accept())
        s.p.goto(base + 'manifest.webmanifest')
        s.p.evaluate("([a,l])=>{localStorage.setItem('mx-steel-v1',a);localStorage.setItem('mx-ui',JSON.stringify({lang:l,dir:l=='en'?'ltr':'rtl'}));localStorage.setItem('mx-user','TEST')}", [json.dumps(d or data()), lang])
        s.p.goto(base + 'index.html?local=1' + q); s.p.wait_for_timeout(800)
    def e(s, x):
        r = s.p.evaluate("x=>{var r=window.__e(x);return r===undefined||(r&&r.nodeType)?null:JSON.parse(JSON.stringify(r))}", x); s.p.wait_for_timeout(100); return r
    def text(s, q='#view'): return s.p.inner_text(q)
    def store(s): return json.loads(s.p.evaluate("localStorage.getItem('mx-steel-v1')"))
    def close(s): s.c.close()

# a small stand-in for the online database, to try conflicts and lost internet
STUB = """window.mkdb=function(D,opt){opt=opt||{};var st={};Object.keys(D).forEach(c=>{st[c]={};D[c].forEach(r=>{var x=JSON.parse(JSON.stringify(r));delete x.id;st[c][r.id]=x})});var L={};
 var W={st:st,sets:[],before:null,getFail:false,getHang:false,lat:opt.lat||0};window.W=W;
 var wait=()=>new Promise(r=>setTimeout(r,W.lat));
 W.emit=c=>{(L[c]||[]).forEach(f=>f({docs:Object.keys(st[c]||{}).map(i=>({id:i,data:()=>JSON.parse(JSON.stringify(st[c][i]))}))}))};
 W.db={collection:c=>({onSnapshot:(cb)=>{(L[c]=L[c]||[]).push(cb);setTimeout(()=>W.emit(c),5);return()=>{}}}),
 doc:p=>{var [c,i]=p.split('/');return{set:async(d,o)=>{W.sets.push([p,o&&o.expect]);await wait();if(W.before){var r=W.before(c,i,d,o);if(r instanceof Error)throw r;if(r&&r.then)await r}
   st[c]=st[c]||{};if(o&&'expect' in o&&o.expect!==undefined){var cur=st[c][i];if(o.expect===null?cur:(!cur||(cur.updatedAt||'')!==(o.expect||''))){var e=new Error('c');e.code='conflict';throw e}}
   st[c][i]=JSON.parse(JSON.stringify(d));if(!W.noEmit)setTimeout(()=>W.emit(c),1)},
  get:async()=>{await wait();if(W.getFail)throw new Error('offline');return st[c]&&st[c][i]?Object.assign({id:i},JSON.parse(JSON.stringify(st[c][i]))):null},delete:async()=>{delete st[c][i]}}}};return W.db}"""
def shared(br, base, d=None):
    p = Page(br, base, d=d); p.p.evaluate(STUB + ';0'); p.p.evaluate("()=>{window.MX_SHARED={signedIn:true,role:'manager',active:true,email:'a@x',p:[]}}")
    p.p.evaluate('d=>{window.mkdb(d)}', d or data()); p.e('boot(W.db)'); p.p.wait_for_timeout(500); p.e("S.tab='fill';render()"); return p

def names():
    """two functions of the page with the same name: the later one silently replaces the first"""
    s = open(os.path.join(ROOT, 'index.html'), encoding='utf8').read(); bad = []
    for b in re.findall(r'<script>(.*?)</script>', s, re.S):
        n = re.findall(r'^function ([\w$]+)', b, re.M); bad += sorted({x for x in n if n.count(x) > 1})
    check('no two functions with the same name', not bad, bad)

def run(br, base):
    want = data(); names()
    for lang in ('ar', 'en'):
        for size in ((1300, 900), (360, 780)):
            p = Page(br, base, lang, size=size); tag = f'{lang} {size[0]}'
            for t in p.e('Object.keys(VIEWS)'):
                p.e(f"S.tab='{t}';render()"); x = p.text()
                check(f'{tag} screen {t}', x.strip() and not p.err, p.err); p.err = []
                if lang == 'en' and t != 'chat': check(f'{tag} no Arabic in {t}', not AR.search(x), [l for l in x.split('\n') if AR.search(l)][:3])
            check(f'{tag} no sideways scroll', p.e('document.documentElement.scrollWidth-innerWidth') <= 0)
            s = p.store(); check(f'{tag} looking changes nothing', all(s[c] == want[c] for c in ('orders', 'mats', 'prod', 'galv', 'deliv')))
            p.close()
    # workshop: production, limits, delivery rules
    p = Page(br, base, q='&shop=1', size=(390, 800))
    p.e("DVP='all';swReset('prod');swPick('s1')"); p.p.fill('.sw-n >> nth=0', '99'); p.p.click('.sw-save'); p.p.wait_for_timeout(200)
    check('production over the quantity is refused', len(p.store()['prod']) == 2)
    p.p.fill('.sw-n >> nth=0', '2'); p.p.click('.sw-save'); p.p.wait_for_timeout(400)
    r = [x for x in p.store()['prod'] if x['id'] not in ('p1', 'p2')]
    check('production is saved on the right drawing', len(r) == 1 and r[0]['orderId'] == 's1' and r[0]['lines'] == [dict(itemId='s1-1', qty=2)] and r[0]['date'] == day(), r)
    check('galvanized pieces are not ready before they come back', p.e("calcOrder(orderOf('s1'),agg()).rows[0].ready") == 0)
    p.e("swReset('ret');swPick('s1')"); p.p.fill('.sw-n >> nth=0', '4'); p.p.click('.sw-save'); p.p.wait_for_timeout(400)
    check('return from galvanizing makes them ready', p.e("calcOrder(orderOf('s1'),agg()).rows[0].ready") == 4)
    p.e("swReset('deliv');swPick('s1')"); p.p.fill('#sw-no', 'X1'); p.p.fill('.sw-n >> nth=0', '4'); p.p.click('.sw-save'); p.p.wait_for_timeout(500)
    check('delivery is saved with its note number', [x['no'] for x in p.store()['deliv']] == ['X1'], p.store()['deliv'])
    check('bracket orders are not offered for galvanizing', p.e("swReset('galv');swRows('galv',V.by.b1).length") == 0)
    p.e("swReset('galv',true);swPick('b1')"); p.p.fill('.sw-n >> nth=0', '6'); p.p.click('.sw-save'); p.p.wait_for_timeout(400)
    g = [x for x in p.store()['galv'] if x['orderId'] == 'b1']; check('powder coating has its own numbers', len(g) == 1 and g[0]['dn'].startswith('PC1-'), g)
    check('pieces out at powder coating cannot be delivered', p.e("(function(){var c=calcOrder(orderOf('b1'),agg()).rows[0];return [!!delivBlock(c,5,0,0),!!delivBlock(c,4,0,0)]})()") == [True, False])
    check('workshop without errors', not p.err, p.err); p.close()
    # fill missing data
    p = Page(br, base); p.e("S.tab='fill';render()")
    check('fill: gaps found', p.e("fmOpen().map(x=>[x.o.no,Object.keys(fmGaps(x)).sort().join()])") == [['3001', 'fin,nodue'], ['4001', 'nodue'], ['3002', ''], ['3003', 'fin,noclient,nodue']], p.e("fmOpen().map(x=>[x.o.no,Object.keys(fmGaps(x)).sort().join()])"))
    p.p.fill('[aria-label="ميعاد التسليم 3001"]', day(-20)); p.p.select_option('[aria-label="التشطيب 3003"]', 'none'); p.p.fill('[aria-label="العميل 3003"]', 'NEWCO')
    p.e("D.orders.filter(o=>o.id==='s3')[0].client='OTHER'"); p.p.click('.fm-sv'); p.p.wait_for_timeout(600); o = {x['id']: x for x in p.store()['orders']}
    check('fill: date saved, nothing else changed', o['s1']['due'] == day(-20) and o['s1']['items'] == want['orders'][0]['items'], o['s1'])
    check('fill: never replaces what somebody else wrote', o['s3']['client'] == 'OTHER' and o['s3'].get('finOk') == ['s3-0'], o['s3'])
    check('fill: written in the log', len(p.store()['log']) >= 2)
    p.e("FM.m='mat';FM.f='all';render()"); p.p.fill('.fm-h input', day(-5)); p.p.click('.fm-sv'); p.p.wait_for_timeout(500); m = {x['id']: x['expected'] for x in p.store()['mats']}
    check('fill: arrival date only where it was empty', m == dict(m1=day(-5), m2=day(-9)), m); check('fill without errors', not p.err, p.err); p.close()
    # fill missing data on the shared database
    def go(act, d=None, fill=lambda p: p.p.fill('[aria-label="ميعاد التسليم 3001"]', day(-20)), ms=700):
        p = shared(br, base, d); fill(p); p.p.evaluate(act); p.p.wait_for_timeout(200); p.p.click('.fm-sv'); p.p.wait_for_timeout(ms)
        r = dict(o=p.p.evaluate('W.st.orders'), m=p.p.evaluate('W.st.mats'), busy=p.e('FM.busy'), left=p.e('fmDirty()'), msg=p.e('FM.msg'), bad=p.e('FM.bad'), err=p.err[:]); p.close(); return r
    r = go("()=>{W.n=0;W.before=(c,i)=>{if(c=='orders'&&!W.n++){W.st.orders[i].notes='OTHERS';W.st.orders[i].updatedAt='z'}}}")
    check('shared: conflict keeps both changes', r['o']['s1'].get('notes') == 'OTHERS' and r['o']['s1']['due'] == day(-20) and not r['busy'] and not r['left'] and not r['err'], r)
    r = go("()=>{W.n=0;W.getFail=true;W.before=(c,i)=>{if(c=='orders'&&!W.n++)W.st.orders[i].updatedAt='z'}}", ms=1500)
    check('shared: lost internet does not hang and keeps the typing', not r['busy'] and r['left'] == 1 and r['bad'] and not r['msg'], r)
    r = go("()=>{W.before=()=>{var e=new Error('x');e.code='permission-denied';return e}}")
    check('shared: refused save keeps the typing', not r['busy'] and r['left'] == 1 and not r['msg'], r)
    for st in ('closed', 'cancel'):
        r = go("()=>{Object.assign(W.st.orders.s1,{status:'%s',updatedAt:'q'});W.emit('orders')}" % st)
        check(f'shared: nothing written on an order that became {st}', not r['o']['s1']['due'] and not r['msg'] and '3001' in r['bad'], r)
    d = data(); d['orders'].append(order('s9', '3009', 'steel', [(5, 'none'), (6, 'tbc')]))
    r = go("()=>{W.st.orders.s9.items[1].finish='none';W.st.orders.s9.updatedAt='q';W.emit('orders')}", d, lambda p: p.p.select_option('[aria-label="التشطيب 3009"]', 'galv'))
    check('shared: finish set by somebody else is not replaced', [i['finish'] for i in r['o']['s9']['items']] == ['none', 'none'] and not r['msg'], r)
    r = go("()=>{W.st.mats.m1.expected='2030-01-01';W.st.mats.m1.updatedAt='q';W.emit('mats')}", None, lambda p: (p.e("FM.m='mat';render()"), p.p.fill('.fm-h input', day(-5))))
    check('shared: arrival date set by somebody else is not replaced', r['m']['m1']['expected'] == '2030-01-01' and not r['msg'], r)
    # the answer comes after the waiting stopped, and more was typed meanwhile
    p = shared(br, base); p.p.fill('[aria-label="العميل 3003"]', 'NEWCO'); p.p.evaluate("()=>{W.before=(c,i)=>c=='orders'?new Promise(r=>W.go=r):null}")
    p.e("window.__st=setTimeout;window.setTimeout=function(f,t){return window.__st(f,t===20000?300:t)};0"); p.p.click('.fm-sv'); p.p.wait_for_timeout(900)
    check('shared: no answer frees the sheet', not p.e('FM.busy') and p.e('fmDirty()') == 1 and p.e('FM.bad') != '')
    p.p.fill('[aria-label="ميعاد التسليم 3003"]', day(-8)); p.p.evaluate('()=>{W.before=null;W.go()}'); p.p.wait_for_timeout(500)
    check('shared: a late answer keeps what was typed after it', p.p.evaluate('W.st.orders.s3.client') == 'NEWCO' and p.e('FM.v.s3.due') == day(-8) and p.e('FM.v.s3.client') is None and p.e('FM.bad') == '', p.e('[FM.v,FM.bad,FM.msg]'))
    p.close()
    # every division button filters its own sheet
    p = Page(br, base)
    for t in ('schedule', 'tracking', 'attention', 'fill'):
        p.e(f"S.dv='all';S.tab='{t}';render()"); n = p.p.locator('#view .chip', has_text='BRACKET').first; n.click(); p.p.wait_for_timeout(200)
        check(f'division button works in {t}', p.e('S.dv') == 'bracket' and '3001' not in p.text() and not p.err, p.err)
    p.close()
    # the workshop lists show every open order, however many there are
    d = data(); d['orders'] += [order(f'z{i}', str(4000 + i), 'steel', [(3, 'none')]) for i in range(60)]
    p = Page(br, base, d=d); p.e("S.tab='shop';render()"); tot = p.e("V.list.filter(x=>!x.closed&&x.o.status!=='hold'&&swRows('prod',x).length).length"); p.e("DVP='all';swReset('prod');render()")
    check('workshop production list shows every order', tot > 60 and p.p.locator('.sw-o').count() == tot and '4059' in p.text(), [tot, p.p.locator('.sw-o').count()])
    p.e("openGalvSend()"); p.p.wait_for_timeout(200); check('send-to-galvanizing list shows every order', '4059' in p.text('body') and not p.err, p.err)
    p.close()
    d = data(); d['orders'].append(order('zf', '4100', 'steel', [(3, 'none')])); it = d['orders'][-1]['items'][0]['id']
    d['prod'].append({'id': 'pzf', 'orderId': 'zf', 'date': day(1), 'type': 'prod', 'lines': [{'itemId': it, 'qty': 3}]})
    p = Page(br, base, d=d); p.e("S.tab='shop';DVP='all';swReset('prod');render()"); p.p.fill('#sw-q', '4100')
    check('a fully produced order says so', 'اتنتج بالكامل' in p.p.locator('.sw-list').inner_text(), p.p.locator('.sw-list').inner_text()); p.close()
    d['orders'][-1]['status'] = 'hold'; p = Page(br, base, d=d); p.e("S.tab='shop';DVP='all';swReset('prod');render()"); p.p.fill('#sw-q', '4100')
    check('an order on hold is not called fully produced', 'اتنتج بالكامل' not in p.p.locator('.sw-list').inner_text()); p.close()
    # order states on the workshop screen
    d = data(); d['orders'] += [order('h1', '5001', 'steel', [(4, 'none')]), order('h2', '5002', 'steel', [(4, 'none')], status='hold', holdReason='mat', holdNote='', holdDate=day(5))]
    p = Page(br, base, d=d, size=(390, 800)); g = lambda i: p.e(f"stOf(V.by.{i})"); od = lambda i: [x for x in p.store()['orders'] if x['id'] == i][0]
    row = lambda no: p.p.locator('.osx-r', has_text=no)
    p.e("S.tab='shop';DVP='all';swReset('');render()"); p.p.click('.osx-b'); p.p.wait_for_timeout(200)
    check('states: three groups', [g('h1'), g('h2'), g('s1')] == ['new', 'hold', 'prod'] and p.p.locator('.osx-r').count() == 6, [g('h1'), g('h2'), g('s1')])
    check('states: hold date and days are shown', '5 أيام' in row('5002').inner_text(), row('5002').inner_text())
    row('5001').get_by_text('بدأ الإنتاج').click(); p.p.fill('#bg-d', day(-2)); p.p.click('#panel .primary'); p.p.wait_for_timeout(200)
    check('states: a future start is refused', not od('h1').get('begun'))
    p.p.fill('#bg-d', day(2)); p.p.click('#panel .primary'); p.p.wait_for_timeout(300)
    check('states: start by hand', od('h1')['begun'] == day(2) and g('h1') == 'prod' and p.e('V.by.h1.started') == day(2) and p.e('V.by.h1.t.prod') == 0)
    row('5001').get_by_text('إيقاف الأوردر').click(); p.p.select_option('#hd-why', 'cust'); p.p.fill('#hd-date', day(1)); p.p.click('#panel .primary'); p.p.wait_for_timeout(300)
    check('states: hold saved with its date', [od('h1')[k] for k in ('status', 'holdReason', 'holdDate')] == ['hold', 'cust', day(1)] and g('h1') == 'hold', od('h1'))
    b = row('5001').locator('.bar .primary'); b.click(); b.click(); p.p.wait_for_timeout(300); o = od('h1')
    check('states: resume keeps the history and the start', o['status'] == 'active' and o['holdLog'] == [dict(reason='cust', note='', **{'from': day(1), 'to': day()})] and g('h1') == 'prod', o)
    b = row('5001').get_by_text('لم يبدأ'); b.click(); row('5001').get_by_text('اضغط تاني').click(); p.p.wait_for_timeout(300); check('states: back to not started', g('h1') == 'new' and not od('h1')['begun'])
    check('states: all in the log', len(p.store()['log']) == 4 and not p.err, [p.store()['log'], p.err])
    check('states: no sideways scroll', p.e('document.documentElement.scrollWidth-innerWidth') <= 0)
    p.p.fill('#st-q', '5002'); check('states: search', p.p.locator('.osx-r').count() == 1); p.close()
    d['orders'][-2].update(begun=day(3), holdLog=[{'reason': 'draw', 'note': '', 'from': day(9), 'to': day(8)}]); p = Page(br, base, 'en', d=d); p.e("S.tab='shop';DVP='all';SWS.on=true;render()"); x = p.text()
    check('states: no Arabic in English', not AR.search(x) and 'On hold since' in x and not p.err, [l for l in x.split('\n') if AR.search(l)])
    p.e("holdDialog(orderOf('h1'),closeModal)"); x = p.p.evaluate("document.getElementById('panel').innerText"); check('states: no Arabic in the hold form', not AR.search(x), x)
    p.e("beginDialog(orderOf('h1'))"); x = p.text('#panel'); check('states: no Arabic in the start form', not AR.search(x), x); p.close()
    p = shared(br, base, d); p.e("S.tab='shop';DVP='all';SWS.on=true;render()")
    p.p.evaluate("()=>{W.before=(c,i)=>{if(c=='orders'){W.st.orders[i].notes='OTHERS';W.st.orders[i].updatedAt='z'}}}"); p.e("stResume('h2')"); p.p.wait_for_timeout(500); o = p.p.evaluate('W.st.orders.h2')
    check('states shared: never over somebody else\'s change', o['status'] == 'hold' and o['notes'] == 'OTHERS' and not p.p.evaluate('Object.keys(W.st.log||{}).length'), o)
    p.p.evaluate("()=>{W.before=null;W.emit('orders')}"); p.p.wait_for_timeout(200); p.e("stResume('h2')"); p.p.wait_for_timeout(500); o = p.p.evaluate('W.st.orders.h2')
    check('states shared: saved on the newest copy', o['status'] == 'active' and o['notes'] == 'OTHERS' and not p.err, [o, p.err])
    p.p.evaluate("()=>{var s=document.getElementById('pinscrim');if(s)s.remove();W.lat=900}"); p.e("stSave('s2',()=>true,o=>{o.begun=today()},'x')"); p.e("holdDialog(orderOf('h1'),closeModal)"); p.p.fill('#hd-note', 'KEEP'); p.p.click('#panel .primary'); p.p.wait_for_timeout(1500)
    check('states shared: a slow save leaves another form open', p.p.input_value('#hd-note') == 'KEEP' and p.p.evaluate('W.st.orders.s2.begun') == day() and p.p.evaluate('W.st.orders.h1.status') == 'active')
    p.p.evaluate("()=>{W.lat=0}"); p.e("closeModal()"); p.p.evaluate("()=>{var s=document.getElementById('pinscrim');if(s)s.remove()}")
    p.p.evaluate("()=>{window.MX_SHARED.role='shop'}"); p.e('render()'); check('states shared: only a manager gets the buttons', p.p.locator('.osx-r').count() > 0 and p.p.locator('.osx-r .btn').count() == 0)
    p.p.evaluate("()=>{window.MX_SHARED.p=['state'];W.opt=null;var d=W.db.doc;W.db.doc=p=>{var x=d(p),s=x.set;x.set=(a,o)=>{if(p.startsWith('orders/'))W.opt=o;return s(a,o)};return x}}"); p.e('render()'); n = p.p.locator('.osx-r .btn').count(); p.e("stResume('h2');stSave('h1',()=>true,o=>{o.status='hold'},'x')"); p.p.wait_for_timeout(400)
    check('states shared: the permission gives the buttons and saves the state only', n > 0 and (p.p.evaluate('W.opt') or {}).get('state') is True, [n, p.p.evaluate('W.opt')]); p.close()
    p = Page(br, base, d=d); p.e("D.orders.filter(o=>o.id=='s2')[0].begun=today();compute()")
    check('states: a start today does not change the report of an earlier day', p.e("(function(){var x=drSnap(addDays(today(),-3)).filter(x=>x.o.id=='s2')[0];return [x.st,x.lastMove,x.started]})()") == ['new', '', ''])
    def form(v):
        p.e("openOrder('h2')"); p.p.select_option('#o-status', v); b = p.p.locator('#panel .btn.primary').last; b.click(); p.p.wait_for_timeout(200)
        if p.p.locator('#panel .msg.warn').count(): b.click(); p.p.wait_for_timeout(300)
        return [x for x in p.store()['orders'] if x['id'] == 'h2'][0]
    o = form('active'); check('states: the order form ends a hold properly', o['status'] == 'active' and o['holdDate'] == '' and o['holdLog'][-1]['from'] == day(5), o)
    o = form('hold'); check('states: a hold from the order form gets its date', o['status'] == 'hold' and o['holdDate'] == day() and not p.err, [o, p.err]); p.close()
    p = shared(br, base); p.e("window.__o=Object.assign({},orderOf('s1'))")
    p.p.evaluate("()=>{W.st.orders.s1.status='hold';W.st.orders.s1.updatedAt='z'}"); p.e("ordSave(__o,Object.assign({},__o,{due:'2030-01-01'}),function(){window.__said=1})"); p.p.wait_for_timeout(400)
    check('an old copy never wipes a hold', p.p.evaluate("[W.st.orders.s1.status,W.st.orders.s1.due,!!window.__said]") == ['hold', '', False])
    s = open(os.path.join(ROOT, 'index.html'), encoding='utf8').read(); check('every order save names its starting copy', "persist('orders',ob)" not in s); p.close()
    # early warning and daily recording
    p = Page(br, base)
    check('order close to its date and not ready is flagged', p.e("V.by.s2.attn.some(a=>a[0]==='risk')") and not p.e("V.by.s1.attn.some(a=>a[0]==='risk')"))
    check('daily recording', p.e("[recDay('steel').n,recDay('steel').last,recDay('bracket').last]") == [0, day(2), day(1)], p.e("[recDay('steel'),recDay('bracket')]")); p.close()

def main():
    tmp = tempfile.mkdtemp(); app = os.path.join(tmp, 'app'); shutil.copytree(ROOT, app, ignore=shutil.ignore_patterns('.git', 'tests'))
    f = os.path.join(app, 'index.html'); s = open(f, encoding='utf8', newline='').read(); k = "'use strict';\nvar COLS="; assert s.count(k) == 1
    open(f, 'w', encoding='utf8', newline='').write(s.replace(k, "'use strict';window.__e=function(s){return eval(s)};\nvar COLS="))
    H = type('H', (http.server.SimpleHTTPRequestHandler,), dict(log_message=lambda *a: None))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=app)); threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            br = pw.chromium.launch(channel='chrome', args=['--no-sandbox']); run(br, f'http://127.0.0.1:{srv.server_port}/'); br.close()
    finally: srv.shutdown(); shutil.rmtree(tmp)
    print('\nALL PASSED' if not FAILS else f'\n{len(FAILS)} FAILED: ' + '; '.join(FAILS)); return 1 if FAILS else 0
if __name__ == '__main__': sys.exit(main())
