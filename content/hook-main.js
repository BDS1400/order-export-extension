// Runs in the page's own JavaScript world on samsclub.com, and does nothing at all unless the
// page is (a) the hidden frame the export opened, or (b) a reload the user asked for with
// "Save page diagnostics". In those two cases it copies the JSON answers the page's own
// requests receive and hands them to the extension. It sends nothing anywhere else.
(function () {
  'use strict';
  let diag = false;
  try { diag = sessionStorage.getItem('__oe_diag') === '1'; } catch (_) { /* storage blocked */ }
  const framed = window !== window.top && window.name === '__oe_frame';
  if (!framed && !diag) return;
  const target = framed ? window.top : window;
  const nativeFetch = window.fetch;
  let sent = 0;
  window.fetch = function () {
    const p = nativeFetch.apply(this, arguments);
    p.then((res) => {
      try {
        const url = new URL(res.url, location.href);
        if (url.origin !== location.origin || sent >= 400) return;
        if (!/json/i.test(res.headers.get('content-type') || '')) return;
        res.clone().text().then((body) => {
          if (body.length > 4000000) return;
          sent++;
          target.postMessage({ __oe: 'capture', url: url.pathname, body }, location.origin);
        }).catch(() => {});
      } catch (_) { /* never disturb the page */ }
    }).catch(() => {});
    return p;
  };
})();
