// Amazon adapter.
//
// Amazon's order pages are rendered on the server: the list, the order details, the invoice and
// "Your Transactions" all arrive as finished HTML and the page calls no JSON endpoint for this
// data. So this adapter fetches those same pages with the page's cookies and reads the HTML.
// It reads by visible labels ("Grand Total:", "Order #", "Visa ****1234") rather than by CSS
// class wherever it can, because Amazon changes class names often.
(function (OE) {
  'use strict';
  const U = OE.util;
  const ORIGIN = 'https://www.amazon.com';
  const TXN_URL = `${ORIGIN}/cpe/yourpayments/transactions`;
  const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
  const FULL_DATE = new RegExp(`${MONTH} \\d{1,2}, \\d{4}`);
  const ID_SRC = '(?:D\\d{2}-\\d{7}-\\d{7}|\\d{3}-\\d{7}-\\d{7})';
  const ID_RE = new RegExp(`\\b${ID_SRC}\\b`);
  const ID_RE_G = new RegExp(`\\b${ID_SRC}\\b`, 'g');
  const AMOUNT_LINE = /^[+\-−]?\s*\$\s*[\d,]+\.\d{2}$/;
  const ASIN_RE = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?#]|$)/;
  const STATUS_SEL = '[data-component="shipmentStatus"], .od-status-message, .shipment-top-row, .js-shipment-info-container, .yohtmlc-shipment-status-primaryText, .delivery-box__primary-text';
  const NOT_ORDER = '[class*="carousel"], [id*="recs"], [data-component*="ecommend"], [cel_widget_id*="buy-it-again"], #rhf';

  const listUrl = (year, index) => `${ORIGIN}/your-orders/orders?timeFilter=year-${year}&startIndex=${index}`;
  const detailUrl = (id) => (id[0] === 'D' ? `${ORIGIN}/gp/digital/your-account/order-summary.html?orderID=${id}` : `${ORIGIN}/gp/your-account/order-details?orderID=${id}`);
  const invoiceUrl = (id) => `${ORIGIN}/gp/css/summary/print.html?orderID=${id}`;

  // ---------- order list ----------

  // An order on the list is recognised by its own link (…orderID=<id>) or by an order card
  // that prints the id. A bare id-shaped number elsewhere on the page is NOT an order: the
  // first real run (2026-12-11) picked one up from a credit-card advertisement.
  function parseList(doc, baseUrl) {
    const countEl = doc.querySelector('.num-orders');
    const cm = (countEl ? countEl.textContent : doc.body.textContent).match(/(\d[\d,]*)\s+orders?\b/i);
    const count = cm ? Number(cm[1].replace(/,/g, '')) : null;
    const byId = new Map();
    const add = (id, date, url) => {
      const e = byId.get(id) || { order_id: id, date: null, url: null };
      e.date = e.date || date;
      if (url && (!e.url || /order-details|order-summary/.test(url))) e.url = e.url && /order-details|order-summary/.test(e.url) ? e.url : url;
      byId.set(id, e);
    };
    const LINKS = 'a[href*="orderID="], a[href*="orderId="]';
    const idsIn = (el) => {
      const ids = new Set(el.textContent.match(ID_RE_G) || []);
      for (const l of el.querySelectorAll(LINKS)) for (const id of l.getAttribute('href').match(ID_RE_G) || []) ids.add(id);
      return ids;
    };
    for (const a of doc.querySelectorAll(LINKS)) {
      const href = a.getAttribute('href');
      const m = href.match(new RegExp(`order[Ii][Dd]=(${ID_SRC})`));
      if (!m) continue;
      // the order's row: the largest block around the link that mentions no other order
      let card = a.parentElement;
      while (card && card.parentElement && card.parentElement !== doc.body) {
        const ids = idsIn(card.parentElement);
        ids.delete(m[1]);
        if (ids.size) break;
        card = card.parentElement;
      }
      const d = card ? card.textContent.match(FULL_DATE) : null;
      add(m[1], d ? U.parseDate(d[0]) : null, /order-details|order-summary/.test(href) ? U.absUrl(href, baseUrl) : null);
    }
    for (const card of doc.querySelectorAll('.order-card, .js-order-card, .order')) {
      const ids = idsIn(card);
      if (ids.size !== 1) continue;
      const d = card.textContent.match(FULL_DATE);
      add([...ids][0], d ? U.parseDate(d[0]) : null, null);
    }
    const entries = [...byId.values()];
    for (const e of entries) e.url = e.url || detailUrl(e.order_id);
    return { count, entries };
  }

  // ---------- order details ----------

  // Rows of the order summary: a label that ends in ":" with an amount on the same or next line.
  const KINDS = [
    ['subtotal', /^items?(\(s\))? subtotal|^subtotal/i],
    ['skip', /^total before tax/i],
    ['total', /^(grand|order) total|^total for this order/i],
    ['refund', /^refund total/i],
    ['tax', /tax/i],
    ['gift', /gift card|reward|points|promotional balance|amazon cash/i],
    ['discount', /promotion|coupon|saving|discount|subscribe (&|and) save|free shipping|lightning deal|credit/i],
    ['fee', /shipping|handling|fee|tip|import|deposit|gift wrap|delivery/i],
  ];

  function parseSummary(lines) {
    const rows = [];
    const seen = new Set();
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^([^$]{2,70}?):\s*(.*)$/);
      if (!m) continue;
      let amount = null;
      if (m[2]) { if (AMOUNT_LINE.test(m[2]) || /^\(\$[\d,.]+\)$/.test(m[2])) amount = U.parseMoney(m[2]); }
      else if (i + 1 < lines.length && (AMOUNT_LINE.test(lines[i + 1]) || /^\(\$[\d,.]+\)$/.test(lines[i + 1]))) amount = U.parseMoney(lines[i + 1]);
      if (amount === null) continue;
      const kind = (KINDS.find(([, re]) => re.test(m[1])) || [null])[0];
      if (!kind || seen.has(m[1].toLowerCase())) continue;
      seen.add(m[1].toLowerCase());
      rows.push({ label: m[1], kind, amount });
    }
    const one = (k) => { const r = rows.find((x) => x.kind === k); return r ? r.amount : null; };
    const sum = (k) => { const r = rows.filter((x) => x.kind === k); return r.length ? U.round2(r.reduce((t, x) => t + Math.abs(x.amount), 0)) : null; };
    return {
      subtotal: one('subtotal'), tax: sum('tax'), grand: one('total'), refund_total: one('refund'),
      fees: sum('fee'), discounts: sum('discount'), gift: sum('gift'),
      lines: rows.filter((r) => ['fee', 'discount', 'gift'].includes(r.kind)).map((r) => ({ label: r.label, amount: r.amount })),
      found: rows.length > 0,
    };
  }

  function parseItems(root, baseUrl) {
    const titles = [...root.querySelectorAll('a[href]')].filter((a) => ASIN_RE.test(a.getAttribute('href')) && U.clean(a.textContent).length >= 4 && !a.closest(NOT_ORDER));
    const asinOf = (a) => a.getAttribute('href').match(ASIN_RE)[1];
    const others = (c, a) => titles.some((t) => t !== a && asinOf(t) !== asinOf(a) && c.contains(t));
    const items = [];
    const used = new Set();
    for (const a of titles) {
      let box = null;
      for (let c = a.parentElement, i = 0; c && c !== root && i < 7 && !others(c, a); c = c.parentElement, i++) {
        if (/\$\s*\d/.test(c.textContent)) { box = c; break; }
      }
      if (!box) box = a.parentElement;
      while (box.parentElement && box.parentElement !== root && !others(box.parentElement, a) && U.clean(box.parentElement.textContent).length < 700) box = box.parentElement;
      if (used.has(box)) continue; // a second link to the same item in the same row
      used.add(box);
      const priceEl = box.querySelector('[data-component="unitPrice"] .a-offscreen, .a-price .a-offscreen, .a-color-price');
      const unit = U.firstMoney(priceEl && priceEl.textContent, U.clean(box.textContent).replace(U.clean(a.textContent), ' '));
      const qEl = box.querySelector('.od-item-view-qty, .item-view-qty, .product-image__qty, [data-component="quantity"]');
      const qm = (qEl ? qEl.textContent : box.textContent.match(/\b(?:Qty|Quantity):?\s*\d+/i) || [''][0]).toString().match(/\d+/);
      const qty = qm ? Number(qm[0]) : 1; // Amazon prints a quantity only when it is more than 1
      const sold = U.docLines(box).map((l) => l.match(/^Sold by:?\s*(.+)$/i)).find(Boolean);
      let st = null;
      for (let c = box; c && !st; c = c.parentElement) { const e = c.querySelector(STATUS_SEL); if (e) st = U.clean(e.textContent).slice(0, 120); if (c === root) break; }
      const img = [...box.querySelectorAll('img[src]')].map((i) => i.getAttribute('src')).find((s) => /^https?:/.test(s)) || null;
      items.push({
        item_number: asinOf(a), name: U.clean(a.textContent), category: null, quantity: qty,
        unit_price: unit, line_total: unit === null ? null : U.round2(unit * qty), taxable: null, status: st,
        image_url: img, item_url: `${ORIGIN}/dp/${asinOf(a)}`, seller: sold ? sold[1] : null,
      });
    }
    return items;
  }

  function parseDetail(doc, url, id) {
    const root = doc.querySelector('#orderDetails, #ordersContainer, #a-page') || doc.body;
    const lines = U.docLines(root);
    const sm = parseSummary(lines);
    const after = (re) => {
      const i = lines.findIndex((l) => re.test(l));
      if (i < 0) return null;
      const rest = lines[i].replace(re, '').replace(/^[\s:|]+/, '');
      return rest || lines[i + 1] || null;
    };
    const dateText = after(/^(Order placed|Ordered on|Digital Order|Order date)\b:?/i);
    const anyDate = lines.map((l) => l.match(FULL_DATE)).find(Boolean);
    const payments = [];
    for (const l of lines) {
      const m = l.match(/^(.{0,60}?)\s*(?:ending in|\*{3,})\s*(\d{4})\b/i);
      if (m && !payments.some((p) => p.card_last4 === m[2])) payments.push({ card_type: U.cardType(m[1]) || U.clean(m[1]) || null, card_last4: m[2] });
    }
    const statusEl = root.querySelector(STATUS_SEL);
    const gift = sm.gift;
    const o = {
      order_id: id,
      order_date: U.parseDate(dateText) || (anyDate ? U.parseDate(anyDate[0]) : null),
      channel: id[0] === 'D' ? 'digital' : lines.some((l) => /subscribe (&|and) save/i.test(l) && l.length < 80) ? 'subscribe_and_save' : 'online',
      placed_by: after(/^(Placed by|Ordered by|Order placed by|Buyer|Requisitioner)\b:?/i),
      club_number: null,
      subtotal: sm.subtotal,
      tax: sm.tax,
      // null when the order summary has no such row (the checks count a missing row as zero)
      shipping_and_fees: sm.fees,
      discounts: sm.discounts,
      gift_card_or_points_applied: gift,
      // "Grand Total" is what is left after gift cards and points; "total" here is before them.
      total: sm.grand === null ? null : U.round2(sm.grand + (gift || 0)),
      card_total: sm.grand,
      refund_total: sm.refund_total,
      items: parseItems(root, url),
      payments,
      charges: [],
      refunds: [],
      status: statusEl ? U.clean(statusEl.textContent).slice(0, 120) : null,
      fee_lines: sm.lines,
      source_url: url,
      invoice_url: id[0] === 'D' ? null : invoiceUrl(id),
      data_source: 'html',
    };
    return o;
  }

  // ---------- Your Transactions ----------

  function parseTransactions(doc, baseUrl) {
    const lines = U.docLines(doc.querySelector('#a-page') || doc.body);
    const isDate = (l) => new RegExp(`^${MONTH} \\d{1,2}, \\d{4}$`).test(l);
    const txns = [];
    let date = null;
    let pending = false;
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (isDate(l)) { date = U.parseDate(l); pending = false; cur = null; continue; }
      if (/^(in progress|pending)$/i.test(l)) { date = null; pending = true; cur = null; continue; }
      if (/^(next|previous) page$/i.test(l)) { cur = null; continue; }
      const same = l.match(/^(.*\S)\s+([+\-−]?\s*\$\s*[\d,]+\.\d{2})$/) || l.match(/^(.*[^\s+\-−])\s*([+\-−]\s*\$\s*[\d,]+\.\d{2})$/);
      if (AMOUNT_LINE.test(l) || same) {
        const amtText = same ? same[2] : l;
        const method = same ? same[1] : i > 0 && !isDate(lines[i - 1]) && !AMOUNT_LINE.test(lines[i - 1]) && !ID_RE.test(lines[i - 1]) ? lines[i - 1] : null;
        cur = { date, pending, amount: Math.abs(U.parseMoney(amtText)), refund: /^\+/.test(amtText.trim()), method, order_ids: [], descriptor: null };
        txns.push(cur);
        continue;
      }
      if (!cur) continue;
      const ids = l.match(ID_RE_G);
      if (ids) { cur.order_ids.push(...ids); if (/refund/i.test(l)) cur.refund = true; continue; }
      const nextIsAmount = i + 1 < lines.length && AMOUNT_LINE.test(lines[i + 1]);
      if (!cur.descriptor && cur.order_ids.length && !nextIsAmount && !/\$\s*[\d,]+\.\d{2}$/.test(l)) cur.descriptor = l;
    }
    let next = null;
    const btn = doc.querySelector('[name*="DefaultNextPageNavigationEvent"]');
    const form = btn && !btn.disabled && btn.closest('form');
    if (form) {
      const body = new URLSearchParams();
      for (const el of form.querySelectorAll('input[name], button[name]')) {
        const type = (el.getAttribute('type') || '').toLowerCase();
        if ((el.tagName === 'BUTTON' || ['submit', 'button', 'image'].includes(type)) && el !== btn) continue;
        body.append(el.getAttribute('name'), el.getAttribute('value') || '');
      }
      next = { url: U.absUrl(form.getAttribute('action') || TXN_URL, baseUrl) || TXN_URL, body: body.toString() };
    }
    return { txns, next };
  }

  // Invoice page: "Credit Card transactions  Visa ending in 1234: December 10, 2026: $49.41"
  function parseInvoiceCharges(doc) {
    const lines = U.docLines(doc.body);
    const out = [];
    const re = new RegExp(`^(.{2,40}?) ending in (\\d{4}):\\s*(${MONTH} \\d{1,2}, \\d{4}):\\s*(\\$[\\d,]+\\.\\d{2})`);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re) || `${lines[i]} ${lines[i + 1] || ''}`.match(re);
      if (m && !out.some((c) => c.date === U.parseDate(m[3]) && c.amount === U.parseMoney(m[4]) && c.card_last4 === m[2])) {
        out.push({ date: U.parseDate(m[3]), amount: U.parseMoney(m[4]), card_type: U.cardType(m[1]) || U.clean(m[1]), card_last4: m[2], descriptor: null, items: [] });
      }
    }
    return out;
  }

  // ---------- run ----------

  async function run(s, { start, end }) {
    const entries = new Map();
    const site = [];
    let listMode = 'fetch';
    for (let year = Number(end.slice(0, 4)); year >= Number(start.slice(0, 4)); year--) {
      let count = null;
      let listed = 0;
      // The whole year is paged, not only the range, so the total can be checked against the
      // "N orders" figure Amazon prints for that year.
      for (let index = 0, page = 1; page <= 300; index += 10, page++) {
        s.progress(`Reading ${year} order list, page ${page}…`);
        const url = listUrl(year, index);
        let p = null;
        if (listMode === 'fetch') {
          const r = await s.fetchDoc(url);
          p = parseList(r.doc, r.url);
          // The HTML names a count but shows no orders: the rows are filled in by the page's
          // own scripts. Read the list in a hidden frame instead, from here on.
          if (!p.entries.length && (p.count === null || p.count > listed)) listMode = 'render';
        }
        if (listMode === 'render') {
          p = (await s.renderPage(url, (doc, _captured, ms) => {
            const q = parseList(doc, url);
            return q.entries.length || ms > 12000 ? q : null;
          })) || { count: null, entries: [] };
        }
        if (count === null) count = p.count;
        if (page === 1 && !p.entries.length && (count === null || count > 0)) {
          throw new OE.ExportError('parse', `The Amazon order list for ${year} could not be read${count ? ` (the page says ${count} orders, none were recognised)` : ''}. Open Your Orders, click "Save page diagnostics" in the popup, and send the file so the adapter can be adjusted.`);
        }
        const fresh = p.entries.filter((e) => !entries.has(e.order_id));
        if (!fresh.length) break;
        for (const e of fresh) entries.set(e.order_id, e);
        listed += fresh.length;
        if (count !== null && listed >= count) break;
        if (page === 300) s.warn(`Stopped after 300 pages of the ${year} order list; orders may be missing.`);
      }
      site.push({ scope: `Amazon orders placed in ${year}`, site: count, listed });
    }

    const candidates = [...entries.values()].filter((e) => !e.date || U.inRange(e.date, start, end));
    const listedInRange = [...entries.values()].filter((e) => U.inRange(e.date, start, end)).length;
    const undated = candidates.length - listedInRange;
    const orders = [];
    let i = 0;
    for (const e of candidates) {
      i++;
      s.progress(`order ${i} of ${candidates.length}`, { current: i, total: candidates.length });
      const r = await s.fetchDoc(e.url);
      const o = parseDetail(r.doc, e.url, e.order_id);
      o.order_date = e.date || o.order_date;
      if (o.order_date && !U.inRange(o.order_date, start, end)) continue;
      if (o.total === null && !o.items.length) s.warn(`Order ${o.order_id}: the order details page could not be read (layout not recognised).`);
      orders.push(o);
    }

    // Card charges, one per shipment, from Your Transactions (newest first; stop once older than the range).
    const byId = new Map(orders.map((o) => [o.order_id, o]));
    let parsed = 0;
    if (orders.length) {
      let req = { url: TXN_URL };
      for (let page = 1; req && page <= 250; page++) {
        s.progress(`Reading Your Transactions, page ${page}…`);
        const r = await s.fetchDoc(req.url, req.body ? { method: 'POST', body: req.body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } } : {});
        const t = parseTransactions(r.doc, r.url);
        parsed += t.txns.length;
        for (const x of t.txns) {
          const ids = [...new Set(x.order_ids)];
          if (ids.length > 1) {
            // one card line covering several orders cannot be split between them without guessing
            if (ids.some((id) => byId.has(id))) s.warn(`A ${x.refund ? 'refund' : 'charge'} of $${x.amount.toFixed(2)}${x.date ? ` on ${x.date}` : ''} covers orders ${ids.join(', ')} together and was not attached to any of them.`);
            continue;
          }
          for (const id of ids) {
            const o = byId.get(id);
            if (!o) continue;
            if (x.refund) o.refunds.push({ date: x.date, amount: x.amount, items: [] });
            else o.charges.push({ date: x.date, amount: x.amount, card_type: U.cardType(x.method) || (x.method ? x.method.replace(/\s*[*•]+\s*\d{4}.*$/, '') : null), card_last4: /\d{4}/.test(x.method || '') ? U.last4(x.method) : null, descriptor: x.descriptor, items: [] });
          }
        }
        const dated = t.txns.map((x) => x.date).filter(Boolean).sort();
        if (!t.txns.length || (dated.length && dated[0] < start)) break;
        if (page === 250 && t.next) s.warn('Stopped after 250 pages of Your Transactions; older charges may be missing.');
        req = t.next;
      }
      if (!parsed) s.warn('Your Transactions could not be read (no transactions recognised); charges were taken from each order\'s invoice page instead.');
    }
    for (const o of orders) {
      if (!o.charges.length && o.invoice_url && (o.card_total || 0) > 0) {
        s.progress(`Reading the invoice for order ${o.order_id}…`);
        const r = await s.fetchDoc(o.invoice_url, { optional: true });
        if (r) o.charges = parseInvoiceCharges(r.doc);
      }
      if (o.charges.length === 1) o.charges[0].items = o.items.map((it) => it.item_number).filter(Boolean);
    }

    return {
      orders,
      method: `html (order list${listMode === 'render' ? ' read in a hidden frame' : ''}, order details, Your Transactions, invoice)`,
      counts: {
        // counted from the order list before any order page is read; rows with no date on the list cannot be counted
        listed_in_range: undated ? null : listedInRange,
        site_reported: site,
        basis: 'Amazon prints an order count per year, not per date range. Each year in the range is paged in full and compared with that figure; the range count is the listed orders whose date falls in the range.',
      },
    };
  }

  function detectBlock(doc, url) {
    if (/\/ap\/(signin|mfa|cvf)/.test(url || '') || doc.querySelector('form[name="signIn"], #ap_password, #ap_email')) return 'login';
    if (doc.querySelector('form[action*="validateCaptcha"]') || /robot check/i.test(doc.title || '')) return 'captcha';
    return null;
  }

  OE.registerAdapter({
    id: 'amazon',
    label: 'Amazon',
    hosts: ['www.amazon.com'],
    startUrl: `${ORIGIN}/your-orders/orders`,
    matchPatterns: ['https://www.amazon.com/*'],
    approach: 'HTML of the order pages (Amazon serves no JSON for them)',
    detectBlock,
    run,
    _test: { parseList, parseSummary, parseItems, parseDetail, parseTransactions, parseInvoiceCharges },
  });
})((globalThis.OrderExport = globalThis.OrderExport || {}));
