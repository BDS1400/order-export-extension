---
name: fix-adapter
description: Correct a merchant adapter from a "Save page diagnostics" file or from the warnings in a real export, without ever putting real order data in the repository.
when_to_use: When the owner reports that an export stopped with "could not read", came back with many warnings or nulls, or hands over an order-export-diagnostics_*.json file. Invoke with /fix-adapter <path-to-file>.
argument-hint: "<diagnostics-or-export-file>"
---

# Fix an Adapter From Real Evidence

The adapters were written without a signed-in session. This is the loop that closes that gap.

1. **Read the evidence, keep it out of git.** Work on the file where the owner put it (or the
   session scratch folder). Never copy it into the repository. A diagnostics file is structure
   only by design; an export file holds real purchases, so quote from it only what the fix
   needs, and never a full order.
2. **Name what was wrong.** From a diagnostics file: compare `next_data.pageProps` and
   `page_requests[].shape` with what `adapters/sams_club.js` -> `orderFromJson()` and
   `extractListEntries()` look for; compare `markers` and the masked `text` with the label
   patterns in `orderFromDom()` or, for Amazon, `parseSummary()`, `parseItems()`,
   `parseTransactions()`. From an export: group the warnings by kind first.
3. **Reproduce in the fixture.** Add the real *shape* with invented values to
   `test/fixtures/site.js`. Write the failing assertion in `test/unit.test.js` first.
4. **Fix the parser**, following `.claude/rules/adapter-contract.md`: page JSON before HTML,
   visible label before CSS class, null rather than a guess.
5. **Run** `npm test` and `npm run test:e2e`.
6. **Update `README.md` "Status"**: move what this evidence confirmed into the Confirmed
   column, with the date.
7. **Tell the owner** what the page actually does, what changed, and that it now needs one
   more real run to confirm.
