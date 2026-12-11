// Shared helpers. No network, no DOM globals at load time (also loaded by the service worker).
(function (OE) {
  'use strict';

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  // A sign counts only when it touches the "$" or opens the text ("Widget - $5.99" is not negative).
  const MONEY_RE = /(?:^\s*([-−+(])\s*|([-−+(]))?\$\s*(-)?\s*(\d[\d,]*(?:\.\d{1,2})?)/;
  const pad = (n) => String(n).padStart(2, '0');
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  // -> number with two decimals, or null. Never guesses: no digits means null.
  function parseMoney(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? round2(v) : null;
    if (isObj(v)) {
      for (const k of ['value', 'amount', 'price', 'displayValue', 'displayPrice', 'formatted']) {
        const m = parseMoney(v[k]);
        if (m !== null) return m;
      }
      return null;
    }
    const s = String(v).trim();
    if (/^free$/i.test(s)) return 0;
    const m = s.match(MONEY_RE);
    if (m) {
      const n = Number(m[4].replace(/,/g, ''));
      const sign = m[1] || m[2];
      const neg = sign === '-' || sign === '−' || sign === '(' || m[3] === '-';
      return round2(neg ? -n : n);
    }
    if (/^-?\d[\d,]*(\.\d+)?$/.test(s)) return round2(Number(s.replace(/,/g, '')));
    return null;
  }

  const first = (...vals) => {
    for (const v of vals) if (v !== null && v !== undefined && v !== '') return v;
    return null;
  };
  const firstMoney = (...vals) => {
    for (const v of vals) {
      const m = parseMoney(v);
      if (m !== null) return m;
    }
    return null;
  };

  // -> 'YYYY-MM-DD' or null. Dates are kept as written (no time-zone shifting of ISO strings).
  function parseDate(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    if (typeof v === 'number') return parseDate(new Date(v < 1e11 ? v * 1000 : v));
    const s = String(v).trim();
    const ok = (y, mo, d) => (Number(mo) >= 1 && Number(mo) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${y}-${pad(Number(mo))}-${pad(Number(d))}` : null);
    // A UTC timestamp is turned into the local calendar day; any other ISO date is kept as written.
    if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]00:?00)$/.test(s)) return parseDate(new Date(s));
    let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return ok(m[1], m[2], m[3]);
    m = s.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
    if (m && MONTHS[m[1].toLowerCase()]) return ok(m[3], MONTHS[m[1].toLowerCase()], m[2]);
    m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/);
    if (m && MONTHS[m[2].toLowerCase()]) return ok(m[3], MONTHS[m[2].toLowerCase()], m[1]);
    m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (m) return ok(m[3], m[1], m[2]);
    return null;
  }

  const inRange = (d, start, end) => !!d && d >= start && d <= end;

  function addDays(ymd, days) {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  // Card numbers: last four digits only, ever.
  function last4(s) {
    if (s === null || s === undefined) return null;
    const t = String(s);
    // the digits right after "ending in" or a run of * or bullets win over any later number (an expiry year, say)
    const m = t.match(/(?:ending in|[*•]+)\s*(\d{4})\b/i) || t.match(/(\d{4})(?!.*\d)/);
    return m ? m[1] : null;
  }

  const CARD_BRANDS = [
    [/american express|amex/i, 'American Express'],
    [/master\s*card/i, 'Mastercard'],
    [/SAMS_CONSUMER_CREDIT|sam'?s club (consumer )?credit/i, "Sam's Club Credit"],
    [/visa/i, 'Visa'],
    [/discover/i, 'Discover'],
    [/diners/i, 'Diners Club'],
    [/jcb/i, 'JCB'],
    [/debit/i, 'Debit'],
    [/ebt/i, 'EBT'],
  ];
  function cardType(s) {
    if (!s) return null;
    for (const [re, name] of CARD_BRANDS) if (re.test(String(s))) return name;
    return null;
  }

  const clean = (s) => (s === null || s === undefined ? '' : String(s).replace(/\s+/g, ' ').trim());
  const digits = (s) => (s === null || s === undefined ? '' : String(s).replace(/\D/g, ''));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Card-like digit runs never leave the extension, whatever field they turn up in.
  const scrubCard = (s) => (s === null || s === undefined ? s : String(s).replace(/\d(?:[ -]?\d){11,18}/g, (run) => `****${run.replace(/\D/g, '').slice(-4)}`));

  // Depth-first search through parsed JSON. Returns every object for which pred is true.
  function deepFind(root, pred, maxNodes = 300000) {
    const out = [];
    const stack = [root];
    let n = 0;
    while (stack.length && n < maxNodes) {
      const v = stack.pop();
      n++;
      if (Array.isArray(v)) {
        for (let i = v.length - 1; i >= 0; i--) if (v[i] && typeof v[i] === 'object') stack.push(v[i]);
      } else if (isObj(v)) {
        if (pred(v)) out.push(v);
        const keys = Object.keys(v);
        for (let i = keys.length - 1; i >= 0; i--) {
          const c = v[keys[i]];
          if (c && typeof c === 'object') stack.push(c);
        }
      }
    }
    return out;
  }

  const INLINE = new Set(['A', 'SPAN', 'B', 'I', 'EM', 'STRONG', 'SMALL', 'SUP', 'SUB', 'BDI', 'FONT', 'LABEL', 'ABBR', 'U', 'S', 'MARK', 'TIME', 'NOBR']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'HEAD', 'SELECT']);

  // Visible text of a DOM subtree as an ordered list of lines (one per block-level run of text).
  // Works on DOMParser documents, which have no layout and therefore no innerText.
  function docLines(root, opts = {}) {
    const lines = [];
    let cur = '';
    const flush = () => {
      const t = clean(cur);
      if (t) lines.push(t);
      cur = '';
    };
    (function walk(node) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) cur += c.nodeValue;
        else if (c.nodeType === 1) {
          const tag = c.tagName.toUpperCase();
          if (SKIP.has(tag)) continue;
          if (tag === 'BR') { flush(); continue; }
          if (tag === 'IMG') {
            if (opts.alts && c.getAttribute('alt')) { flush(); cur = c.getAttribute('alt'); flush(); }
            continue;
          }
          const inline = INLINE.has(tag);
          if (!inline) flush();
          walk(c);
          if (!inline) flush();
        }
      }
    })(root);
    flush();
    return lines;
  }

  // Finds "Label  $1.23" on one line, or a label line followed by an amount line.
  // Returns the amount for the first occurrence that really has one, else null.
  function labelAmount(lines, labelRe, from = 0, to = lines.length) {
    for (let i = from; i < to; i++) {
      const m = lines[i].match(labelRe);
      if (!m) continue;
      const rest = lines[i].slice(m.index + m[0].length).replace(/^[\s:]+/, '');
      if (rest) {
        const v = parseMoney(rest);
        if (v !== null) return v;
        continue;
      }
      if (i + 1 < to && /^(\(|-|−|\+)?\s*\$|^free$/i.test(lines[i + 1])) {
        const v = parseMoney(lines[i + 1]);
        if (v !== null) return v;
      }
    }
    return null;
  }

  function absUrl(href, base) {
    try { return new URL(href, base).href; } catch (_) { return null; }
  }

  // Structure-only sketch of a JSON value: keys and types, no values. Used by diagnostics.
  function sketch(v, depth = 0) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return v.length ? [sketch(v[0], depth + 1), `x${v.length}`] : [];
    if (typeof v === 'object') {
      if (depth > 9) return '{...}';
      const o = {};
      for (const k of Object.keys(v).slice(0, 80)) o[k] = sketch(v[k], depth + 1);
      return o;
    }
    return typeof v;
  }

  OE.util = { round2, parseMoney, first, firstMoney, parseDate, inRange, addDays, last4, cardType, scrubCard, clean, digits, sleep, deepFind, docLines, labelAmount, absUrl, sketch, isObj, MONEY_RE };
})((globalThis.OrderExport = globalThis.OrderExport || {}));
