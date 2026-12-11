// One paced, cancellable session against a single merchant site.
// Every request goes to the merchant's own host, one at a time, with a pause in between.
(function (OE) {
  'use strict';
  // Looked up at call time: content/content.js swaps in a timer kept by the service worker,
  // because Chrome slows page timers to one a minute once a tab has been in the background a while.
  const sleep = (ms) => OE.util.sleep(ms);

  class ExportError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'ExportError';
      this.code = code; // login | blocked | http | network | cancelled | render | parse
    }
  }

  function createSession({ adapter, onProgress, isCancelled, pauseMs = 1200, fetchImpl, parseHtml }) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const toDoc = parseHtml || ((html) => new DOMParser().parseFromString(html, 'text/html'));
    const warnings = [];
    let last = 0;
    let requests = 0;

    function checkCancel() {
      if (isCancelled && isCancelled()) throw new ExportError('cancelled', 'Export cancelled.');
    }

    function assertAllowed(url) {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !adapter.hosts.includes(u.hostname)) {
        throw new ExportError('blocked', `Refusing to contact ${u.hostname}: only ${adapter.hosts.join(', ')} is allowed for ${adapter.label}.`);
      }
    }

    async function pace() {
      checkCancel();
      const wait = last + pauseMs + Math.floor(Math.random() * pauseMs * 0.4) - Date.now();
      if (last && wait > 0) await sleep(wait);
      checkCancel();
    }

    function guard(doc, url) {
      const block = adapter.detectBlock ? adapter.detectBlock(doc, url) : null;
      if (block === 'login') throw new ExportError('login', `You are signed out of ${adapter.label}. Sign in in that tab, then run the export again.`);
      if (block === 'captcha') throw new ExportError('blocked', `${adapter.label} is showing a robot check. Open the site, pass the check, then run the export again.`);
    }

    // GET/POST a page and parse it. opts.optional: return null on a non-2xx answer instead of stopping.
    async function fetchDoc(url, opts = {}) {
      assertAllowed(url);
      await pace();
      let res;
      try {
        res = await doFetch(url, {
          method: opts.method || 'GET',
          credentials: 'include',
          redirect: 'follow',
          headers: opts.headers || undefined,
          body: opts.body || undefined,
        });
      } catch (e) {
        throw new ExportError('network', `${adapter.label} did not answer (${e.message}). This usually means the site sent the request to its sign-in page, or the connection dropped.`);
      } finally {
        last = Date.now();
        requests++;
      }
      const text = await res.text();
      const finalUrl = res.url || url;
      const doc = toDoc(text);
      guard(doc, finalUrl);
      if (!res.ok) {
        if (opts.optional) return null;
        const why = res.status === 429 || res.status === 503 ? 'the site is throttling requests; wait a few minutes' : 'the site refused the request';
        throw new ExportError('http', `${adapter.label} answered HTTP ${res.status} for ${new URL(url).pathname} (${why}).`);
      }
      return { url: finalUrl, status: res.status, text, doc };
    }

    // Load a page in a hidden same-origin frame, let the site's own scripts run, and call
    // probe(doc, capturedJson, elapsedMs, ctx) until it returns something. Used only when the
    // HTML answer alone does not carry the data (client-rendered pages). The probe may be async.
    // Before it makes the page send another request (pressing the page's own next button),
    // it must await ctx.pause(): that is the same pause every other request gets.
    async function renderPage(url, probe, { timeoutMs = 25000 } = {}) {
      assertAllowed(url);
      await pace();
      const f = document.createElement('iframe');
      f.name = '__oe_frame';
      f.setAttribute('aria-hidden', 'true');
      f.setAttribute('tabindex', '-1');
      f.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:2000px;border:0;opacity:0;pointer-events:none;z-index:-1';
      f.src = url;
      const captured = [];
      const onMsg = (e) => {
        if (e.source !== f.contentWindow || e.origin !== location.origin || !e.data || e.data.__oe !== 'capture') return;
        try { captured.push({ url: e.data.url, json: JSON.parse(e.data.body) }); last = Date.now(); } catch (_) { /* not JSON */ }
      };
      window.addEventListener('message', onMsg);
      document.documentElement.appendChild(f);
      const t0 = Date.now();
      let result = null;
      const ctx = { pause: async () => { await pace(); last = Date.now(); requests++; } };
      try {
        while (Date.now() - t0 < timeoutMs) {
          await sleep(400);
          checkCancel();
          let doc = null;
          let href = '';
          try {
            doc = f.contentDocument;
            href = f.contentWindow.location.href;
          } catch (_) {
            throw new ExportError('login', `${adapter.label} moved the page to another site (usually its sign-in page). Sign in, then run the export again.`);
          }
          if (!doc || !doc.body || doc.readyState === 'loading' || href === 'about:blank') continue;
          guard(doc, href);
          result = await probe(doc, captured, Date.now() - t0, ctx);
          if (result) break;
        }
      } finally {
        window.removeEventListener('message', onMsg);
        f.remove();
        last = Date.now();
        requests++;
      }
      return result;
    }

    return {
      adapter,
      warnings,
      fetchDoc,
      renderPage,
      checkCancel,
      warn: (msg) => { if (!warnings.includes(msg)) warnings.push(msg); },
      progress: (message, extra) => onProgress && onProgress(Object.assign({ message }, extra || {})),
      get requests() { return requests; },
    };
  }

  OE.ExportError = ExportError;
  OE.createSession = createSession;
})((globalThis.OrderExport = globalThis.OrderExport || {}));
