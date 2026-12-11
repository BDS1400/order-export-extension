---
paths:
  - "manifest.json"
  - "background.js"
  - "content/**"
  - "core/session.js"
  - "popup/**"
---

# Privacy and Permissions

These files are where an owner requirement can be broken by one line. Before editing:

- `manifest.json`: `permissions` is exactly `["downloads"]`; `host_permissions` is exactly the
  merchant hosts. No `web_accessible_resources`, no `externally_connectable`, no remote
  `content_security_policy` relaxations, no `optional_*`.
- No `fetch`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `<img>`, `<script src>` or `<link>`
  to anything but the extension's own files, except through `core/session.js`, which checks
  the host in `assertAllowed()`.
- `background.js` makes no network request. It only talks to tabs and calls `chrome.downloads`.
- `content/hook-main.js` runs in the page's world: keep it inert unless `window.name` is the
  export frame or the diagnostics flag is set, never let it throw into the page, and never
  have it read cookies, storage (beyond its own flag) or form fields.
- Messages from the page (`window.postMessage`) are untrusted input: parse as data only.
  Messages from tabs are accepted by the service worker only from the tab running the export.
- Nothing is persisted between runs. No `chrome.storage`, `localStorage`, `IndexedDB`.
- Diagnostics (`content/content.js` -> `diagnose()`) is structure only. Never widen it to
  include values; a new field must be masked the way `mask()` does.

`test/e2e.js` fails if a request other than a page's own images leaves the two merchant hosts.
Keep that assertion.
