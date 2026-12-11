// Adapter registry and the export run itself. Merchant-agnostic.
//
// An adapter is: { id, label, hosts[], startUrl, matchPatterns[], approach,
//                  detectBlock(doc, url) -> 'login' | 'captcha' | null,
//                  run(session, {start, end}) -> { orders[], counts, method } }
(function (OE) {
  'use strict';
  OE.adapters = OE.adapters || {};
  OE.registerAdapter = (a) => { OE.adapters[a.id] = a; };

  OE.adapterForHost = (hostname) => Object.values(OE.adapters).find((a) => a.hosts.includes(hostname) || (a.loginHosts || []).includes(hostname)) || null;

  OE.runExport = async function runExport({ merchant, start, end, onProgress, isCancelled, pauseMs, fetchImpl, parseHtml, now }) {
    const adapter = OE.adapters[merchant];
    if (!adapter) throw new OE.ExportError('parse', `Unknown merchant "${merchant}".`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) {
      throw new OE.ExportError('parse', 'Pick a start date that is on or before the end date.');
    }
    const session = OE.createSession({ adapter, onProgress, isCancelled, pauseMs, fetchImpl, parseHtml });
    session.progress(`Reading ${adapter.label} order history…`);
    const result = await adapter.run(session, { start, end });

    const orders = result.orders.map(OE.output.normalizeOrder).sort((a, b) => (a.order_date || '').localeCompare(b.order_date || '') || String(a.order_id).localeCompare(String(b.order_id)));
    const warnings = session.warnings.slice();
    for (const o of orders) for (const w of OE.checks.checkOrder(o)) warnings.push(w);
    for (const w of OE.checks.checkCounts(result.counts, orders.length)) warnings.push(w);

    const doc = {
      merchant: adapter.id,
      exported_at: (now ? now() : new Date()).toISOString(),
      date_range: { start, end },
      warnings,
      orders,
      // Extra, beyond the base schema:
      counts: Object.assign({ exported: orders.length }, result.counts || {}),
      method: result.method || adapter.approach,
      extension_version: OE.version || null,
    };
    return { doc, json: OE.output.toJson(doc), fileName: OE.output.fileName(adapter.id, start, end), requests: session.requests };
  };
})((globalThis.OrderExport = globalThis.OrderExport || {}));
