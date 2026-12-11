---
paths:
  - "adapters/**"
  - "core/runner.js"
  - "core/session.js"
---

# Adapter Contract

One file per merchant in `adapters/`. The core never names a merchant and an adapter never
touches `chrome.*`, the popup, pacing, the checks or the file.

## The invariant

**An adapter reads pages and returns plain order objects. Everything else is the core's.**
If an adapter needs something the session does not offer, add it to `core/session.js` for
every adapter; do not work around it inside one.

## Shape

```js
OrderExport.registerAdapter({
  id,              // 'sams_club' - also the "merchant" value and the file-name prefix
  label,           // shown in the popup and in error messages
  hosts,           // exact hostnames the session may contact; nothing else is reachable
  loginHosts,      // optional: hosts the site sends a signed-out user to
  startUrl, matchPatterns, approach,
  detectBlock(doc, url),            // -> 'login' | 'captcha' | null
  async run(session, { start, end }) // -> { orders, counts, method }
});
```

`session` gives: `fetchDoc(url, opts)`, `renderPage(url, probe)`, `progress(text, {current,total})`,
`warn(text)`, `checkCancel()`. Adapters make no request any other way.

## Rules

1. **Prefer the JSON the page itself receives over HTML; read HTML only where there is none.**
   Record which was used: `method` on the result, `data_source` on each order.
2. **Read by visible label before CSS class** ("Grand Total:", "Qty 1"). Class names change
   more often than wording.
3. **Null, never a guess.** If a value is not on the page, return `null` and let
   `core/checks.js` say so. The one stated exception is Amazon's quantity (printed only when
   above 1), documented in `README.md`.
4. **Card data:** pass the brand through `OrderExport.util.cardType()` and the number through
   `last4()`. Never return a string that could carry more than four card digits.
5. **Stop, do not skip.** A page that cannot be read at all throws `OrderExport.ExportError`.
   A single order with a missing field is returned with `null` and a warning.
6. **Every loop over pages has a hard cap and a "nothing new on this page" exit.**
7. **`counts`** carries what the site itself reports (`site_reported`) so `checkCounts()` can
   compare. If the site prints no count, say so in `counts.basis`.
8. Parsers are pure functions exposed on `_test` and covered in `test/unit.test.js` against
   `test/fixtures/site.js`.

## Adding a merchant

Adapter file, then list it in `manifest.json` (content-script `js`, `matches`,
`host_permissions`), `background.js` (`importScripts`) and `popup/popup.html`. No change in
`core/`. Add its stand-in to `test/fixtures/site.js` and a one-month run to both test files.
