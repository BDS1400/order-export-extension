// A small fake of both merchant sites, used by the unit tests and the browser test.
// The markup is written from the public page layout (and the Walmart-platform JSON shape for
// Sam's Club); it is NOT a recording of a real signed-in session. All data is invented.
'use strict';

const page = (title, body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;
const html = (body) => ({ status: 200, contentType: 'text/html; charset=utf-8', body });
const json = (obj) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(obj) });

// ------------------------------------------------------------------ Sam's Club

const price = (v) => `<span class="vh">current price $${v}</span><span aria-hidden="true">$${v.split('.')[0]}<sup>${v.split('.')[1]}</sup></span>`;
const samsItem = (id, name, unit, qty, line) => `
  <div class="row"><img src="https://i5.samsclubimages.com/asr/${id}.jpg" alt="${name}">
    <div><a href="/ip/${name.toLowerCase().replace(/[^a-z]+/g, '-')}/${id}">${name}</a><div>$${unit}</div><div>Qty ${qty}</div></div>
    <div>${price(line)}</div><button>Add to Cart</button></div>`;

function samsDetail({ date, id, status, items, sub, tax, total, last4, more = '' }) {
  return page('Order details', `
    <nav><a href="/en/orders">Purchase history</a></nav>
    <h1><span>${date}</span> | <span>Order ${id.replace(/(\d{4})(\d{4})(\d+)/, '$1 $2 $3')}</span></h1>
    <section><div>Shipping</div><h2>${status}</h2><div>${items.length} item${items.length > 1 ? 's' : ''}</div>${items.join('')}</section>
    ${more}
    <aside><h2>Shipping address</h2><div>TEST MEMBER</div><div>1 EXAMPLE AVE, COLUMBUS, OH, 43215</div>
      <h2>Payment method</h2><div><img alt="VISA" src="https://i5.samsclubimages.com/visa.svg"><span>*${last4}</span><span>$${total}</span></div>
      <div><span>Subtotal</span><span>$${sub}</span></div><div><span>Shipping</span><span>Free</span></div>
      <div><span>Sales tax</span><span>$${tax}</span></div><div><span>Total</span><span>$${total}</span></div></aside>`);
}

const SAMS_A1 = samsDetail({ date: 'Jul 20, 2026', id: '10441561094', status: 'Delivered on Wed, Jul 22', sub: '191.29', tax: '7.59', total: '198.88', last4: '9479',
  items: [samsItem('990001', 'Frito-Lay Baked Mix Chips, Variety Pack, 30 ct.', '18.48', 1, '18.48')],
  more: '<h2>More from this order</h2><a href="/en/orders/10441561094?groupId=g2">View details</a>' });
const SAMS_A2 = samsDetail({ date: 'Jul 20, 2026', id: '10441561094', status: 'Delivered on Fri, Jul 24', sub: '191.29', tax: '7.59', total: '198.88', last4: '9479',
  items: [samsItem('990002', "Member's Mark Copy Paper, 10 Reams", '36.40', 2, '72.80'), samsItem('990003', 'Heavy Duty Shelving Unit', '100.01', 1, '100.01')] });
const SAMS_OLD = samsDetail({ date: 'Apr 2, 2026', id: '10330000001', status: 'Delivered on Sat, Apr 4', sub: '10.00', tax: '0.75', total: '10.75', last4: '9479',
  items: [samsItem('990009', 'Old Order Item One', '10.00', 1, '10.00')] });

// In-club receipt: no readable markup, data only as page JSON (Walmart-platform shape).
const SAMS_CLUB_ORDER = {
  id: '7000123456789', displayId: '7000-1234-56789', type: 'IN_STORE', orderDate: '2026-07-15T14:03:00.000-0400',
  clubNumber: '6388', customer: { firstName: 'Test', lastName: 'Member' },
  priceDetails: { subTotal: { value: 59.96, displayValue: '$59.96' }, taxTotal: { value: 2.4 }, grandTotal: { value: 62.36 }, fees: [], discounts: [] },
  paymentMethods: [{ paymentType: 'CREDITCARD', cardType: 'VISA', description: 'Ending in 9479', displayValues: ['Ending in 9479'] }],
  groups_2101: [{ status: { statusType: 'PURCHASED' }, items: [
    { quantity: 2, productInfo: { name: 'Nitrile Gloves, 200 ct.', usItemId: '880001', imageInfo: { thumbnailUrl: 'https://i5.samsclubimages.com/asr/880001.jpg' }, canonicalUrl: '/ip/nitrile-gloves/880001' }, priceInfo: { linePrice: { value: 39.96 }, unitPrice: { value: 19.98 } }, isTaxable: true },
    { quantity: 1, productInfo: { name: 'Bottled Water, 40 pk.', usItemId: '880002' }, priceInfo: { linePrice: { value: 20.0 } }, isTaxable: false }] }],
};
const nextDataPage = (title, data, body = '<div id="__next"></div>') => page(title, `${body}<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: data }, page: '/orders', buildId: 'test' })}</script>`);

const SAMS_LIST_1 = `
  <div class="chips"><button>All</button><button>In Club</button><button>Scan & Go</button><button>Online</button></div>
  <div class="card"><div>Shipping</div><h3>Delivered on Wed, Jul 22</h3><div>1 item</div><a href="/en/orders/10441561094?groupId=g1">View details</a></div>
  <div class="card"><div>Shipping</div><h3>Delivered on Fri, Jul 24</h3><div>2 items</div><a href="/en/orders/10441561094?groupId=g2">View details</a></div>
  <div class="card"><div>In club purchase</div><h3>Purchased on Wed, Jul 15</h3><div>2 items</div><a href="/en/orders/7000123456789">View details</a></div>`;
const SAMS_LIST_2 = `<div class="card"><div>Shipping</div><h3>Delivered on Sat, Apr 4</h3><div>1 item</div><a href="/en/orders/10330000001">View details</a></div>`;

// Client-rendered purchase history: one address, cursor paging behind the page's own button.
// Shape and the button marker follow the structure a diagnostics file showed; data is invented.
const histOrder = (id, date, type, groups) => ({ id, displayId: id, type, isInStore: type === 'IN_STORE', orderDate: date, itemCount: 1, priceDetails: { orderTotal: { value: 1, displayValue: '$1.00' } },
  groups: groups.map((g) => ({ orderId: id, groupId: g, fulfillmentType: type === 'IN_STORE' ? 'IN_STORE' : 'SHIPPING', items: [{ id: '1', name: 'x', quantity: 1 }] })) });
const histPage = (next, orders) => ({ data: { purchaseHistory: { activeGroupsCount: 0, pageInfo: { nextPageCursor: next, prevPageCursor: null }, orders } } });
const SAMS_HISTORY = {
  '': histPage('c2', [histOrder('10441561094', '2026-07-20T10:00:00.000-0400', 'GLASS', ['g1', 'g2'])]),
  c2: histPage('c3', [{ id: '7000123456789', displayId: '7000123456789', type: 'IN_STORE', isInStore: true, orderDate: '2026-07-15T14:03:00.000-0400', groups: [] }]),
  c3: histPage(null, [histOrder('10330000001', '2026-04-02T09:00:00.000-0400', 'GLASS', [])]),
};
const SAMS_HISTORY_SCRIPT = `
  let cursor = '';
  const load = () => fetch('/orchestra/cph/graphql/PurchaseHistoryV3/testhash?cursor=' + cursor).then((r) => r.json()).then((d) => {
    const h = d.data.purchaseHistory; cursor = h.pageInfo.nextPageCursor;
    document.getElementById('app').innerHTML = h.orders.map((o, i) => '<div data-testid="order-' + i + '">' + o.itemCount + ' items</div>').join('')
      + '<button data-automation-id="next-pages-button"' + (cursor ? '' : ' disabled') + '>Next</button>';
    document.querySelector('[data-automation-id="next-pages-button"]').addEventListener('click', load);
  });
  load();`;

// csr=true: pages are empty shells whose own script fetches JSON and then renders,
// which is the case the hidden-frame path exists for.
function samsRoutes(csr) {
  const shell = (endpoint, render) => page('Sams', '<div id="app"></div>', `<script>fetch(${JSON.stringify(endpoint)}).then(r=>r.json()).then(d=>{${render}});</script>`);
  return (url) => {
    const u = new URL(url);
    const p = u.pathname;
    const pg = u.searchParams.get('page') || '1';
    const group = u.searchParams.get('groupId');
    if (p.startsWith('/orchestra/cph/graphql/PurchaseHistoryV3/')) return json(SAMS_HISTORY[u.searchParams.get('cursor') || ''] || { data: { purchaseHistory: { pageInfo: { nextPageCursor: null }, orders: [] } } });
    if (p === '/orchestra/order/7000123456789') return json({ data: { order: SAMS_CLUB_ORDER } });
    if (p === '/en/orders') {
      if (csr) return html(page('Sams', '<div id="app"></div>', `<script>${SAMS_HISTORY_SCRIPT}</script>`)); // ?page=N is ignored, as on the real site
      return html(page('Purchase history', pg === '1' ? SAMS_LIST_1 : pg === '2' ? SAMS_LIST_2 : '<p>No more purchases</p>'));
    }
    if (p === '/en/orders/10441561094') return html(group === 'g2' ? SAMS_A2 : SAMS_A1);
    if (p === '/en/orders/10330000001') return html(SAMS_OLD);
    if (p === '/en/orders/7000123456789') {
      return html(csr ? shell('/orchestra/order/7000123456789', 'document.getElementById("app").textContent="In club purchase"') : nextDataPage('Order details', { initialData: { data: { order: SAMS_CLUB_ORDER } } }));
    }
    return { status: 404, contentType: 'text/html', body: page('Not found', '<p>Not found</p>') };
  };
}

// ------------------------------------------------------------------ Amazon

const amzCard = (id, date, total, digital) => `
  <div class="order-card js-order-card"><div class="order-header">
    <div><span>Order placed</span><span>${date}</span></div><div><span>Total</span><span>$${total}</span></div>
    <div class="yohtmlc-order-id"><span>Order #</span><span dir="ltr">${id}</span></div>
    <a href="${digital ? `/gp/digital/your-account/order-summary.html?orderID=${id}` : `/gp/your-account/order-details?orderID=${id}`}">View order details</a></div></div>`;
const amzList = `<div id="a-page"><div class="ad"><a href="/dp/B0ADADADAD">Invented Store Card</a> Application 142-0000000-0000000</div><span class="num-orders">3 orders</span> placed in 2026
  ${amzCard('112-7430816-8265831', 'December 8, 2026', '49.41')}${amzCard('D01-1234567-1234567', 'November 20, 2026', '5.38', true)}${amzCard('113-1111111-2222222', 'November 5, 2026', '64.50')}</div>`;

const amzItem = (asin, title, unit, qty) => `
  <div class="a-fixed-left-grid"><div class="a-col-left"><a href="/dp/${asin}"><img src="https://m.media-amazon.com/images/I/${asin}.jpg" alt="${title}"></a>${qty > 1 ? `<span class="od-item-view-qty">${qty}</span>` : ''}</div>
    <div class="a-col-right"><div data-component="itemTitle"><a href="/dp/${asin}?ref=ppx">${title}</a></div><div>Sold by: Example Seller</div>
    <div data-component="unitPrice"><span class="a-price"><span class="a-offscreen">$${unit}</span><span aria-hidden="true">$${unit}</span></span></div></div></div>`;
const amzSummary = (rows) => `<div id="od-subtotals">${rows.map(([l, v]) => `<div class="a-row"><div class="a-column"><span>${l}</span></div><div class="a-column"><span>${v}</span></div></div>`).join('')}</div>`;

const AMZ_113 = page('Order Details', `<div id="a-page"><div id="orderDetails"><h1>Order Details</h1>
  <div><span>Order placed November 5, 2026</span><span>Order # 113-1111111-2222222</span></div>
  <div data-component="shippingAddress"><h5>Ship to</h5><div>Test Buyer</div><div>1 EXAMPLE AVE</div></div>
  <div><h5>Payment method</h5><div>Visa ending in 3918</div></div>
  <div class="shipment"><div data-component="shipmentStatus">Delivered November 8</div>${amzItem('B0AAAAAAA1', 'Packing Tape, 6 Rolls', '20.00', 2)}</div>
  <div class="shipment"><div data-component="shipmentStatus">Delivered November 12</div>${amzItem('B0AAAAAAA2', 'Label Printer Paper', '30.00', 1)}</div>
  ${amzSummary([['Item(s) Subtotal:', '$70.00'], ['Shipping & Handling:', '$5.99'], ['Free Shipping:', '-$5.99'], ['Total before tax:', '$70.00'], ['Estimated tax to be collected:', '$4.50'], ['Gift Card Amount:', '-$10.00'], ['Grand Total:', '$64.50']])}
  </div><div class="a-carousel-container"><a href="/dp/B0ZZZZZZZ9">Buy it again: Other Thing</a><span>$9.99</span></div></div>`);
const AMZ_D01 = page('Digital Order Summary', `<div id="a-page"><h1>Details for Order #D01-1234567-1234567</h1>
  <div>Digital Order: November 20, 2026</div>
  <table><tr><td><a href="/dp/B0DDDDDDD1">Example eBook, Kindle Edition</a><div>Sold by: Example Publisher</div></td><td>$4.99</td></tr></table>
  <div>Mastercard ending in 4444</div>
  <div>Item(s) Subtotal: $4.99</div><div>Tax Collected: $0.39</div><div>Grand Total: $5.38</div></div>`);
const AMZ_112 = page('Order Details', `<div id="a-page"><div id="orderDetails"><div>Order placed December 8, 2026</div>
  ${amzItem('B09M3QKSZF', 'Strapping Cutter', '27.87', 1)}${amzSummary([['Item(s) Subtotal:', '$27.87'], ['Estimated tax to be collected:', '$2.23'], ['Grand Total:', '$30.10']])}</div></div>`);

const txn = (method, amount, order, descriptor) => `<div class="line"><div><span>${method}</span><span>${amount}</span></div><div><a href="#">${order}</a></div><div><span>${descriptor}</span></div></div>`;
const AMZ_TXN_1 = page('Your Transactions', `<div id="a-page"><h1>Transactions</h1><form method="post" action="/cpe/yourpayments/transactions">
  <input type="hidden" name="ppw-widgetState" value="STATE1">
  <div>In Progress</div>${txn('Visa ****3918', '-$30.10', 'Order #112-7430816-8265831', 'AMZN Mktp US')}
  <div>Completed</div>
  <div>November 21, 2026</div>${txn('Mastercard ****4444', '-$5.38', 'Order #D01-1234567-1234567', 'Amazon Digital')}
  <div>November 15, 2026</div>${txn('Visa ****3918', '+$10.75', 'Refund: Order #113-1111111-2222222', 'AMZN Mktp US')}
  <div>November 12, 2026</div>${txn('Visa ****3918', '-$32.25', 'Order #113-1111111-2222222', 'AMZN Mktp US')}
  <input type="submit" name='ppw-widgetEvent:DefaultNextPageNavigationEvent:{"nextPageKey":"K2"}' value="Next Page"></form></div>`);
const AMZ_TXN_2 = page('Your Transactions', `<div id="a-page"><form method="post" action="/cpe/yourpayments/transactions"><input type="hidden" name="ppw-widgetState" value="STATE2">
  <div>November 8, 2026</div>${txn('Visa ****3918', '-$32.25', 'Order #113-1111111-2222222', 'Amazon.com')}
  <div>October 30, 2026</div>${txn('Visa ****3918', '-$12.00', 'Order #114-9999999-0000000', 'Amazon.com')}
  <input type="submit" name='ppw-widgetEvent:DefaultNextPageNavigationEvent:{"nextPageKey":"K3"}' value="Next Page"></form></div>`);

function amazonRoutes(opts = {}) {
  return (url, method, body) => {
    const u = new URL(url);
    const id = u.searchParams.get('orderID');
    if (opts.signedOut) return html(page('Amazon Sign-In', '<form name="signIn"><input id="ap_email"></form>'));
    if (u.pathname === '/your-orders/orders') {
      if (u.searchParams.get('timeFilter') !== 'year-2026') return html(page('Your Orders', '<div id="a-page"><span class="num-orders">0 orders</span></div>'));
      return html(page('Your Orders', u.searchParams.get('startIndex') === '0' || !u.searchParams.get('startIndex') ? amzList : '<div id="a-page"></div>'));
    }
    if (u.pathname === '/gp/your-account/order-details') return html(id === '113-1111111-2222222' ? AMZ_113 : AMZ_112);
    if (u.pathname === '/gp/digital/your-account/order-summary.html') return html(AMZ_D01);
    if (u.pathname === '/cpe/yourpayments/transactions') {
      if (method === 'POST') return html(/STATE1/.test(body || '') && /nextPageKey/.test(decodeURIComponent(body || '')) ? AMZ_TXN_2 : page('x', '<div id="a-page"></div>'));
      return html(AMZ_TXN_1);
    }
    return { status: 404, contentType: 'text/html', body: page('Not found', '<p>Not found</p>') };
  };
}

module.exports = { samsRoutes, amazonRoutes };
