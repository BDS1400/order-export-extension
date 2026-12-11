// Glue between the popup/service worker and the export core. Runs in the merchant tab so that
// every request is an ordinary same-site request carrying the page's own cookies.
(function (OE) {
  'use strict';
  if (window !== window.top || OE.__contentLoaded) return;
  OE.__contentLoaded = true;
  OE.version = chrome.runtime.getManifest().version;
  const U = OE.util;
  let running = false;
  let cancelled = false;
  const send = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch (_) { /* extension reloaded */ } };

  // Waits are timed by the service worker: Chrome slows a page's own timers to about one a
  // minute once its tab has been in the background for a while, which would stall the export.
  const pageSleep = U.sleep;
  U.sleep = (ms) => {
    if (ms < 50) return pageSleep(ms);
    try { return chrome.runtime.sendMessage({ type: 'oe:sleep', ms }).then(() => {}, () => pageSleep(ms)); } catch (_) { return pageSleep(ms); }
  };

  function saveLocally(fileName, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = fileName;
    document.documentElement.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  function deliver(type, fileName, json, extra) {
    // Large files are saved straight from the tab; a data: URL that long cannot be handed to chrome.downloads.
    if (json.length > 1200000) { saveLocally(fileName, json); send(Object.assign({ type, fileName, saved: true }, extra)); }
    else send(Object.assign({ type, fileName, json }, extra));
  }

  async function run(msg) {
    running = true;
    cancelled = false;
    try {
      const adapter = OE.adapters[msg.merchant];
      if (!adapter) throw new OE.ExportError('parse', `Unknown merchant "${msg.merchant}".`);
      const block = adapter.detectBlock(document, location.href);
      if (!adapter.hosts.includes(location.hostname) || block === 'login') {
        throw new OE.ExportError('login', `You are signed out of ${adapter.label}. Sign in in this tab, then run the export again.`);
      }
      const res = await OE.runExport({
        merchant: msg.merchant, start: msg.start, end: msg.end,
        onProgress: (p) => send(Object.assign({ type: 'oe:progress' }, p)),
        isCancelled: () => cancelled,
      });
      deliver('oe:done', res.fileName, res.json, { orders: res.doc.orders.length, warnings: res.doc.warnings.length });
    } catch (e) {
      send({ type: 'oe:error', code: e.code || 'error', message: e.code ? e.message : `Unexpected error: ${e.message}` });
    } finally {
      running = false;
    }
  }

  // ---- diagnostics: structure only (keys, types, labels), never values ----
  const LABEL = /^(order|subtotal|total|grand|tax|sales|estimated|shipping|payment|qty|quantity|delivered|arriv|item|refund|placed|ship|sold by|club|in club|scan|pickup|purchase history|your orders|transactions|completed|in progress)/i;
  const mask = (l) => (LABEL.test(l) ? l.replace(/\d/g, '9') : l.replace(/[A-Za-z]/g, 'x').replace(/\d/g, '9')).slice(0, 80);

  function diagnose(captured) {
    const nd = document.querySelector('script#__NEXT_DATA__');
    let next = null;
    try { next = nd ? JSON.parse(nd.textContent) : null; } catch (_) { /* ignore */ }
    const attrs = (name) => [...new Set([...document.querySelectorAll(`[${name}]`)].map((e) => (e.getAttribute(name) || '').replace(/\d{4,}/g, (d) => '9'.repeat(d.length))))].slice(0, 200);
    const report = {
      what: 'Order Export page diagnostics. Structure only: JSON keys and types, element markers, and masked text (letters -> x, digits -> 9).',
      generated_at: new Date().toISOString(),
      extension_version: OE.version,
      page: location.origin + location.pathname,
      query_keys: [...new URLSearchParams(location.search).keys()],
      next_data: next ? { page: next.page, buildId: next.buildId, pageProps: U.sketch(next.props && next.props.pageProps) } : null,
      page_requests: captured.map((c) => ({ path: c.url, shape: c.json ? U.sketch(c.json) : 'not json' })),
      markers: { 'data-component': attrs('data-component'), 'data-testid': attrs('data-testid'), 'data-automation-id': attrs('data-automation-id') },
      order_links: [...new Set([...document.querySelectorAll('a[href*="order"]')].map((a) => (a.getAttribute('href') || '').split('?')[0].replace(/\d/g, '9')))].slice(0, 60),
      text: U.docLines(document.body, { alts: true }).slice(0, 700).map(mask),
    };
    const name = `order-export-diagnostics_${location.hostname}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    deliver('oe:diag', name, JSON.stringify(report, null, 2), {});
  }

  let diagFlag = false;
  try { diagFlag = sessionStorage.getItem('__oe_diag') === '1'; } catch (_) { /* storage blocked */ }
  if (diagFlag) {
    try { sessionStorage.removeItem('__oe_diag'); } catch (_) { /* ignore */ }
    const captured = [];
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || !e.data || e.data.__oe !== 'capture') return;
      let json = null;
      try { json = JSON.parse(e.data.body); } catch (_) { /* keep null */ }
      captured.push({ url: e.data.url, json });
    });
    setTimeout(() => diagnose(captured), 7000);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'oe:ping') sendResponse({ ok: true, host: location.hostname, running });
    else if (msg.type === 'oe:run') { if (!running) run(msg); sendResponse({ ok: true }); }
    else if (msg.type === 'oe:cancel') { cancelled = true; sendResponse({ ok: true }); }
    else if (msg.type === 'oe:diagnose') {
      if (running) { sendResponse({ ok: false }); return; }
      try { sessionStorage.setItem('__oe_diag', '1'); } catch (_) { /* ignore */ }
      sendResponse({ ok: true });
      location.reload();
    }
  });
})((globalThis.OrderExport = globalThis.OrderExport || {}));
