---
name: ship-check
description: Final-pass review before declaring a tier-2 change done. Runs both test suites, has the code-reviewer agent audit the diff against the owner's hard rules, then the session model gives one deduped punch list.
when_to_use: After any change to core/, background.js, content/, manifest.json, the output format, or a new adapter; or by the user with /ship-check before commit. Optional diff range as the argument (e.g. /ship-check HEAD~2). Defaults to the uncommitted working tree.
argument-hint: "[diff-range]"
---

# Ship Check

1. **Scope.** Resolve the diff: the argument if given, else `git diff HEAD` plus untracked
   files. If only README or `.claude/` changed, say "tier 0, nothing to run" and stop.
2. **Tests.** Run `npm test`, then `npm run test:e2e`. Quote failures verbatim. If Playwright
   is not available, say the browser test did not run; do not call the change verified.
3. **Mechanical checks** (grep, no agent needed):
   - `manifest.json` `permissions` and `host_permissions` are unchanged, or the change is a
     new merchant host the owner asked for.
   - No new `fetch(`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `chrome.storage`,
     `localStorage`, `http://` or third-party `https://` outside `core/session.js` and the
     adapters' own merchant URLs.
   - No real-looking data in the diff: 16-digit numbers, street addresses, e-mail addresses.
4. **Review.** Spawn `code-reviewer` on the diff. It is read-only and reports at most 600 words.
5. **Verdict.** Synthesize yourself: one list, most severe first, each item with file and
   function, the failing case, and the fix. Fix Critical and High before saying done. State
   plainly what the tests ran against (the stand-in sites, not the live ones).
6. If the change touched a parser, confirm `README.md` "Status" still tells the truth.
