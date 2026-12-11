// Arithmetic checks. Anything that does not add up becomes a line in "warnings".
(function (OE) {
  'use strict';
  const { round2 } = OE.util;
  const TOL = 0.011;
  const n0 = (v) => (v === null || v === undefined ? 0 : v);
  const usd = (v) => `$${Number(v).toFixed(2)}`;

  function checkOrder(o) {
    const w = [];
    const id = `Order ${o.order_id}`;
    const missing = ['order_date', 'subtotal', 'tax', 'total'].filter((k) => o[k] === null || o[k] === undefined);
    if (missing.length) w.push(`${id}: not available on the site: ${missing.join(', ')}.`);

    // 1a. items add up to the subtotal
    if (!o.items.length) w.push(`${id}: no items were found.`);
    else if (o.items.some((i) => i.line_total === null)) w.push(`${id}: at least one item has no price, so the items cannot be added up.`);
    else if (o.subtotal !== null) {
      // Item prices are shown either before discounts (then they equal the subtotal) or after
      // them (then they equal subtotal - discounts). Both are right; anything else is not.
      const sum = round2(o.items.reduce((s, i) => s + i.line_total, 0));
      const net = round2(o.subtotal - n0(o.discounts));
      if (Math.abs(sum - o.subtotal) > TOL && Math.abs(sum - net) > TOL) {
        w.push(`${id}: items add up to ${usd(sum)} but the subtotal is ${usd(o.subtotal)}${n0(o.discounts) ? ` (${usd(net)} after discounts)` : ''}.`);
      }
    }

    // 1b. subtotal + tax + fees - discounts = total
    if (o.subtotal !== null && o.tax !== null && o.total !== null) {
      const calc = round2(o.subtotal + o.tax + n0(o.shipping_and_fees) - n0(o.discounts));
      if (Math.abs(calc - o.total) > TOL) {
        w.push(`${id}: subtotal ${usd(o.subtotal)} + tax ${usd(o.tax)} + shipping and fees ${usd(n0(o.shipping_and_fees))} - discounts ${usd(n0(o.discounts))} = ${usd(calc)}, but the total is ${usd(o.total)}.`);
      }
    }

    // 2. charges less refunds = what the order says hit the card
    if (o.total !== null) {
      const refunds = round2(o.refunds.reduce((s, r) => s + n0(r.amount), 0));
      const statedRefund = o.refund_total === null || o.refund_total === undefined ? refunds : o.refund_total;
      const expectedCard = o.card_total !== null && o.card_total !== undefined ? o.card_total : round2(o.total - n0(o.gift_card_or_points_applied));
      const expected = round2(expectedCard - statedRefund);
      if (o.charges.some((c) => c.amount === null)) w.push(`${id}: a charge has no amount, so charges cannot be compared with the order.`);
      else if (!o.charges.length) {
        if (expectedCard > TOL) w.push(`${id}: no card charge was found, but the order says ${usd(expectedCard)} went to a card (not shipped yet, or paid another way).`);
      } else {
        const net = round2(o.charges.reduce((s, c) => s + c.amount, 0) - refunds);
        if (Math.abs(net - expected) > TOL) w.push(`${id}: charges less refunds come to ${usd(net)}, but the order says ${usd(expected)} hit the card.`);
      }
      if (o.refund_total !== null && o.refund_total !== undefined && Math.abs(refunds - o.refund_total) > TOL) {
        w.push(`${id}: refunds found come to ${usd(refunds)}, but the order shows a refund total of ${usd(o.refund_total)}.`);
      }
    }
    return w;
  }

  // 3. number exported = number the site shows for the range
  function checkCounts(counts, exported) {
    const w = [];
    if (!counts) return w;
    if (counts.listed_in_range !== null && counts.listed_in_range !== undefined && counts.listed_in_range !== exported) {
      w.push(`Count check: the site lists ${counts.listed_in_range} orders in the range, but ${exported} were exported.`);
    }
    for (const c of counts.site_reported || []) {
      if (c.site !== null && c.site !== c.listed) w.push(`Count check: ${c.scope}: the site says ${c.site} orders, but ${c.listed} were found while paging.`);
    }
    return w;
  }

  OE.checks = { checkOrder, checkCounts };
})((globalThis.OrderExport = globalThis.OrderExport || {}));
