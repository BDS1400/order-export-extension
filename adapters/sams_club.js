// Sam's Club adapter.
//
// samsclub.com runs on Walmart's Next.js platform. Each order page carries its data as JSON:
// either embedded in the HTML (<script id="__NEXT_DATA__">) or fetched by the page itself from
// its own GraphQL endpoint after load. This adapter reads that JSON in three steps, cheapest first:
//   1. fetch the page HTML with the page's cookies and read the embedded JSON;
//   2. if the HTML carries no order data, load the page in a hidden same-origin frame and read
//      the JSON answers the page's own scripts receive (content/hook-main.js);
//   3. whatever the JSON does not give is filled from the rendered text ("Subtotal", "Qty 1"...).
// The JSON field names (groups_2101, priceDetails.subTotal/taxTotal/grandTotal, productInfo,
// priceInfo.linePrice, paymentMethods, storeId, type IN_STORE) are the ones the site's public
// order-page scripts use (checked 2026-12-11). They are still matched through alias lists,
// because no signed-in page could be read when this was written. See README "Status".
(function (OE) {
  'use strict';
  const U = OE.util;
  const ORIGIN = 'https://www.samsclub.com';
  const MAX_PAGES = 80;
  const NEXT_BUTTON = '[data-automation-id="next-pages-button"]';
  const listUrl = (page) => `${ORIGIN}/en/orders?page=${page}`;
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

  function nextData(doc) {
    const el = doc.querySelector('script#__NEXT_DATA__');
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (_) { return null; }
  }

  // Channel comes from the order's type code in the page JSON, or from the fulfilment label
  // that opens the order card ("Shipping", "In club purchase"). Item names are never consulted.
  function channelFrom(types, label, groupLabels) {
    const t = (types || []).filter((x) => typeof x === 'string');
    // A Scan & Go receipt has type IN_STORE like any club purchase; its item group is what
    // carries the words "Scan & Go" (seen on a real export, 2026-12-11).
    if ((groupLabels || []).some((g) => /^scan\s*(&|and|n)\s*go/i.test(String(g).trim()))) return 'scan_and_go';
    if (t.some((x) => /SCAN_?(AND|N)_?GO|^SNG$/.test(x))) return 'scan_and_go';
    if (t.some((x) => /^IN_?(STORE|CLUB)$/.test(x))) return 'club';
    const l = String(label || '').trim();
    if (/^scan\s*(&|and|n)\s*go/i.test(l)) return 'scan_and_go';
    if (/^(in[\s-]?club|in[\s-]?store|club purchase|fuel)/i.test(l)) return 'club';
    if (/^(shipping|shipped|delivery|delivered|pickup|pick up|curbside)/i.test(l)) return 'online';
    return t.length ? 'online' : null; // the site marks club purchases with a type; any other typed order is an online one
  }

  // ---------- purchase history list ----------

  function extractListEntries(roots, doc, baseUrl) {
    const byId = new Map();
    const add = (id, patch) => {
      if (!id || id.length < 6) return;
      const e = byId.get(id) || { order_id: id, date: null, types: [], label: '', urls: [] };
      if (patch.date && !e.date) e.date = patch.date;
      if (patch.types) e.types.push(...patch.types);
      if (patch.label && !e.label) e.label = patch.label;
      if (patch.url && !e.urls.includes(patch.url)) e.urls.push(patch.url);
      byId.set(id, e);
    };
    const isListNode = (o) => o.orderId !== undefined || (o.id !== undefined && (o.groupId !== undefined || o.orderDate !== undefined || o.purchaseOrderId !== undefined));
    for (const root of roots) {
      if (!root) continue;
      for (const o of U.deepFind(root, isListNode)) {
        const id = U.digits(U.first(o.orderId, o.displayId, o.id));
        const group = str(o.groupId);
        add(id, {
          date: U.parseDate(U.first(o.orderDate, o.purchaseDate, o.orderPlacedDate, o.submittedDate)),
          types: [o.type, o.orderType, o.channel].filter((x) => typeof x === 'string'),
          // the site's own scripts build in-club links with ?storePurchase=true
          url: group ? `${ORIGIN}/en/orders/${id}?groupId=${encodeURIComponent(group)}` : o.type === 'IN_STORE' ? `${ORIGIN}/en/orders/${id}?storePurchase=true` : null,
        });
      }
    }
    for (const a of doc.querySelectorAll('a[href*="/orders/"]')) {
      const href = U.absUrl(a.getAttribute('href'), baseUrl);
      if (!href) continue;
      const u = new URL(href);
      const m = u.pathname.match(/\/orders\/(\d{6,})\/?$/);
      if (!m || u.hostname !== 'www.samsclub.com') continue;
      let card = a.parentElement;
      for (let i = 0; i < 8 && card && card.parentElement && !/\bitems?\b/i.test(card.textContent); i++) card = card.parentElement;
      add(m[1], { url: u.href, label: card ? U.docLines(card)[0] || '' : '' });
      const e = byId.get(m[1]); // links the page itself shows come before links built from JSON
      e.pageUrls = (e.pageUrls || []).concat(e.pageUrls && e.pageUrls.includes(u.href) ? [] : [u.href]);
    }
    for (const e of byId.values()) {
      if (e.pageUrls) e.urls = e.pageUrls.concat(e.urls.filter((x) => !e.pageUrls.includes(x)));
      delete e.pageUrls;
    }
    for (const e of byId.values()) if (!e.urls.length) e.urls.push(`${ORIGIN}/en/orders/${e.order_id}`);
    return [...byId.values()];
  }

  // ---------- order detail: JSON ----------

  function sumMoneyList(list) {
    if (!Array.isArray(list)) return null;
    let sum = 0;
    for (const x of list) {
      const m = U.parseMoney(x);
      if (m === null) return null; // a row that cannot be read makes the sum unknown, not zero
      sum += Math.abs(m);
    }
    return U.round2(sum);
  }

  function orderFromJson(roots, orderId) {
    let best = null;
    for (const root of roots) {
      if (!root) continue;
      const cands = U.deepFind(root, (o) => (U.isObj(o.priceDetails) || o.orderTotal !== undefined || o.grandTotal !== undefined) &&
        (o.items || o.paymentMethods || o.orderDate || Object.keys(o).some((k) => /^groups/i.test(k))));
      for (const c of cands) {
        const id = U.digits(U.first(c.orderId, c.displayId, c.id));
        if (id === orderId) { best = c; break; }
        if (!best && !id) best = c;
      }
      if (best) break;
    }
    if (!best) return null;
    const o = best;
    const pd = U.isObj(o.priceDetails) ? o.priceDetails : o;

    const feeLines = [];
    let fees = null;
    const addFee = (label, v) => {
      const m = U.parseMoney(v);
      if (m === null) return;
      fees = U.round2((fees || 0) + m);
      if (m !== 0) feeLines.push({ label, amount: m });
    };
    addFee('Shipping', U.first(pd.shippingTotal, pd.shipping, pd.shippingPrice, pd.shippingFee, pd.deliveryFee));
    if (Array.isArray(pd.fees)) { if (fees === null) fees = 0; for (const f of pd.fees) addFee(str(f && f.label) || 'Fee', f); }
    for (const k of ['driverTip', 'minimumOrderFee', 'belowMinimumFee', 'bagFee', 'depositFee']) if (pd[k] !== undefined && pd[k] !== null) addFee(k, pd[k]);
    // grandTotal leaves the driver tip out, but the card is charged for it (seen on a real
    // export, 2026-12-11). "total" here is what the order cost, so the tip is added back.
    const tip = U.parseMoney(pd.driverTip) || 0;
    const grand = U.firstMoney(pd.grandTotal, pd.orderTotal, pd.total, pd.totalAmount);

    let discounts = null;
    for (const k of ['discounts', 'promotions']) {
      const s = sumMoneyList(pd[k]);
      if (s !== null) discounts = U.round2((discounts || 0) + s);
    }

    const groups = [];
    for (const k of Object.keys(o)) if (/^groups/i.test(k) && Array.isArray(o[k])) groups.push(...o[k]);
    if (!groups.length && Array.isArray(o.items)) groups.push({ items: o.items });
    const items = [];
    const groupLabels = [];
    for (const g of groups) {
      const gStatus = str(g.status && (g.status.message && g.status.message.parts ? g.status.message.parts.map((p) => p.text).join('') : g.status.statusType)) || str(g.deliveryMessage) || str(g.title) || (typeof g.status === 'string' ? g.status : null);
      if (gStatus) groupLabels.push(gStatus);
      for (const it of g.items || []) {
        const p = it.productInfo || it.product || {};
        const pi = it.priceInfo || it.price || {};
        const qty = typeof it.quantity === 'number' ? it.quantity : U.parseMoney(U.first(it.quantity, it.qty, it.orderedQty));
        let line = U.firstMoney(pi.linePrice, it.linePrice, pi.lineTotal, it.lineTotal, it.total);
        let unit = U.firstMoney(pi.unitPrice, pi.itemPrice, it.unitPrice, it.itemPrice);
        if (unit === null && line !== null && qty) unit = U.round2(line / qty);
        if (line === null && unit !== null && qty) line = U.round2(unit * qty);
        const img = p.imageInfo || {};
        items.push({
          item_number: str(U.first(p.itemNumber, it.itemNumber, p.usItemId, it.usItemId, p.productId, it.itemId)),
          name: str(U.first(p.name, it.name, it.productName, p.title)),
          category: str(U.first(p.category, p.categoryName, it.category, p.department)),
          quantity: qty,
          unit_price: unit,
          line_total: line,
          taxable: typeof it.isTaxable === 'boolean' ? it.isTaxable : typeof it.taxable === 'boolean' ? it.taxable : null,
          status: gStatus,
          image_url: str(U.first(img.thumbnailUrl, p.imageUrl, it.imageUrl, p.image)),
          item_url: p.canonicalUrl ? U.absUrl(p.canonicalUrl, ORIGIN) : null,
        });
      }
    }

    const payments = [];
    let gift = U.firstMoney(pd.giftCardTotal, pd.samsCashTotal, pd.samsCash);
    for (const pm of o.paymentMethods || o.payments || []) {
      const desc = [pm.cardType, pm.paymentType, pm.description, ...(pm.displayValues || [])].filter(Boolean).join(' ');
      const amount = U.firstMoney(pm.paymentAmount, pm.amount, pm.chargedAmount, pm.total);
      if (/gift|sam'?s\s*cash|reward|points/i.test(desc)) {
        if (amount !== null) gift = U.round2((gift || 0) + Math.abs(amount));
        continue;
      }
      payments.push({
        date: U.parseDate(U.first(pm.chargeDate, pm.paymentDate, pm.date)),
        amount,
        card_type: U.cardType(desc) || str(pm.cardType),
        card_last4: U.last4(U.first(pm.lastFour, pm.last4, pm.cardNo, pm.description, (pm.displayValues || []).join(' '))),
      });
    }

    const cust = o.customer || o.member || {};
    const club = o.club || o.store || {};
    return {
      order_date: U.parseDate(U.first(o.orderDate, o.purchaseDate, o.orderPlacedDate, o.submittedDate)),
      types: [o.type, o.orderType, o.channel].filter((x) => typeof x === 'string'),
      placed_by: str([cust.firstName, cust.lastName].filter(Boolean).join(' ')) || str(o.placedBy) || str(o.memberName),
      club_number: str(U.first(o.clubNumber, o.clubId, o.storeId, club.clubNumber, club.id, club.number)),
      subtotal: U.firstMoney(pd.subTotal, pd.subtotal, pd.itemSubTotal, pd.itemsSubtotal),
      tax: U.firstMoney(pd.taxTotal, pd.tax, pd.salesTax, pd.totalTax),
      total: grand === null ? null : U.round2(grand + tip),
      shipping_and_fees: fees,
      discounts,
      gift,
      fee_lines: feeLines,
      groupLabels,
      items,
      payments,
    };
  }

  // ---------- order detail: rendered text ----------

  function domItems(doc, baseUrl) {
    const isQty = (el) => /^Qty:?\s*\d+(\.\d+)?$/i.test(U.clean(el.textContent));
    let qtyEls = [...doc.body.querySelectorAll('*')].filter(isQty);
    qtyEls = qtyEls.filter((el) => !qtyEls.some((o) => o !== el && el.contains(o)));
    const hasName = (c) => [...c.querySelectorAll('a')].some((a) => U.clean(a.textContent).length >= 6) || [...c.querySelectorAll('img[alt]')].some((i) => i.getAttribute('alt').trim().length >= 6);
    const oneQty = (c) => qtyEls.filter((q) => c.contains(q)).length === 1;
    const items = [];
    for (const q of qtyEls) {
      let c = q.parentElement;
      let box = null;
      for (let i = 0; i < 8 && c && c !== doc.body && oneQty(c); i++, c = c.parentElement) {
        if (/\$\s*\d/.test(c.textContent) && hasName(c)) { box = c; break; }
      }
      if (!box) continue;
      // widen to the whole row (it may hold the line price) while it is still clearly one item
      while (box.parentElement && box.parentElement !== doc.body && oneQty(box.parentElement) && U.clean(box.parentElement.textContent).length < 500) box = box.parentElement;
      const qty = Number(U.clean(q.textContent).replace(/[^\d.]/g, ''));
      const names = [...box.querySelectorAll('a')].map((a) => U.clean(a.textContent)).concat([...box.querySelectorAll('img[alt]')].map((i) => i.getAttribute('alt').trim()));
      const name = names.filter((n) => n.length >= 6 && !/^\$|add to cart|write a review|return|reorder/i.test(n)).sort((a, b) => b.length - a.length)[0] || null;
      const prices = [...new Set((box.textContent.match(/\$\s*\d[\d,]*\.\d{2}/g) || []).map((p) => U.parseMoney(p)))];
      let unit = null;
      let line = null;
      for (const a of prices) for (const b of prices) if (unit === null && Math.abs(a * qty - b) < 0.011) { unit = a; line = b; }
      if (unit === null && prices.length === 1) {
        unit = prices[0];
        line = qty === 1 ? prices[0] : null; // one price and several units: cannot tell unit from line
      } // several prices that do not relate as unit x quantity (a struck-through price, say): leave both null
      const link = [...box.querySelectorAll('a[href]')].map((a) => U.absUrl(a.getAttribute('href'), baseUrl)).find((h) => h && /\/(ip|p)\//.test(h)) || null;
      const idm = link && (link.match(/\/ip\/(?:[^/?#]+\/)?(\d{5,})/) || link.match(/\/(prod\d+)/) || link.match(/\/p\/[^/?#]+\/([A-Za-z0-9]+)/));
      const img = [...box.querySelectorAll('img[src]')].map((i) => i.getAttribute('src')).find((s) => /^https?:/.test(s)) || null;
      items.push({ item_number: idm ? idm[1] : null, name, category: null, quantity: qty, unit_price: unit, line_total: line, taxable: null, status: null, image_url: img, item_url: link });
    }
    return items;
  }

  function orderFromDom(doc, baseUrl) {
    const lines = U.docLines(doc.body, { alts: true });
    const text = lines.join('\n');
    const out = { items: domItems(doc, baseUrl), payments: [], fee_lines: [] };

    const idLine = lines.find((l) => /\bOrder\s*#?\s*\d[\d ]{6,}/.test(l));
    const dateLine = lines.find((l) => /^[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4}/.test(l));
    out.order_date = U.parseDate(dateLine || (idLine && /\d{4}/.test(idLine) ? idLine : null));
    out.status = lines.find((l) => /^(Delivered|Arrives|Arriving|Shipped|Picked up|Cancell?ed|Returned|Refunded|On its way|Preparing|Ready for)/i.test(l)) || null;
    const si = out.status ? lines.indexOf(out.status) : -1;
    out.label = si > 0 ? lines[si - 1] : '';
    const club = text.match(/\bClub\s*(?:#|No\.?|number)?\s*:?\s*(\d{4})\b/i);
    out.club_number = club ? club[1] : null;

    // summary block: from the first "Subtotal $x" to the "Total $x" that follows it
    let a = -1;
    for (let i = 0; i < lines.length && a < 0; i++) if (/^subtotal/i.test(lines[i]) && U.labelAmount(lines, /^subtotal[^$]*/i, i, i + 2) !== null) a = i;
    if (a >= 0) {
      let b = lines.length;
      for (let i = a + 1; i < lines.length; i++) if (/^(order )?total\b(?! savings)/i.test(lines[i]) && U.labelAmount(lines, /^(order )?total/i, i, i + 2) !== null) { b = Math.min(lines.length, i + 2); break; }
      out.subtotal = U.labelAmount(lines, /^subtotal[^$]*/i, a, b);
      out.total = U.labelAmount(lines, /^(order )?total\b(?! savings)/i, a + 1, b);
      out.tax = U.labelAmount(lines, /^(estimated |sales )?tax(es)?\b[^$]*/i, a, b);
      let fees = null;
      let discounts = null;
      let gift = null;
      for (let i = a + 1; i < b; i++) {
        const l = lines[i];
        if (/^(subtotal|(order )?total\b|(estimated |sales )?tax)/i.test(l) || /^\(?[-−+]?\s*\$|^free$/i.test(l)) continue;
        const label = l.replace(/\s*[-−(]?\s*\$.*$/, '').replace(/\s*free$/i, '');
        const v = U.labelAmount(lines, /^.*?(?=\s*[-−(]?\s*\$|\s*free$|$)/i, i, Math.min(b, i + 2));
        if (v === null) continue;
        if (/sam'?s\s*cash|gift\s*card|e-?gift|reward|points/i.test(label)) gift = U.round2((gift || 0) + Math.abs(v));
        else if (v < 0 || /saving|discount|promo|coupon|instant/i.test(label)) discounts = U.round2((discounts || 0) + Math.abs(v));
        else { fees = U.round2((fees || 0) + v); if (v) out.fee_lines.push({ label, amount: v }); }
      }
      out.shipping_and_fees = fees;
      out.discounts = discounts;
      out.gift = gift;
    }
    out.refund_total = U.labelAmount(lines, /^refund(ed)?( total| amount)?\b[^$]*/i);

    // payment block: card brand (image alt), "*9479" or "Ending in 9479", amount
    const p0 = lines.findIndex((l) => /^payment method/i.test(l));
    if (p0 >= 0) {
      const p1 = a > p0 ? a : Math.min(lines.length, p0 + 12);
      let brand = null;
      for (let i = p0 + 1; i < p1; i++) {
        brand = U.cardType(lines[i]) || brand;
        const m = lines[i].match(/(?:\*+|ending in\s*)(\d{4})\b/i);
        if (!m) continue;
        const amount = U.firstMoney(lines[i].slice(m.index + m[0].length), /^\$/.test(lines[i + 1] || '') ? lines[i + 1] : null);
        out.payments.push({ date: null, amount, card_type: brand, card_last4: m[1] });
        brand = null;
      }
    }
    const s0 = lines.findIndex((l) => /^shipping address/i.test(l));
    if (s0 >= 0 && p0 > s0) out.ship_to = { name: lines[s0 + 1] || null, address: lines.slice(s0 + 2, p0).join(', ') || null };
    return out;
  }

  // JSON first; the rendered text fills only what the JSON did not give.
  function extractOrder(roots, doc, orderId, url) {
    const j = orderFromJson(roots, orderId);
    const d = orderFromDom(doc, url);
    const pick = (k) => (j && j[k] !== null && j[k] !== undefined ? j[k] : d[k] !== undefined ? d[k] : null);
    const items = j && j.items.length ? j.items : d.items;
    for (const it of items) if (!it.status) it.status = d.status || null;
    const payments = j && j.payments.length ? j.payments : d.payments;
    for (const p of payments) {
      // the page JSON may name the card without the amount; the rendered payment block has it
      const shown = d.payments.find((x) => x.card_last4 === p.card_last4);
      if (p.amount === null && shown) p.amount = shown.amount;
      if (!p.card_type && shown) p.card_type = shown.card_type;
    }
    const o = {
      order_id: orderId,
      order_date: pick('order_date'),
      channel: channelFrom(j ? j.types : [], d.label, j ? j.groupLabels : []),
      placed_by: j ? j.placed_by : null,
      club_number: pick('club_number'),
      subtotal: pick('subtotal'),
      tax: pick('tax'),
      shipping_and_fees: pick('shipping_and_fees'),
      discounts: pick('discounts'),
      gift_card_or_points_applied: pick('gift'),
      total: pick('total'),
      refund_total: d.refund_total,
      items,
      payments,
      status: d.status,
      ship_to: d.ship_to || null,
      fee_lines: j && j.fee_lines.length ? j.fee_lines : d.fee_lines,
      source_url: url,
      data_source: j ? (j.total !== null && j.items.length ? 'json' : 'json+page_text') : 'page_text',
    };
    return o;
  }

  const usable = (o) => !!o && (o.order_date !== null || o.total !== null);

  // ---------- loading ----------

  async function getList(s, st, page) {
    const url = listUrl(page);
    if (st.listMode === 'fetch') {
      const r = await s.fetchDoc(url);
      const entries = extractListEntries([nextData(r.doc)], r.doc, r.url);
      if (entries.length || page > 1) { if (entries.length) st.methods.add('html+embedded_json'); return entries; }
      st.listMode = 'render';
    }
    return null; // the caller reads the rendered page with renderedHistory()
  }

  function mergeEntries(found, entries) {
    let added = 0;
    for (const e of entries) {
      const have = found.get(e.order_id);
      if (!have) { found.set(e.order_id, e); added++; continue; }
      for (const u of e.urls) if (!have.urls.includes(u)) have.urls.push(u);
      have.date = have.date || e.date;
      if (!have.label) have.label = e.label;
      for (const t of e.types) if (!have.types.includes(t)) have.types.push(t);
    }
    return added;
  }

  // The purchase-history answers among what the page received: those that carry a cursor field.
  const cursorInfo = (json) => U.deepFind(json, (o) => 'nextPageCursor' in o)[0] || null;
  const historyAnswers = (captured) => captured.filter((c) => cursorInfo(c.json));

  // The purchase history is one address; the following pages come from a cursor the page
  // sends when its own next button is pressed. So: load the page once in the hidden frame and
  // press that button, one paced press at a time, reading each answer the page receives.
  async function renderedHistory(s, st, found, stopBefore) {
    const url = listUrl(1);
    const usableButton = (doc) => {
      const b = doc.querySelector(NEXT_BUTTON);
      return b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null;
    };
    let pages = 0;
    let stop = null;
    let lastChange = Date.now();
    let seen = -1;
    let clicked = null; // { at, captured, answers, size }
    await s.renderPage(url, async (doc, captured, ms, ctx) => {
      const added = mergeEntries(found, extractListEntries([nextData(doc), ...captured.map((c) => c.json)], doc, url));
      if (added || captured.length !== seen) { lastChange = Date.now(); seen = captured.length; }
      const settled = Date.now() - lastChange > 1000;
      const answers = historyAnswers(captured);
      if (!clicked) {
        if (!found.size) { if (ms > 10000) { stop = 'empty'; return true; } return null; }
        if (!settled) return null;
      } else {
        // A purchase-history answer without the list in it is an error answer: stop, write no file.
        const bad = captured.slice(clicked.captured).find((c) => /purchasehistory/i.test(c.url || '') && !cursorInfo(c.json));
        if (bad) throw new OE.ExportError('http', `Sam's Club answered the request for purchase history page ${pages + 1} without a list of purchases (an error or a robot check). Nothing was saved. Open Purchase history in the tab, check it loads, then run the export again.`);
        const arrived = answers.length > clicked.answers || found.size > clicked.size;
        if (!arrived) { if (Date.now() - clicked.at > 15000) { stop = 'stalled'; return true; } return null; }
        if (!settled) return null;
      }
      pages++;
      const latest = answers[answers.length - 1];
      if (latest) {
        // Newest first: stop only when every purchase on the latest page is older than the range.
        const dates = U.deepFind(latest.json, (o) => o.orderDate !== undefined).map((o) => U.parseDate(o.orderDate));
        if (dates.length && dates.every((d) => d && d < stopBefore)) { stop = 'older'; return true; }
      }
      const more = latest ? !!cursorInfo(latest.json).nextPageCursor : null;
      if (more === false) { stop = 'end'; return true; }
      if (!usableButton(doc)) {
        stop = more ? 'no_button' : doc.querySelector(NEXT_BUTTON) ? 'end' : 'unknown';
        return true;
      }
      if (pages >= MAX_PAGES) { stop = 'cap'; return true; }
      s.progress(`Reading purchase history, page ${pages + 1}…`);
      await ctx.pause();
      const btn = usableButton(doc); // the page may have redrawn during the pause
      if (!btn) { stop = 'no_button'; return true; }
      clicked = { at: Date.now(), captured: captured.length, answers: answers.length, size: found.size };
      btn.click();
      return null;
    }, { timeoutMs: MAX_PAGES * 30000 });
    if (found.size) st.methods.add('rendered_page+page_json');
    const tail = 'Older orders in the range may be missing.';
    if (stop === 'stalled') s.warn(`Purchase history: the next-page button was pressed after page ${pages} but no further orders arrived, so reading stopped there. ${tail}`);
    else if (stop === 'no_button') s.warn(`Purchase history: the site says there are more orders after page ${pages}, but its next-page button could not be used. ${tail}`);
    else if (stop === 'unknown') s.warn(`Purchase history: after page ${pages} the page showed neither a next-page button nor a statement that the list had ended, so it is not known whether older orders exist. ${tail}`);
    else if (stop === 'cap') s.warn(`Stopped after ${MAX_PAGES} purchase history pages. ${tail}`);
    else if (stop === null && found.size) s.warn(`Purchase history: reading ran out of time after page ${pages}. ${tail}`);
    return pages;
  }

  async function getOrderData(s, st, id, url) {
    if (st.detailMode === 'fetch') {
      const r = await s.fetchDoc(url);
      const o = extractOrder([nextData(r.doc)], r.doc, id, url);
      if (usable(o)) { st.methods.add('html+embedded_json'); return o; }
      st.detailMode = 'render';
    }
    const o = await s.renderPage(url, (doc, captured, ms) => {
      const x = extractOrder([nextData(doc), ...captured.map((c) => c.json)], doc, id, url);
      return usable(x) && (x.items.length || ms > 4000) ? x : null;
    });
    if (!usable(o)) {
      throw new OE.ExportError('parse', `Could not read the Sam's Club order page for order ${id}. Open that order, click "Save page diagnostics" in the popup, and send the file so the adapter can be adjusted.`);
    }
    st.methods.add('rendered_page+page_json');
    return o;
  }

  const itemSum = (o) => U.round2(o.items.reduce((t, i) => t + (i.line_total || 0), 0));

  async function getOrder(s, st, entry) {
    if (st.cache.has(entry.order_id)) return st.cache.get(entry.order_id);
    const o = await getOrderData(s, st, entry.order_id, entry.urls[0]);
    // An order can ship in several groups, each with its own page. Read the others only if
    // the items found so far do not add up to the subtotal.
    for (const url of entry.urls.slice(1)) {
      if (o.subtotal === null || Math.abs(itemSum(o) - o.subtotal) < 0.011) break;
      const more = await getOrderData(s, st, entry.order_id, url);
      const key = (i) => `${i.item_number}|${i.name}|${i.line_total}`;
      const have = new Set(o.items.map(key));
      // Add the other group's items as they are (the same product can ship in two groups).
      // Only if that overshoots the subtotal was the page repeating items already counted.
      const all = o.items.concat(more.items);
      const sumAll = U.round2(all.reduce((t, i) => t + (i.line_total || 0), 0));
      o.items = sumAll <= o.subtotal + 0.011 ? all : o.items.concat(more.items.filter((it) => !have.has(key(it))));
    }
    o.channel = o.channel || channelFrom(entry.types, entry.label);
    // Charges: one per card payment shown on the order. Sam's Club does not show a charge date
    // or a statement descriptor, so those stay null.
    const single = o.payments.length === 1;
    o.charges = o.payments.map((p) => ({
      date: p.date,
      amount: p.amount,
      card_type: p.card_type,
      card_last4: p.card_last4,
      descriptor: null,
      items: single ? o.items.map((i) => i.item_number || i.name).filter(Boolean) : [],
    }));
    o.refunds = o.refund_total ? [{ date: null, amount: o.refund_total, items: [] }] : [];
    st.cache.set(entry.order_id, o);
    return o;
  }

  async function run(s, { start, end }) {
    const st = { listMode: 'fetch', detailMode: 'fetch', methods: new Set(), cache: new Map() };
    const found = new Map();
    // Orders are listed newest first by delivery or purchase date; an order can be placed well
    // before it shows up, so keep paging until a page is clearly older than the range.
    const stopBefore = U.addDays(start, -45);
    let prevSig = '';
    let page = 1;
    let renderedPages = null;
    for (; page <= MAX_PAGES; page++) {
      s.progress(`Reading purchase history, page ${page}…`);
      const entries = await getList(s, st, page);
      if (entries === null) { renderedPages = await renderedHistory(s, st, found, stopBefore); break; }
      const sig = entries.map((e) => e.order_id).join(',');
      if (!entries.length) break;
      if (sig === prevSig) {
        s.warn(`Purchase history page ${page} repeated page ${page - 1}, so paging stopped there. Orders older than those pages may be missing.`);
        break;
      }
      prevSig = sig;
      mergeEntries(found, entries);
      let oldest;
      if (entries.every((e) => e.date)) oldest = entries.map((e) => e.date).sort()[0];
      else oldest = (await getOrder(s, st, found.get(entries[entries.length - 1].order_id))).order_date;
      if (oldest && oldest < stopBefore) break;
    }
    if (!found.size) {
      throw new OE.ExportError('parse', 'No orders were found on the Sam\'s Club purchase history page. If you do have orders, open Purchase history, click "Save page diagnostics" in the popup, and send the file so the adapter can be adjusted.');
    }
    if (page > MAX_PAGES) s.warn(`Stopped after ${MAX_PAGES} purchase history pages; older orders in the range may be missing.`);

    const candidates = [...found.values()].filter((e) => !e.date || U.inRange(e.date, start, end) || st.cache.has(e.order_id));
    const orders = [];
    let i = 0;
    for (const e of candidates) {
      i++;
      s.progress(`order ${i} of ${candidates.length}`, { current: i, total: candidates.length });
      const o = await getOrder(s, st, e);
      if (o.order_date === null) s.warn(`Order ${o.order_id}: no order date was found, so it is included without knowing whether it is in the range.`);
      else if (!U.inRange(o.order_date, start, end)) continue;
      orders.push(o);
    }
    return {
      orders,
      method: [...st.methods].join(', ') || null,
      counts: {
        listed_in_range: null,
        site_reported: [],
        pages_read: renderedPages !== null ? renderedPages : Math.min(page, MAX_PAGES),
        orders_listed: found.size,
        basis: 'Sam\'s Club prints no order count, so there is no site figure to compare with. Paging ran until the site said there were no more pages, a page was empty, or the orders were clearly older than the range; a warning says so if it stopped for any other reason.',
      },
    };
  }

  function detectBlock(doc, url) {
    let u = null;
    try { u = new URL(url); } catch (_) { /* keep null */ }
    if (u && (u.hostname.startsWith('identity.') || /\/account\/(login|signin|sign-in)/i.test(u.pathname))) return 'login';
    if (doc.querySelector('#px-captcha, [id^="px-captcha"]') || /robot or human|verify your identity|access denied/i.test(doc.title || '')) return 'captcha';
    return null;
  }

  OE.registerAdapter({
    id: 'sams_club',
    label: "Sam's Club",
    hosts: ['www.samsclub.com'],
    loginHosts: ['identity.samsclub.com'],
    startUrl: listUrl(1),
    matchPatterns: ['https://www.samsclub.com/*'],
    approach: 'page JSON (embedded in the HTML or fetched by the page itself), rendered text as a fill-in',
    detectBlock,
    run,
    _test: { extractListEntries, extractOrder, orderFromDom, orderFromJson, channelFrom, sumMoneyList },
  });
})((globalThis.OrderExport = globalThis.OrderExport || {}));
