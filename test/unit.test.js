'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

for (const f of ['core/util.js', 'core/session.js', 'core/checks.js', 'core/output.js', 'core/runner.js', 'adapters/sams_club.js', 'adapters/amazon.js']) require(`../${f}`);
const OE = globalThis.OrderExport;
const U = OE.util;
const { samsRoutes, amazonRoutes } = require('./fixtures/site.js');

const parseHtml = (html) => new JSDOM(html).window.document;
function fakeFetch(routes, log) {
  return async (url, init = {}) => {
    log.push(`${init.method || 'GET'} ${url}`);
    const r = routes(url, init.method || 'GET', init.body);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, url, text: async () => r.body };
  };
}
const runWith = (merchant, routes, start, end, log = []) =>
  OE.runExport({ merchant, start, end, pauseMs: 0, parseHtml, fetchImpl: fakeFetch(routes, log), now: () => new Date('2026-12-11T12:00:00Z') });

test('money, dates and card numbers', () => {
  assert.equal(U.parseMoney('$1,234.5'), 1234.5);
  assert.equal(U.parseMoney('-$5.99'), -5.99);
  assert.equal(U.parseMoney('($5.99)'), -5.99);
  assert.equal(U.parseMoney('Free'), 0);
  assert.equal(U.parseMoney({ value: 18.479999 }), 18.48);
  assert.equal(U.parseMoney('n/a'), null);
  assert.equal(U.parseDate('Jul 20, 2026'), '2026-07-20');
  assert.equal(U.parseDate('December 8, 2026'), '2026-12-08');
  assert.equal(U.parseDate('2026-07-15T23:59:00.000-0400'), '2026-07-15');
  assert.equal(U.parseDate('soon'), null);
  assert.equal(U.last4('Visa ending in 4111111111119479'), '9479');
  assert.equal(U.cardType('VISA'), 'Visa');
});

test('money is written with two decimals and the file name follows the pattern', () => {
  const text = OE.output.toJson({ orders: [{ total: 18.5, items: [{ quantity: 2, unit_price: 9, line_total: 18 }] }] });
  assert.match(text, /"total": 18\.50/);
  assert.match(text, /"unit_price": 9\.00/);
  assert.match(text, /"quantity": 2,/);
  assert.equal(JSON.parse(text).orders[0].total, 18.5);
  assert.equal(OE.output.fileName('sams_club', '2026-07-01', '2026-07-31'), 'sams-club-orders_2026-07-01_2026-07-31.json');
});

test('checks flag sums that do not add up', () => {
  const o = OE.output.normalizeOrder({ order_id: '1', order_date: '2026-01-02', subtotal: 10, tax: 1, total: 12, items: [{ name: 'a', quantity: 1, line_total: 9 }], charges: [{ amount: 11 }], refunds: [] });
  const w = OE.checks.checkOrder(o);
  assert.equal(w.length, 3);
  assert.match(w[0], /items add up to \$9\.00 but the subtotal is \$10\.00/);
  assert.match(w[1], /but the total is \$12\.00/);
  assert.match(w[2], /charges less refunds come to \$11\.00/);
});

test("Sam's Club: one-month export", async () => {
  const log = [];
  const { doc, json, fileName } = await runWith('sams_club', samsRoutes(false), '2026-07-01', '2026-07-31', log);
  assert.equal(fileName, 'sams-club-orders_2026-07-01_2026-07-31.json');
  // the in-club fixture carries JSON only, and that JSON names the card but not the amount
  assert.deepEqual(doc.warnings, ['Order 7000123456789: a charge has no amount, so charges cannot be compared with the order.']);
  assert.deepEqual(doc.orders.map((o) => o.order_id), ['7000123456789', '10441561094']);

  const club = doc.orders[0]; // read from the page JSON
  assert.equal(club.order_date, '2026-07-15');
  assert.equal(club.channel, 'club');
  assert.equal(club.club_number, '6388');
  assert.equal(club.placed_by, 'Test Member');
  assert.equal(club.total, 62.36);
  assert.equal(club.data_source, 'json');
  assert.deepEqual(club.items.map((i) => [i.item_number, i.quantity, i.unit_price, i.line_total, i.taxable]), [['880001', 2, 19.98, 39.96, true], ['880002', 1, 20, 20, false]]);
  assert.equal(club.items[0].image_url, 'https://i5.samsclubimages.com/asr/880001.jpg');
  assert.deepEqual(club.charges, [{ date: null, amount: null, card_type: 'Visa', card_last4: '9479', descriptor: null, items: ['880001', '880002'] }]);

  const online = doc.orders[1]; // read from the rendered text, two shipment groups merged
  assert.equal(online.order_date, '2026-07-20');
  assert.equal(online.channel, 'online');
  assert.equal(online.subtotal, 191.29);
  assert.equal(online.tax, 7.59);
  assert.equal(online.shipping_and_fees, 0);
  assert.equal(online.total, 198.88);
  assert.equal(online.items.length, 3);
  assert.deepEqual(online.items[1], { item_number: '990002', name: "Member's Mark Copy Paper, 10 Reams", category: null, quantity: 2, unit_price: 36.4, line_total: 72.8, taxable: null, status: 'Delivered on Fri, Jul 24', image_url: 'https://i5.samsclubimages.com/asr/990002.jpg', item_url: 'https://www.samsclub.com/ip/member-s-mark-copy-paper-reams/990002' });
  assert.deepEqual(online.charges.map((c) => [c.amount, c.card_type, c.card_last4, c.date]), [[198.88, 'Visa', '9479', null]]);
  assert.equal(online.source_url, 'https://www.samsclub.com/en/orders/10441561094?groupId=g1');
  assert.match(json, /"total": 198\.88/);
  assert.ok(log.every((l) => l.startsWith('GET https://www.samsclub.com/')));
});

test('Amazon: one-month export with per-shipment charges, a refund and a gift card', async () => {
  const log = [];
  const { doc, fileName } = await runWith('amazon', amazonRoutes(), '2026-11-01', '2026-11-30', log);
  assert.equal(fileName, 'amazon-orders_2026-11-01_2026-11-30.json');
  assert.deepEqual(doc.warnings, []);
  assert.deepEqual(doc.orders.map((o) => o.order_id), ['113-1111111-2222222', 'D01-1234567-1234567']);
  assert.deepEqual(doc.counts.site_reported, [{ scope: 'Amazon orders placed in 2026', site: 3, listed: 3 }]);

  const o = doc.orders[0];
  assert.equal(o.channel, 'online');
  assert.deepEqual([o.subtotal, o.tax, o.shipping_and_fees, o.discounts, o.gift_card_or_points_applied, o.total, o.card_total], [70, 4.5, 5.99, 5.99, 10, 74.5, 64.5]);
  assert.deepEqual(o.items.map((i) => [i.item_number, i.quantity, i.unit_price, i.line_total, i.status, i.seller]), [
    ['B0AAAAAAA1', 2, 20, 40, 'Delivered November 8', 'Example Seller'],
    ['B0AAAAAAA2', 1, 30, 30, 'Delivered November 12', 'Example Seller']]);
  assert.equal(o.items[0].image_url, 'https://m.media-amazon.com/images/I/B0AAAAAAA1.jpg');
  assert.deepEqual(o.charges.map((c) => [c.date, c.amount, c.card_type, c.card_last4, c.descriptor]), [
    ['2026-11-12', 32.25, 'Visa', '3918', 'AMZN Mktp US'],
    ['2026-11-08', 32.25, 'Visa', '3918', 'Amazon.com']]);
  assert.deepEqual(o.refunds, [{ date: '2026-11-15', amount: 10.75, items: [] }]);

  const d = doc.orders[1];
  assert.equal(d.channel, 'digital');
  assert.deepEqual([d.subtotal, d.tax, d.total], [4.99, 0.39, 5.38]);
  assert.deepEqual(d.charges.map((c) => [c.date, c.amount, c.card_type, c.card_last4, c.items]), [['2026-11-21', 5.38, 'Mastercard', '4444', ['B0DDDDDDD1']]]);
  assert.equal(log.filter((l) => l.startsWith('POST')).length, 1); // one "Next Page" on Your Transactions
  assert.ok(log.every((l) => / https:\/\/www\.amazon\.com\//.test(l)));
});

test('a sign-in page stops the export with a clear error and no file', async () => {
  await assert.rejects(runWith('amazon', amazonRoutes({ signedOut: true }), '2026-11-01', '2026-11-30'), (e) => e.code === 'login' && /signed out of Amazon/.test(e.message));
});

test('requests to any other host are refused', async () => {
  const s = OE.createSession({ adapter: OE.adapters.amazon, pauseMs: 0, parseHtml, fetchImpl: async () => { throw new Error('should not be called'); } });
  await assert.rejects(s.fetchDoc('https://example.com/x'), (e) => e.code === 'blocked');
});

test('cancel stops before the next request', async () => {
  let n = 0;
  const p = OE.runExport({ merchant: 'amazon', start: '2026-11-01', end: '2026-11-30', pauseMs: 0, parseHtml, fetchImpl: fakeFetch(amazonRoutes(), []), isCancelled: () => ++n > 4 });
  await assert.rejects(p, (e) => e.code === 'cancelled');
});

test('review fixes: signs, dates, card digits, channel, unknown sums', () => {
  assert.equal(U.parseMoney('Widget - $5.99'), 5.99); // a dash in a label is not a minus sign
  assert.equal(U.parseMoney('- $5.99'), -5.99);
  assert.equal(U.parseDate('13/45/2026'), null);
  assert.equal(U.last4('Visa ending in 1234 exp 12/2027'), '1234');
  const c = OE.output.normalizeOrder({ charges: [{ card_type: 'STORECARD 4111111111111111', card_last4: '4111111111111111', descriptor: 'PAYMENT 4111 1111 1111 1111 REF', amount: 1 }] }).charges[0];
  assert.deepEqual([c.card_type, c.card_last4, c.descriptor], ['STORECARD', '1111', 'PAYMENT ****1111 REF']);
  const S = OE.adapters.sams_club._test;
  assert.equal(S.channelFrom([], 'Membership renewal'), null);
  assert.equal(S.channelFrom([], 'Scan & Go'), 'scan_and_go');
  assert.equal(S.channelFrom(['IN_STORE'], 'Shipping'), 'club');
  assert.equal(S.channelFrom(['GLASS'], ''), 'online');
  assert.equal(S.sumMoneyList([{ value: 1 }, { label: 'no amount' }]), null);
  assert.equal(S.sumMoneyList([]), 0);
});

test('count check compares the list with what was exported', () => {
  assert.deepEqual(OE.checks.checkCounts({ listed_in_range: 3, site_reported: [{ scope: '2026', site: 40, listed: 38 }] }, 2), [
    'Count check: the site lists 3 orders in the range, but 2 were exported.',
    'Count check: 2026: the site says 40 orders, but 38 were found while paging.']);
  assert.deepEqual(OE.checks.checkCounts({ listed_in_range: null, site_reported: [] }, 2), []);
});

test("Sam's Club page JSON: tip, Scan & Go, store card, item prices after a discount", () => {
  const S = OE.adapters.sams_club._test;
  const j = S.orderFromJson([{ order: {
    id: '900000000000000000001', type: 'IN_STORE', orderDate: '2026-03-03T10:00:00.000-0500',
    priceDetails: { subTotal: { value: 50 }, taxTotal: { value: 2 }, grandTotal: { value: 42 }, driverTip: { value: 3 }, fees: [], discounts: [{ label: 'Promo', value: 10 }] },
    paymentMethods: [{ paymentType: 'CREDITCARD', cardType: 'SAMS_CONSUMER_CREDIT', description: 'Ending in 0007' }],
    groups_2101: [{ status: { statusType: 'Scan & Go' }, items: [{ quantity: 1, productInfo: { name: 'Invented Item' }, priceInfo: { linePrice: { value: 40 } } }] }],
  } }], '900000000000000000001');
  assert.equal(j.total, 45); // grandTotal 42 + tip 3
  assert.equal(j.shipping_and_fees, 3);
  assert.equal(S.channelFrom(j.types, '', j.groupLabels), 'scan_and_go');
  const o = OE.output.normalizeOrder({ order_id: '1', order_date: j.order_date, subtotal: j.subtotal, tax: j.tax, shipping_and_fees: j.shipping_and_fees, discounts: j.discounts, total: j.total, items: j.items,
    charges: j.payments.map((p) => ({ ...p, amount: 45 })), refunds: [] });
  assert.equal(o.charges[0].card_type, "Sam's Club Credit");
  assert.deepEqual(OE.checks.checkOrder(o), []); // items 40 = subtotal 50 - discounts 10; 50 + 2 + 3 - 10 = 45
});

test('Amazon list: an id-shaped number in an advertisement is not an order; an unreadable list stops the run', async () => {
  const A = OE.adapters.amazon._test;
  const ad = parseHtml('<body><div id="a-page"><span class="num-orders">116 orders</span><div>Application 142-0000000-0000000</div></div></body>');
  assert.deepEqual(A.parseList(ad, 'https://www.amazon.com/your-orders/orders'), { count: 116, entries: [] });
  const linkOnly = parseHtml('<body><ul><li><span>Order placed</span> <span>March 3, 2026</span> <a href="/your-orders/order-details?orderID=111-0000001-0000001&ref=x">Details</a><a href="/gp/css/summary/print.html?orderID=111-0000001-0000001">Invoice</a></li><li><span>March 9, 2026</span><a href="/gp/your-account/order-details?orderID=111-0000002-0000002">Details</a></li></ul></body>');
  assert.deepEqual(A.parseList(linkOnly, 'https://www.amazon.com/your-orders/orders').entries, [
    { order_id: '111-0000001-0000001', date: '2026-03-03', url: 'https://www.amazon.com/your-orders/order-details?orderID=111-0000001-0000001&ref=x' },
    { order_id: '111-0000002-0000002', date: '2026-03-09', url: 'https://www.amazon.com/gp/your-account/order-details?orderID=111-0000002-0000002' }]);
});
