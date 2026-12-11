// Browser test: loads the unpacked extension in Chromium, serves the fake merchant sites in
// place of the real ones (no real network, no account), and runs one export per merchant
// through the real popup, service worker, content scripts and chrome.downloads.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { samsRoutes, amazonRoutes } = require('./fixtures/site.js');

const EXT = path.resolve(__dirname, '..');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'oe-profile-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    acceptDownloads: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const hits = [];
  const serve = (routes) => (route) => {
    const req = route.request();
    hits.push(`${req.method()} ${req.url()}`);
    const r = routes(req.url(), req.method(), req.postData());
    return route.fulfill({ status: r.status, contentType: r.contentType, body: r.body });
  };
  await ctx.route('https://www.samsclub.com/**', serve(samsRoutes(true))); // client-rendered variant
  await ctx.route('https://www.amazon.com/**', serve(amazonRoutes()));
  // Anything else is blocked. Images are the fake page's own <img> tags loading inside the
  // hidden frame (a real page loads its own assets too); every other kind would be a leak.
  await ctx.route(/^https:\/\/(?!www\.samsclub\.com|www\.amazon\.com)/, (route) => {
    if (route.request().resourceType() !== 'image') hits.push(`OTHER ${route.request().url()}`);
    return route.abort();
  });

  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;

  async function exportOnce(merchant, startUrl, start, end) {
    const site = await ctx.newPage();
    await site.goto(startUrl);
    const popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
    await popup.selectOption('#merchant', merchant);
    await popup.fill('#start', start);
    await popup.fill('#end', end);
    await popup.click('#export');
    const seen = new Set();
    let saved = null;
    const t0 = Date.now();
    for (;;) {
      const err = await popup.locator('#error').textContent();
      if (err) throw new Error(`popup error: ${err}`);
      const msg = await popup.locator('#message').textContent();
      if (msg && !seen.has(msg)) { seen.add(msg); console.log(`  [${merchant}] ${msg}`); }
      if (/^Saved /.test(msg)) { saved = msg.split(' ')[1]; break; }
      if (Date.now() - t0 > 180000) throw new Error('timed out');
      await popup.waitForTimeout(250);
    }
    const items = await sw.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
    const doc = JSON.parse(fs.readFileSync(items[0].filename, 'utf8'));
    await popup.close();
    await site.close();
    // Playwright stores downloads under a generated name; the name the extension asked for is in the popup message.
    return { doc, file: saved, progress: [...seen] };
  }

  try {
    const a = await exportOnce('amazon', 'https://www.amazon.com/your-orders/orders', '2026-11-01', '2026-11-30');
    assert.equal(a.file, 'amazon-orders_2026-11-01_2026-11-30.json');
    assert.equal(a.doc.orders.length, 2);
    assert.deepEqual(a.doc.warnings, []);
    assert.ok(a.progress.includes('order 2 of 2'));

    const s = await exportOnce('sams_club', 'https://www.samsclub.com/en/orders?page=1', '2026-07-01', '2026-07-31');
    assert.equal(s.file, 'sams-club-orders_2026-07-01_2026-07-31.json');
    assert.deepEqual(s.doc.orders.map((o) => [o.order_id, o.total, o.items.length, o.data_source]), [['7000123456789', 62.36, 2, 'json'], ['10441561094', 198.88, 3, 'page_text']]);
    assert.match(s.doc.method, /rendered_page\+page_json/);
    // three cursor pages behind the page's own next button; the third is older than the range
    assert.equal(s.doc.counts.pages_read, 3);
    assert.equal(s.doc.counts.orders_listed, 3);
    assert.ok(!s.doc.warnings.some((w) => /purchase history/i.test(w)), 'no paging warning');

    const other = hits.filter((h) => h.startsWith('OTHER'));
    assert.deepEqual(other, [], 'the extension must not contact any other host');
    console.log(`PASS: both exports completed; ${hits.length} requests, all to the two merchant hosts.`);
  } finally {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
