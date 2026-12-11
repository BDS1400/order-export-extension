// Normalises orders to the output schema and writes the JSON file text.
(function (OE) {
  'use strict';
  const { round2, parseDate, last4, cardType, scrubCard } = OE.util;

  const MONEY_KEYS = new Set(['subtotal', 'tax', 'shipping_and_fees', 'discounts', 'gift_card_or_points_applied', 'total', 'unit_price', 'line_total', 'amount', 'card_total', 'refund_total']);
  const CHANNELS = new Set(['online', 'club', 'scan_and_go', 'digital', 'subscribe_and_save']);
  const money = (v) => (typeof v === 'number' && Number.isFinite(v) ? round2(v) : null);
  const str = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  function normalizeItem(i) {
    const out = {
      item_number: str(i.item_number),
      name: str(i.name),
      category: str(i.category),
      quantity: num(i.quantity),
      unit_price: money(i.unit_price),
      line_total: money(i.line_total),
      taxable: typeof i.taxable === 'boolean' ? i.taxable : null,
      status: str(i.status),
      image_url: str(i.image_url),
      item_url: str(i.item_url),
    };
    if (i.seller !== undefined) out.seller = str(i.seller);
    return out;
  }

  function normalizeOrder(o) {
    const out = {
      order_id: str(o.order_id),
      order_date: parseDate(o.order_date),
      channel: CHANNELS.has(o.channel) ? o.channel : null,
      placed_by: str(o.placed_by),
      club_number: str(o.club_number),
      subtotal: money(o.subtotal),
      tax: money(o.tax),
      shipping_and_fees: money(o.shipping_and_fees),
      discounts: money(o.discounts),
      gift_card_or_points_applied: money(o.gift_card_or_points_applied),
      total: money(o.total),
      items: (o.items || []).map(normalizeItem),
      charges: (o.charges || []).map((c) => ({
        date: parseDate(c.date),
        amount: money(c.amount),
        // a known brand name, else the site's wording with every digit removed
        card_type: cardType(c.card_type) || str(String(c.card_type || '').replace(/[\d*•]+/g, ' ').replace(/\s+/g, ' ')),
        card_last4: last4(c.card_last4),
        descriptor: str(scrubCard(c.descriptor)),
        items: c.items || [],
      })),
      refunds: (o.refunds || []).map((r) => ({ date: parseDate(r.date), amount: money(r.amount), items: r.items || [] })),
      source_url: str(o.source_url),
      // Extra detail for bookkeeping, beyond the base schema:
      card_total: money(o.card_total),
      refund_total: money(o.refund_total),
      status: str(o.status),
      invoice_url: str(o.invoice_url),
      ship_to: o.ship_to || null,
      fee_lines: o.fee_lines || [],
      data_source: str(o.data_source),
    };
    return out;
  }

  // Money is written with exactly two decimals (18.50, not 18.5).
  function toJson(doc) {
    const MARK = '\u0001$';
    const text = JSON.stringify(
      doc,
      function (key, value) {
        if (MONEY_KEYS.has(key) && typeof value === 'number') return MARK + value.toFixed(2);
        return value;
      },
      2
    );
    return text.replace(/"\\u0001\$(-?\d+\.\d{2})"/g, '$1') + '\n';
  }

  const fileName = (merchantId, start, end) => `${merchantId.replace(/_/g, '-')}-orders_${start}_${end}.json`;

  OE.output = { normalizeOrder, normalizeItem, toJson, fileName, MONEY_KEYS };
})((globalThis.OrderExport = globalThis.OrderExport || {}));
