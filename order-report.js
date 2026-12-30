/* METAPLEX – "تقرير للطباعة" add-on (Order report)
 * Opens a printable A4 report for one order: its drawings with quantities
 * (ordered / produced / galvanizing / delivered / remaining) and its materials
 * with a "Delivery date" column to fill in by hand or on screen, for following up
 * with the production team.
 * Reads data through window.MX_APP.report(). The only thing it can change is the
 * materials' expected arrival date, and only when "حفظ المواعيد في السيستم" is pressed.
 */
(function () {
  'use strict';
  function TM(t) { return window.__trMsg ? window.__trMsg(t) : t; }

  function p2(v) { return String(v).padStart(2, '0'); }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }
  function fmtDate(iso) {
    var p = String(iso || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : (iso || '');
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // Zero prints as an empty cell, so the production team's figures can be written in by hand.
  function num(v) {
    var x = Math.round((Number(v) || 0) * 100) / 100;
    if (x === 0) return '';
    return x.toLocaleString('en-US');
  }
  function app() { return window.MX_APP && window.MX_APP.report ? window.MX_APP : null; }
  function images() {
    var p = window.MX_PR_PDF || {};
    return { logo: p.logo || '', footer: p.footer || '' };
  }
  // Printed reports are in English only.
  function th(en, ar, w) {
    return '<th' + (w ? ' style="width:' + w + '"' : '') + '>' + en + '</th>';
  }
  var FIN_EN = { galv: 'Galvanized', powder: 'Powder coat', epoxy: 'Epoxy', paint: 'Paint', none: 'No finish', tbc: '' };
  var ST_EN = { new: 'New', prod: 'In production', galv: 'At galvanizing', back: 'Back from galvanizing', pack: 'Cleaning / packing / QC',
    ready: 'Ready for delivery', part: 'Partly delivered', done: 'Delivered', hold: 'On hold', cancel: 'Cancelled' };
  function finEn(c) { return c.finishKey in FIN_EN ? FIN_EN[c.finishKey] : (/[\u0600-\u06FF]/.test(c.finish || '') ? '' : (c.finish || '')); }
  function stEn(r) { return ST_EN[r.st] || (/[\u0600-\u06FF]/.test(r.status || '') ? '' : (r.status || '')); }
  function divEn(r) { return r.div === 'bracket' ? 'BRACKET' : (r.div ? 'Steel' : '—'); }

  /* orders for the switcher: open ones first, then by number */
  function orderList() {
    var a = app(), d = a && a.data ? a.data() : {};
    return (d.orders || []).map(function (o) {
      var closed = o.status === 'closed' || o.status === 'cancel';
      return { id: o.id, no: o.no || '', label: (o.no || '') + ' · ' + (o.site || o.title || ''), closed: closed };
    }).sort(function (x, y) {
      return (x.closed === y.closed ? 0 : (x.closed ? 1 : -1)) || x.no.localeCompare(y.no, 'en', { numeric: true });
    });
  }

  function sys(v) { var t = num(v); return t ? '<div class="sys">' + t + '</div>' : ''; }
  // (kept for other uses) small grey figure.
  function dm(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); return m ? m[3] + '/' + m[2] : ''; }
  // A progress box: what the system has recorded, one line per date ("20 · 16/12"), then empty lines to write the next ones by hand.
  function slot2(list, qty) {
    list = list || [];
    var got = list.reduce(function (s, e) { return s + (Number(e.qty) || 0); }, 0);
    var done = qty > 0 && got >= qty;
    var blanks = done ? Math.max(0, 2 - list.length) : Math.max(1, 2 - list.length);
    var lines = list.map(function (e, i) { return '<div class="sl rec">' + num(e.qty) + (e.date ? ' · ' + dm(e.date) : '') + (done && i === list.length - 1 ? ' <span class="ok">✓</span>' : '') + '</div>'; });
    for (var i = 0; i < blanks; i++) lines.push('<div class="sl"></div>');
    return '<td class="e2' + (done ? ' done' : '') + '">' + lines.join('') + '</td>';
  }
  // "Left" box: what is still to deliver (Qty − Delivered), big and bold; ✓ when all is delivered.
  function leftCell(c) {
    if (!c) return '<td class="lf"></td>';
    var q = Number(c.qty) || 0, left = Math.max(0, Number(c.remain) || 0);
    return '<td class="c lf' + (q > 0 && left <= 0 ? ' done' : '') + '">' + (q > 0 && left <= 0 ? '<span class="ok">✓</span>' : num(left)) + '</td>';
  }
  // "Delivery date" box: the open planned batches (qty still to come · date, LATE when the date passed), then the rest with no date
  // ("6 · ____": write its date by hand, or type it here and save it to the system), then an empty line to split or re-date.
  function planCell(c, ro) {
    if (!c) return slot2([], 1);
    var q = Number(c.qty) || 0, left = Math.max(0, Number(c.remain) || 0);
    if (q > 0 && left <= 0) return '<td class="e2 done"><div class="sl na">—</div></td>';
    var lines = (c.plan || []).map(function (b) {
      return '<div class="sl rec' + (b.late ? ' late' : '') + '">' + num(b.qty) + ' · ' + (dm(b.date) || '____') + (b.late ? ' <span class="lt">LATE</span>' : '') + '</div>';
    });
    var un = Math.round((Number(c.unplanned) || 0) * 100) / 100;
    if (un > 0) lines.push(ro ? '<div class="sl un"><b>' + num(un) + '</b> · <span class="dl0"></span></div>' :
      '<div class="sl un"><b class="pv pq-pv">' + num(un) + '</b><input type="number" class="pq" min="1" max="' + un + '" step="1" value="' + un + '" data-max="' + un + '" data-item="' + esc(c.id) + '" aria-label="الكمية">' +
      ' · <input type="date" class="pdt" data-item="' + esc(c.id) + '" aria-label="ميعاد تسليمها"><span class="pv dl"></span></div>');
    var blanks = Math.max(un > 0 ? 0 : 1, 2 - lines.length);
    if (un > 0 && lines.length < 3) blanks = Math.max(blanks, 1);
    for (var i = 0; i < blanks; i++) lines.push('<div class="sl"></div>');
    return '<td class="e2 pl">' + lines.join('') + '</td>';
  }
  function itemsTable(r, manual) {
    var anyGv = r.rows.some(function (c) { return c.gv; });
    var head, cols, body, foot = '', blank = '';
    if (manual) {
      // The galvanizing columns are always there to fill in; a row gets "—" only when its finish is set and is not galvanizing.
      anyGv = r.div !== 'bracket' || anyGv;
      // Follow-up copy: each progress box lists the recorded entries (qty · date) and leaves lines to write the next ones.
      head = '<tr>' + th('#', '', '3.5%') + th('Drawing', 'الرسمة') + th('Finish', 'التشطيب', '8%') + th('Qty', 'المطلوب', '5.5%') +
        th('Produced', 'جهز / اتنتج', '10%') + (anyGv ? (r.div === 'bracket' ? th('Sent Powder', 'راح بودر', '10%') : th('Sent Galv.', 'راح جلفنة', '10%')) + th('Back', 'رجع', '9%') : '') +
        th('Delivered', 'اتسلّم', '10%') + th('Left', 'باقي', '6%') + th('Delivery date', 'ميعاد تسليم الباقي', '13%') + th('Notes', 'ملاحظة', '7%') + '</tr>';
      cols = anyGv ? 11 : 9;
      body = r.rows.map(function (c, i) {
        return '<tr class="w"><td class="c">' + (i + 1) + '</td><td>' + esc(c.name) + '</td><td class="c">' + esc(finEn(c)) + '</td><td class="c b">' + num(c.qty) +
          '</td>' + slot2(c.ev && c.ev.prod, c.qty) + (!anyGv ? '' : c.gv || !c.finish ? slot2(c.ev && c.ev.sent, c.qty) + slot2(c.ev && c.ev.ret, c.qty) : '<td class="c na">—</td><td class="c na">—</td>') +
          slot2(c.ev && c.ev.deliv, c.qty) + leftCell(c) + planCell(c, r.locked) + '<td></td></tr>';
      }).join('');
      for (var k = 0; k < 3; k++) blank += '<tr class="w blank">' + new Array(5).join('<td></td>') + new Array(anyGv ? 5 : 3).join(slot2([], 1)) + leftCell(null) + planCell(null) + '<td></td></tr>';
    } else {
      head = '<tr>' + th('#', '', '4%') + th('Drawing', 'الرسمة') + th('Finish', 'التشطيب', '10%') + th('Order Qty', 'المطلوب', '8%') +
        th('Produced', 'اتنتج', '8%') + (anyGv ? (r.div === 'bracket' ? th('At Powder', 'عند البودر', '8%') : th('At Galv.', 'عند الجلفنة', '8%')) + th('Back', 'راجع', '7%') : '') +
        th('Delivered', 'اتسلّم', '8%') + th('Ready', 'جاهز', '7%') + th('Left to deliver', 'متبقي تسليم', '9%') + '</tr>';
      cols = anyGv ? 10 : 8;
      var t = { qty: 0, prod: 0, out: 0, ret: 0, deliv: 0, ready: 0, remain: 0 };
      body = r.rows.map(function (c, i) {
        Object.keys(t).forEach(function (k) { if ((k !== 'out' && k !== 'ret') || c.gv) t[k] += Number(c[k]) || 0; });
        return '<tr><td class="c">' + (i + 1) + '</td><td>' + esc(c.name) + '</td><td class="c">' + esc(finEn(c)) + '</td><td class="c b">' + num(c.qty) +
          '</td><td class="c">' + num(c.prod) + '</td>' + (anyGv ? '<td class="c">' + (c.gv ? num(c.out) : '—') + '</td><td class="c">' + (c.gv ? num(c.ret) : '—') + '</td>' : '') +
          '<td class="c">' + num(c.deliv) + '</td><td class="c">' + num(c.ready) + '</td><td class="c b">' + (c.qty > 0 && c.remain <= 0 ? '✓' : num(c.remain)) + '</td></tr>';
      }).join('');
      foot = '<tr class="tot"><td></td><td>Total</td><td></td><td class="c">' + num(t.qty) + '</td><td class="c">' + num(t.prod) + '</td>' +
        (anyGv ? '<td class="c">' + num(t.out) + '</td><td class="c">' + num(t.ret) + '</td>' : '') +
        '<td class="c">' + num(t.deliv) + '</td><td class="c">' + num(t.ready) + '</td><td class="c">' + (t.qty > 0 && t.remain <= 0 ? '✓' : num(t.remain)) + '</td></tr>';
    }
    if (!r.rows.length) body = '<tr class="empty"><td colspan="' + cols + '">No drawings registered</td></tr>';
    return '<table class="t"><thead>' + head + '</thead><tbody>' + body + blank + foot + '</tbody></table>';
  }

  function dateCell(id, val, ro) {
    var ok = /^\d{4}-\d{2}-\d{2}$/.test(val || '');
    if (!ok && !ro) return '<td class="c dtc"><input type="date" class="dt" data-id="' + esc(id) + '" data-was="" value="">' +
      '<span class="pv">' + esc(val || '') + '</span></td>';
    return '<td class="c dtc">' + (ro ? '' : '<input type="date" class="dt" data-id="' + esc(id) + '" data-was="' + esc(val) + '" value="' + esc(val) + '">') +
      '<span class="pv">' + esc(val ? fmtDate(val) : '') + '</span></td>';
  }
  function matRow(m, i, ro, manual) {
    var sh = Math.round((Number(m.short) || 0) * 100) / 100;
    var name = '<td>' + esc(m.name) + (m.item ? '<div class="sub">' + esc(m.item) + '</div>' : '') + '</td>';
    var notes = '<td class="nt" contenteditable data-was="' + esc((m.notes || '').trim()) + '">' + esc(m.notes) + '</td>';
    if (manual) {
      return '<tr class="w' + (sh > 0 ? '' : ' full') + '"><td class="c n">' + (i + 1) + '</td><td class="c">' + esc(m.code) + '</td>' + name +
        '<td class="c">' + esc(m.unit) + '</td><td class="c b">' + num(m.required) + (sh > 0 ? '<div class="sub red">Short ' + num(sh) + '</div>' : '<div class="sub ok">✓ Received</div>') +
        '</td>' + (sh > 0 ? dateCell(m.id, m.expected, ro) : '<td class="c na">—</td>') + '<td></td><td class="c">' + sys(m.received) + '</td>' + notes + '</tr>';
    }
    return '<tr' + (sh > 0 ? '' : ' class="full"') + '><td class="c n">' + (i + 1) + '</td><td class="c">' + esc(m.code) + '</td>' + name +
      '<td class="c">' + esc(m.unit) + '</td><td class="c">' + num(m.required) +
      '</td><td class="c">' + num(m.received) + '</td><td class="c b' + (sh > 0 ? ' red' : '') + '">' + (sh > 0 ? num(sh) : '✓') +
      '</td><td class="c">' + esc(m.reqDate ? fmtDate(m.reqDate) : '—') + '</td>' +
      (sh > 0 ? dateCell(m.id, m.expected, ro) : '<td class="c ok">Received</td>') + notes + '</tr>';
  }
  function blankMatRow(manual) {
    if (manual) return '<tr class="blank w"><td class="c n"></td>' + new Array(9).join('<td contenteditable></td>') + '</tr>';
    return '<tr class="blank"><td class="c n"></td><td class="c" contenteditable></td><td contenteditable></td><td class="c" contenteditable></td><td class="c" contenteditable></td>' +
      '<td class="c" contenteditable></td><td class="c" contenteditable></td><td class="c" contenteditable></td><td class="c dtc"><span class="pv"></span></td><td class="nt" contenteditable></td></tr>';
  }
  function matsTable(r, shortOnly, manual) {
    var head = manual ?
      '<tr>' + th('#', '', '4%') + th('Code', 'الكود', '8%') + th('Material', 'الخامة') + th('Unit', 'الوحدة', '6%') + th('Required', 'المطلوب', '9%') +
        th('Promised date', 'موعد التوريد', '13%') + th('Arrived on', 'وصلت يوم', '12%') + th('Qty arrived', 'الكمية اللي وصلت', '10%') + th('Notes', 'ملاحظات', '13%') + '</tr>' :
      '<tr>' + th('#', '', '4%') + th('Code', 'الكود', '8%') + th('Material', 'الخامة') + th('Unit', 'الوحدة', '6%') + th('Required', 'المطلوب', '8%') +
        th('Received', 'المستلم', '8%') + th('Short', 'الناقص', '7%') + th('Requested', 'اتطلب', '9%') + th('Delivery Date', 'موعد التوريد', '13%') + th('Notes', 'ملاحظات', '14%') + '</tr>';
    var cols = manual ? 9 : 10;
    var list = r.mats.filter(function (m) { return !shortOnly || Math.round(m.short * 100) > 0; });
    list.sort(function (a, b) { return (Math.round(a.short * 100) > 0 ? 0 : 1) - (Math.round(b.short * 100) > 0 ? 0 : 1); });
    var body = list.length ? list.map(function (m, i) { return matRow(m, i, r.locked, manual); }).join('') :
      '<tr class="empty"><td colspan="' + cols + '">' + (r.mats.length ? 'All materials received' : 'No materials registered') + '</td></tr>';
    if (manual) for (var k = 0; k < 3; k++) body += blankMatRow(true);
    return '<table class="t m"><thead>' + head + '</thead><tbody id="or-mats">' + body + '</tbody></table>';
  }
  function followLog() {
    var rows = '';
    for (var i = 0; i < 8; i++) rows += '<tr class="w"><td></td><td></td><td></td><td></td></tr>';
    return '<h2>Follow-up log</h2><table class="t log"><thead><tr>' + th('Date', 'التاريخ', '14%') + th('Drawing / Material', 'الرسمة / الخامة', '24%') +
      th('Update', 'اللي حصل') + th('By', 'مين', '14%') + '</tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function sheetHTML(r, shortOnly, manual) {
    var img = images();
    var shortN = r.mats.filter(function (m) { return Math.round(m.short * 100) > 0; }).length;
    var noDate = r.mats.filter(function (m) { return Math.round(m.short * 100) > 0 && !m.expected; }).length;
    return '<table class="pg"><tbody><tr><td>' + (img.logo ? '<img class="logo" src="' + img.logo + '" alt="METAPLEX">' : '<div class="logo-t">METAPLEX STEEL</div>') +
      '<h1>' + (manual ? 'ORDER FOLLOW-UP SHEET' : 'ORDER REPORT') + '</h1>' +
      '<div class="info">' +
      '<b>Order No. </b><span class="big">' + esc(r.no) + '</span>' +
      '<b>Print date </b><span>' + fmtDate(today()) + '</span>' +
      '<b>Project </b><span>' + esc(r.project || '—') + '</span>' +
      '<b>Client </b><span>' + esc(r.client || '—') + '</span>' +
      (r.title && r.title !== r.project ? '<b>Description </b><span class="wide">' + esc(r.title) + '</span>' : '') +
      '<b>PDO date </b><span>' + esc(r.pdoDate ? fmtDate(r.pdoDate) : '—') + '</span>' +
      '<b>Required delivery </b><span class="b">' + esc(r.due ? fmtDate(r.due) : '') + (r.due ? '' : '<span class="fill"></span>') + '</span>' +
      '<b>Division </b><span><bdi>' + esc(divEn(r)) + '</bdi>' + (r.owner ? ' · <bdi>' + esc(r.owner) + '</bdi>' : '') + '</span>' +
      '<b>Status </b><span>' + esc(stEn(r)) + (r.locked ? ' 🔒' : '') + '</span>' +
      '</div>' +
      (manual ? '<div class="key">Each box shows what is recorded in the system as <b>qty · date</b>. Write new updates on the empty lines the same way (e.g. 8 · 9/12). No room left: continue in the Follow-up log. <b>Left</b> = Qty − Delivered. <b>Delivery date</b> = when the rest goes to site: <b>6 · 25/12</b> is planned, <b>6 · ____</b> has no date yet — write it (to split: 4 · 25/12 and 2 · 30/12 on the next line).</div>' : '') +
      '<h2>Drawings &amp; Quantities</h2>' + itemsTable(r, manual) +
      '<h2>Materials' +
      (shortN ? '<span class="tag"><bdi>Short ' + shortN + (noDate ? ' · No date ' + noDate : '') + '</bdi></span>' : '') + '</h2>' +
      matsTable(r, shortOnly, manual) +
      '<div class="end">' + (manual ? followLog() :
        '<div class="notes"><b>Production notes </b><div class="ln" contenteditable></div><div class="ln" contenteditable></div><div class="ln" contenteditable></div></div>') +
      '<div class="sig"><div>Production <span></span></div><div>Store <span></span></div><div>Approved by <span></span></div></div></div>' +
      '</td></tr></tbody><tfoot><tr><td><div class="fsp"></div></td></tr></tfoot></table>' +
      (img.footer ? '<img class="foot" src="' + img.footer + '" alt="">' : '');
  }
  function pageCSS(r) {
    var no = r ? String(r.no).replace(/[^\w\u0600-\u06FF .\/-]/g, '') : '';
    return '@page{@top-right{content:"Order ' + no + ' · Page " counter(page) " / " counter(pages);font:9px Arial;color:#555}}';
  }

  function buildHTML(orderId) {
    var a = app(), r = a ? a.report(orderId) : null;
    var opts = orderList().map(function (o) {
      return '<option value="' + esc(o.id) + '"' + (o.id === orderId ? ' selected' : '') + '>' + esc(o.label) + (o.closed ? ' (مقفول/ملغي)' : '') + '</option>';
    }).join('');
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Order Report ' + esc(r ? r.no : '') + '</title>' +
      '<style>' +
      '@page{size:A4;margin:10mm 10mm 0 10mm}' +
      '*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;padding:12px 18px 150px}' +
      'small{display:block;font-size:.78em;font-weight:400;opacity:.85}' +
      '.logo{width:210px;display:block}.logo-t{font-size:22px;font-weight:700;color:#B5481A}' +
      'h1{text-align:center;font-size:20px;margin:4px 0 12px;letter-spacing:1px}h1 small{display:inline;margin-inline-start:8px;font-size:15px}' +
      'h2{font-size:14px;margin:16px 0 6px;border-bottom:2px solid #1E2433;padding-bottom:3px;display:flex;align-items:baseline;gap:8px}h2 small{display:inline;font-size:12px}' +
      'h2 .tag{margin-inline-start:auto;font-size:11.5px;color:#B00020;font-weight:700}' +
      '.info{display:grid;grid-template-columns:150px 1fr 160px 1fr;gap:5px 8px;font-size:12.5px;border:1px solid #9AA0AA;border-radius:4px;padding:8px}' +
      '.info b small{display:inline;margin-inline-start:4px;color:#555}.info .big{font-size:15px;font-weight:700}.info .wide{grid-column:span 3}.b{font-weight:700}' +
      'table.t{width:100%;border-collapse:collapse;font-size:11.5px}' +
      '.t th{background:#1E2433;color:#fff;padding:5px 4px;border:1px solid #9AA0AA;font-size:11px;vertical-align:middle}.t th small{font-size:10px}' +
      '.t td{border:1px solid #9AA0AA;padding:5px 4px;vertical-align:middle}.t tbody tr:nth-child(even){background:#F2F4F7}' +
      '.t td.c{text-align:center}.t .sub{font-size:10px;color:#555}.t .red{color:#B00020}.t .ok{color:#1F7A3A;font-size:10.5px}' +
      '.t tr.tot td{font-weight:700;background:#E6E9EF}.t tr{page-break-inside:avoid}.empty td{text-align:center;color:#777}' +
      '.t tr.full td{color:#555}' +
      '.dtc{min-width:92px}.dt{width:100%;font-size:11.5px;padding:2px;border:1px solid #bbb;border-radius:4px}.dt.ch{background:#FFF3C4;border-color:#E0A800}' +
      '.pv{display:none}.dtc .pv:only-child{display:block;min-height:16px}.nt{min-width:70px}' +
      '.sys{font-size:9px;color:#888;font-weight:400;line-height:1;text-align:left}.na{color:#bbb}.fill{display:inline-block;min-width:110px;border-bottom:1px dotted #555;height:14px}' +
      '.key{font-size:10.5px;color:#555;margin:6px 0 0}.key .sys{display:inline-block;border:1px solid #ccc;padding:1px 4px;margin-inline-end:4px}' +
      '.t td.lf{font-size:16px;font-weight:700;background:#E9EDF3;-webkit-print-color-adjust:exact;print-color-adjust:exact}.t td.lf.done{font-size:13px}' +
      '.e2 .rec.late{color:#B00020}.e2 .lt{font-size:8.5px;font-weight:700;border:1px solid #B00020;border-radius:3px;padding:0 2px;vertical-align:1px}.e2 .dl0{display:inline-block;width:38px;border-bottom:1px solid #555;height:4mm;vertical-align:-1mm}' +
      '.e2 .un{white-space:nowrap}.e2 .un .pq-pv{display:none}.pq{width:34px;font-size:11px;padding:1px}.pdt{width:96px;font-size:10.5px;padding:1px}.pdt.ch,.pq.ch{background:#FFF3C4}.e2 .un .pv.dl:not(:empty){display:inline;font-weight:700}' +
      '.t tr.w td.e2{height:12mm;padding:0 3px;vertical-align:top}.e2 .sl{height:6mm;line-height:6mm;font-size:11.5px;text-align:center}.e2 .sl+.sl{border-top:1px dotted #9AA0AA}.e2 .rec{font-weight:700;color:#111}' +
      '.t tr.w td{height:9mm}.t.log td{height:9mm}h2{break-after:avoid}.end{break-inside:avoid}' +
      '.notes{margin-top:14px;font-size:12.5px}.notes .ln{border-bottom:1px dotted #777;min-height:24px;padding:4px 2px}' +
      '.sig{display:flex;justify-content:space-between;gap:20px;margin-top:26px;font-size:12.5px}.sig div{flex:1}.sig small{display:inline;margin-inline-start:4px;color:#555}' +
      '.sig span{display:block;border-bottom:1px solid #333;height:26px}' +
      '.foot{position:fixed;left:0;right:0;bottom:0;width:100%}' +
      'table.pg{width:100%;border-collapse:collapse}table.pg>tbody>tr>td,table.pg>tfoot>tr>td{padding:0;border:0}.fsp{height:0}' +
      '.tools{direction:rtl;position:sticky;top:0;background:#FFF7E8;border:1px solid #E8C98A;border-radius:8px;padding:10px;margin:0 0 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;z-index:2}' +
      '.tools button{background:#B5481A;color:#fff;border:0;border-radius:6px;padding:7px 12px;font-size:13px;cursor:pointer}' +
      '.tools button.sec{background:#fff;color:#333;border:1px solid #bbb}.tools button:disabled{opacity:.5;cursor:wait}' +
      '.tools select{padding:5px 7px;border:1px solid #bbb;border-radius:6px;font-size:13px;max-width:320px}.tools .hint{color:#666;width:100%}' +
      '[contenteditable]:focus{outline:2px solid #E8C98A}' +
      '@media print{.tools{display:none}body{padding:0}.fsp{height:42mm}[contenteditable]{outline:none}' +
      '.dt{display:none}.pv{display:block;min-height:16px}.pv:empty{border-bottom:1px dotted #555;margin:0 4px}' +
      '.pq,.pdt{display:none}.e2 .un .pv.dl:empty{display:inline-block;width:38px;border-bottom:1px solid #555;height:4mm;vertical-align:-1mm}.e2 .un .pq-pv{display:inline}.e2 .un .pv.dl{display:inline;min-height:0;margin:0}' +
      '.t th{-webkit-print-color-adjust:exact;print-color-adjust:exact}.t tbody tr:nth-child(even),.t tr.tot td{-webkit-print-color-adjust:exact;print-color-adjust:exact}}' +
      '</style><style id="or-pagecss">' + pageCSS(r) + '</style></head><body>' +
      '<div class="tools">' +
      '<label>الأوردر: <select id="or-order">' + opts + '</select></label>' +
      '<label title="الأرقام المتسجلة بتتطبع بتاريخها، وتحتها سطور فاضية تكتب فيها الجديد"><input type="checkbox" id="or-manual" checked> ورقة متابعة يدوي</label>' +
      '<label><input type="checkbox" id="or-short"> الخامات الناقصة بس</label>' +
      '<button id="or-print">🖨️ طباعة / حفظ PDF</button>' +
      '<button id="or-save" class="sec" title="يحفظ مواعيد توريد الخامات، ومواعيد تسليم الباقي كدفعات تسليم للرسمة">💾 حفظ المواعيد في السيستم</button>' +
      '<button id="or-blank" class="sec" title="سطر فاضي في جدول الخامات تكتب فيه بالقلم">+ سطر فاضي</button>' +
      '<span id="or-msg" role="status" style="font-weight:700"></span>' +
      '<span class="hint">«ورقة متابعة يدوي»: في خانات الإنتاج والجلفنة والتسليم بيتطبع اللي متسجل في السيستم بتاريخه (الكمية · التاريخ)، وتحته سطور فاضية تكتب فيها الجديد بنفس الطريقة. شيل العلامة عشان تطبع تقرير بأرقام السيستم. موعد توريد الخامة وميعاد تسليم الباقي من كل رسمة (خانة Delivery date) تقدر تكتبهم هنا وتحفظهم في السيستم، أو تسيبهم فاضيين وتكتبهم بالقلم.</span>' +
      '</div>' +
      '<div id="or-sheet">' + (r ? sheetHTML(r, false, true) : '<p>Order not found. Close this window and open the report again from the order.</p>') + '</div>' +
      '</body></html>';
  }

  function wire(doc, orderId) {
    var $ = function (id) { return doc.getElementById(id); };
    var win = doc.defaultView;
    var cur = orderId;
    function say(t, ok) { var m = $('or-msg'); m.textContent = t; m.style.color = ok ? '#1F7A3A' : '#B00020'; }
    function inputs() { return [].slice.call(doc.querySelectorAll('.dt')); }
    function changed() { return inputs().filter(function (i) { return i.value !== i.getAttribute('data-was'); }); }
    // delivery dates typed for the undated rest of a drawing (qty · date), saved as delivery batches
    function plans() {
      return [].slice.call(doc.querySelectorAll('.pdt')).filter(function (d) { return d.value; }).map(function (d) {
        var q = d.parentNode.querySelector('.pq');
        return { itemId: d.getAttribute('data-item'), qty: Number(q && q.value) || 0, date: d.value, max: Number(q && q.getAttribute('data-max')) || 0 };
      });
    }
    // after a delivery date is saved: print it as "qty · dd/mm" and keep an input only for what is still without a date
    function markPlanSaved(p) {
      var d = doc.querySelector('.pdt[data-item="' + String(p.itemId).replace(/["\\]/g, '') + '"]');
      if (!d) return;
      var line = d.parentNode, rest = Math.round((p.max - p.qty) * 100) / 100;
      var rec = doc.createElement('div'); rec.className = 'sl rec'; rec.textContent = num(p.qty) + ' · ' + dm(p.date);
      line.parentNode.insertBefore(rec, line);
      if (rest > 0) {
        var q = line.querySelector('.pq'), pv = line.querySelector('.pq-pv'), dl = line.querySelector('.dl');
        q.value = rest; q.max = rest; q.setAttribute('data-max', rest); if (pv) pv.textContent = num(rest);
        d.value = ''; if (dl) dl.textContent = '';
      } else {
        var blank = doc.createElement('div'); blank.className = 'sl';
        line.parentNode.replaceChild(blank, line);
      }
    }
    function renumber() {
      [].forEach.call(doc.querySelectorAll('#or-mats tr:not(.blank)'), function (tr, i) { var c = tr.querySelector('.n'); if (c) c.textContent = i + 1; });
    }
    function render() {
      var a = app(), r = a ? a.report(cur) : null;
      $('or-pagecss').textContent = pageCSS(r);
      $('or-sheet').innerHTML = r ? sheetHTML(r, $('or-short').checked, $('or-manual').checked) : '<p>Order not found.</p>';
      doc.title = 'Order Report ' + (r ? r.no : '');
      if (r && r.locked) say('🔒 الأوردر مقفول: تقدر تطبع، بس المواعيد مش هتتحفظ في السيستم.', false);
    }
    function typed() {
      return [].some.call(doc.querySelectorAll('#or-sheet [contenteditable]'), function (e) { return e.textContent.trim() && e.textContent.trim() !== (e.getAttribute('data-was') || ''); });
    }
    function confirmLose() {
      if (plans().length) return win.confirm(TM('فيه مواعيد تسليم كتبتها وما اتحفظتش في السيستم. تكمل من غير حفظ؟'));
      if (!changed().length && typed()) return win.confirm(TM('الملاحظات اللي كتبتها في التقرير مش بتتحفظ في السيستم وهتتمسح لو غيّرت العرض. تكمل؟'));
      return !changed().length || win.confirm(TM('فيه مواعيد كتبتها وما اتحفظتش في السيستم. تكمل من غير حفظ؟'));
    }
    doc.addEventListener('input', function (e) {
      var t = e.target;
      if (!t.classList || !t.classList.contains('dt')) return;
      var pv = t.parentNode.querySelector('.pv');
      if (pv) pv.textContent = t.value ? fmtDate(t.value) : '';
      t.classList.toggle('ch', t.value !== t.getAttribute('data-was'));
      say('', true);
    });
    doc.addEventListener('input', function (e) {
      var t = e.target, row = t.parentNode;
      if (!t.classList || !(t.classList.contains('pdt') || t.classList.contains('pq'))) return;
      var d = row.querySelector('.pdt'), q = row.querySelector('.pq');
      row.querySelector('.dl').textContent = d.value ? dm(d.value) : '';
      row.querySelector('.pq-pv').textContent = num(q.value);
      d.classList.toggle('ch', !!d.value); q.classList.toggle('ch', String(q.value) !== q.getAttribute('data-max'));
      say('', true);
    });
    $('or-order').onchange = function () {
      if (!confirmLose()) { this.value = cur; return; }
      cur = this.value; say('', true); render();
    };
    $('or-manual').onchange = function () {
      if (!confirmLose()) { this.checked = !this.checked; return; }
      render();
    };
    $('or-short').onchange = function () {
      if (!confirmLose()) { this.checked = !this.checked; return; }
      render();
    };
    $('or-print').onclick = function () {
      if (changed().length || plans().length) say('تنبيه: فيه مواعيد ما اتحفظتش في السيستم (هتتطبع عادي).', false);
      win.focus(); win.print();
    };
    $('or-blank').onclick = function () {
      var body = $('or-mats'); if (!body) return;
      var empty = body.querySelector('tr.empty'); if (empty) empty.remove();
      body.insertAdjacentHTML('beforeend', blankMatRow($('or-manual').checked)); renumber();
    };
    $('or-save').onclick = function () {
      var a = app(), btn = this;
      if (!win.opener || win.opener.closed) { say('صفحة السيستم اتقفلت أو اتحدّثت. افتح التقرير تاني من تفاصيل الأوردر عشان تحفظ.', false); return; }
      if (!a || !a.setMatDates || !a.addPlan) { say('السيستم مقفول أو لسه بيحمّل. افتح التقرير تاني من تفاصيل الأوردر.', false); return; }
      var list = changed().map(function (i) { return { id: i.getAttribute('data-id'), date: i.value }; });
      var pl = plans();
      var bad = pl.filter(function (p) { return !(p.qty > 0) || p.qty > p.max; })[0];
      if (bad) { say('كمية ميعاد التسليم لازم تكون من 1 لحد ' + num(bad.max) + ' (الباقي من غير ميعاد).', false); return; }
      if (!list.length && !pl.length) { say('مفيش مواعيد جديدة تتحفظ.', true); return; }
      btn.disabled = true; say('جاري الحفظ…', true);
      var none = Promise.resolve({ saved: 0, total: 0, skipped: [] });
      (list.length ? a.setMatDates(cur, list) : none).then(function (m) {
        return (pl.length ? a.addPlan(cur, pl.map(function (p) { return { itemId: p.itemId, qty: p.qty, date: p.date }; })) : none).then(function (d) { return [m, d]; });
      }).then(function (res) {
        var saved = res[0].saved + res[1].saved, total = res[0].total + res[1].total;
        // delivery dates that went in are turned into printed lines right here, without redrawing the sheet (nothing typed is lost, and they cannot be saved twice)
        if (res[1].saved) {
          var skip = {}; (res[1].skipped || []).forEach(function (k) { skip[k.itemId] = k.why; });
          pl.forEach(function (p) { if (!skip[p.itemId]) markPlanSaved(p); });
        }
        if (res[0].saved === res[0].total) inputs().forEach(function (i) { i.setAttribute('data-was', i.value); i.classList.remove('ch'); });
        if (saved < total) {
          var why = (res[1].skipped || []).map(function (k) { return k.why; }).filter(Boolean);
          say('اتحفظ ' + saved + ' من ' + total + ' بس. ' + (why.length ? 'السبب: ' + why.join('، ') + '.' : 'حد تاني عدّل في نفس الوقت أو النت فصل — افتح التقرير تاني وراجع.'), false);
          return;
        }
        say('✓ اتحفظ ' + saved + (saved === 1 ? ' موعد' : ' مواعيد') + ' في السيستم.', true);
      }).catch(function (e) {
        say((e && e.message) || 'تعذر الحفظ. جرّب تاني.', false);
      }).then(function () { btn.disabled = false; });
    };
    win.addEventListener('beforeunload', function (e) {
      if (changed().length || plans().length) { e.preventDefault(); e.returnValue = ''; }
    });
    var r0 = app() ? app().report(cur) : null;
    if (r0 && r0.locked) say('🔒 الأوردر مقفول: تقدر تطبع، بس المواعيد مش هتتحفظ في السيستم.', false);
  }

  function openReport(orderId) {
    if (!app()) { alert(TM('السيستم لسه بيحمّل. استنى ثانية وجرّب تاني.')); return; }
    var w = window.open('', '_blank');
    if (!w) { alert(TM('المتصفح منع فتح نافذة جديدة — اسمح بالـ popups للموقع ده')); return; }
    w.document.open(); w.document.write(buildHTML(orderId)); w.document.close(); if (window.__trDoc) window.__trDoc(w);
    wire(w.document, orderId);
  }

  window.MX_ORDER_REPORT = { open: openReport, build: buildHTML };
})();
