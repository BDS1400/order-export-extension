# Order Export - Project Guide

## Project Overview

A Chrome extension (Manifest V3) for the owner's personal use. It exports his own purchase
history from samsclub.com and amazon.com as JSON, using the session already signed in to in
Chrome. The JSON feeds bookkeeping in a separate, private finance repository; that repository
is the consumer of the file format. `README.md` is the user-facing description: how to load it,
how each site is read and why, the output format, and what is still unconfirmed.

Layout follows the CADS Hub repository's `.claude/` conventions, cut down to what a
1,500-line extension needs: this guide, `.claude/settings.json`, path-scoped rules in
`.claude/rules/`, two skills, one review agent.

## Hard Rules (owner requirements - no exceptions)

1. **Permissions stay as they are:** `downloads`, plus host access to `*.samsclub.com` and
   `www.amazon.com`. Never add `tabs`, `storage`, `cookies`, `scripting`, `webRequest`,
   `debugger`, another host, or an optional permission. A new merchant adds its own host and
   nothing else.
2. **Never ask for, read or store a password.** A sign-in page stops the run; the owner signs
   in himself.
3. **The extension's requests go only to the merchant's own site.** No analytics, no remote
   code, no CDN script, no image downloads. `core/session.js` -> `assertAllowed()` enforces the
   host list; nothing may fetch around it.
4. **One request at a time with a pause** (`core/session.js` -> `pace()`). No parallel fetches,
   no retry loops. Any error, robot check or sign-in page stops the run and writes no file.
5. **Money is a number with two decimals. Card numbers are last four only. A value the site
   does not show is `null`, never estimated** (owner requirement; matches the finance
   repository's "never invent a number").
6. **No real data in this repository.** Never commit an export, a diagnostics file, a real
   order number, name, address or card digit. Fixtures use invented data. `.gitignore` blocks
   `*-orders_*.json` and `order-export-diagnostics_*.json`.
7. **Never push to the default branch or open a pull request unless the owner asks.**

## Explaining Work to the Owner

The owner is a developer whose day job is running the business. Same standard as CADS Hub:

1. Lead with the outcome, then the mechanism.
2. Plain English. Use real file and function names freely; no tooling shorthand, no
   abbreviations he did not introduce.
3. One idea per sentence. Name the members instead of giving a bare count.
4. Say what was tested and against what. A pass against `test/fixtures/site.js` is not a pass
   against the live site; always say which one it was.
5. Open decisions are asked with `AskUserQuestion`, not listed.

Scope: owner-facing prose only. Code, comments, commit messages and `.claude/` files stay technical.

## Tech Stack

Plain JavaScript, no build step, no bundler, no runtime dependencies. Every file is a classic
script that adds to one namespace, `globalThis.OrderExport`, so the same file loads in a
content script, the service worker (`importScripts`), the popup (`<script>`) and Node
(`require`). Dev-only: `jsdom` for unit tests, Playwright (preinstalled Chromium) for the
browser test.

## Directory Structure

- `manifest.json` - permissions, content scripts and their load order.
- `core/` - merchant-agnostic: `util.js` (money, dates, text lines), `session.js` (paced
  fetch, hidden frame, stop conditions), `checks.js`, `output.js` (schema, JSON writer),
  `runner.js` (adapter registry, `runExport()`).
- `adapters/` - one file per merchant. Rules: `.claude/rules/adapter-contract.md`.
- `content/content.js` - runs in the merchant tab and drives the export there.
  `content/hook-main.js` - runs in the page's own world on samsclub.com; inert except inside
  the export's hidden frame and during diagnostics.
- `background.js` - service worker: finds or opens the merchant tab, relays progress, saves
  the file. `popup/` - the one popup.
- `test/fixtures/site.js` - invented stand-ins for both sites, used by both test files.

## What Is Confirmed and What Is Not

No session that wrote this code could reach the owner's signed-in accounts. The adapters are
written from two screenshots, the public Sam's Club scripts (field names checked 2026-12-11)
and general knowledge of both sites. `README.md` "Status" is the record of what is confirmed.
**Keep that table true:** when a real export or a diagnostics file confirms or corrects
something, update the table in the same commit as the code.

Never describe an adapter as working against the live site unless the owner ran it there and
said so.

## Development Workflow

Pick the tier at the start of a task. Blast radius sets it.

| Tier | Covers | Runs |
|---|---|---|
| **0 - Trivial** | copy, CSS, README, anything under `.claude/` | nothing beyond the automatic `node --check` |
| **1 - Small** | one parser or one helper | `npm test` |
| **2 - Standard** | anything in `core/`, `background.js`, `content/`, `manifest.json`, a new adapter, a change to the output format | `npm test`, `npm run test:e2e`, then `/ship-check` |

Up one tier regardless of size: the checks, the JSON writer, the host list, the manifest.

- A parser change ships with a fixture that shows the markup or JSON it now reads, and an
  assertion on the values.
- A change to the output format is a change for the finance repository too. Add keys; do not
  rename or remove the keys listed in `README.md` "Output" without the owner's yes.
- Fixing an adapter from a diagnostics file: `/fix-adapter`.

## Citing Code - Anchors, Not Line Numbers

In anything that outlives the commit, cite code as path plus a grep-able anchor:
`adapters/amazon.js` -> `parseTransactions()`. Never a bare line number.

## Sub-Agent Model Policy

Same as CADS Hub: search on Sonnet or better; coding on Opus or better; review findings from
`code-reviewer` on Fable; the session model gives the final verdict. Every custom agent sets
`effort:` and caps its final report at 600 words, findings first.
