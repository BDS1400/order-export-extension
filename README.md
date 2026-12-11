# Order Export

A Chrome extension (Manifest V3) for personal use. It exports your own purchase history from
samsclub.com and amazon.com as one JSON file per run, using the session you are already signed
in to in Chrome. The file is meant to feed bookkeeping: every order carries its items, tax,
fees, card charges, refunds, a link back to the order, and item image links.

## Status: read this first

**Each merchant has had one real run (owner, 2026-12-11) and neither file is reliable yet.**
Everything else is tested only against stand-in copies of the two sites (`test/fixtures/site.js`).

Sam's Club, from that real run:

| Confirmed | Still wrong or unknown |
|---|---|
| The order data is page JSON fetched after load, so pages are read through the hidden frame (`method: rendered_page+page_json`); every order came from JSON. | **Paging: fixed in code, not yet run on the live site.** Two real runs read only the newest 10 purchases, because `?page=2` returns page 1 again. A diagnostics file showed why: the list is one address, the page fetches `PurchaseHistoryV3` and gets a `pageInfo.nextPageCursor`, and its own next button (`data-automation-id="next-pages-button"`) fetches the following page. The adapter now presses that button in the hidden frame, one paced press at a time (`adapters/sams_club.js` -> `renderedHistory()`). Passes against the stand-in site only. |
| Order date, subtotal, tax, total, card brand, last four and charge amount were read on every order. | **Some club receipts list every item twice** (once by product name, once by receipt code), which doubles the item sum. |
| A Scan & Go receipt has type `IN_STORE` and its item group is labelled "Scan & Go". Fixed after the run. | **Savings.** Item prices are after savings, but on some orders the savings amount is in a field the adapter does not read, so the totals check fails. |
| `grandTotal` leaves out the driver tip while the card is charged for it. Fixed after the run: `total` now includes the tip. | Item numbers are missing on club receipts. Category and taxable were not found on any item. |
| The store credit card comes through as `SAMS_CONSUMER_CREDIT`. Fixed after the run: written as "Sam's Club Credit". | Charge date and descriptor (the "Charge history" view is not read yet). |

The public order-page scripts (checked 2026-12-11) confirmed the field names `groups_2101`,
`priceDetails.subTotal` / `taxTotal` / `grandTotal`, `productInfo`, `priceInfo.linePrice`,
`paymentMethods`, `storeId` and type `IN_STORE`.

Amazon has had one real run (owner, 2026-12-11, a Business account) and it failed: the order
list page gave its "N orders" count but none of the order rows were recognised, and the one
order exported was an id from an advertisement. After that run the adapter was changed to
recognise an order only by its own link or card, to read the list in a hidden frame when the
HTML holds no rows, and to stop with an error instead of writing a file when the list cannot
be read. None of that has been confirmed on the live site yet. The order details, Your
Transactions and invoice pages are still unverified.

The three open Sam's Club problems need the page structure to fix. Use **Save page
diagnostics** (below) on the Purchase history page and on one order of each failing kind.

## Install (load unpacked)

1. Get the folder onto your computer (clone or download this repository).
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the repository folder (the one that holds `manifest.json`).
5. Pin "Order Export" from the puzzle-piece menu so its button stays visible.

After pulling a newer version, click the reload arrow on the extension's card, then reload any
Sam's Club or Amazon tab that was already open.

## Run each merchant once on a one-month range

Sam's Club:

1. Sign in at samsclub.com and open **Purchase history** (`https://www.samsclub.com/en/orders`).
2. Click the Order Export button, choose **Sam's Club**, set the start and end date to one
   month (for example 2026-07-01 to 2026-07-31), and click **Export**.
3. The popup shows "Reading purchase history, page 1…", then "order 7 of 19", then
   "Saved sams-club-orders_2026-07-01_2026-07-31.json to your Downloads folder".

Amazon:

1. Sign in at amazon.com and open **Your Orders** (`https://www.amazon.com/your-orders/orders`).
2. Choose **Amazon**, the same kind of one-month range, **Export**.
3. Progress goes through the year's order list, each order, then "Reading Your Transactions".
   The file is `amazon-orders_<start>_<end>.json`.

You can close the popup while it runs and reopen it to see progress. Keep the merchant tab
open and on the same page: closing, reloading or navigating it stops the export with a message
and no file. It can sit in the background. **Cancel** stops before the next request and writes no file. If no merchant tab is
open, the extension opens one in the background.

Then open the file and read `warnings` first. An empty list means every check passed.

## How each site is read, and why

**Sam's Club: the page's own JSON, with the page text as a fill-in.** The order pages are a
Next.js app, so the order data exists as JSON. The adapter (`adapters/sams_club.js`) tries, in
order:

1. Fetch the page HTML with the page's cookies and read the JSON embedded in it
   (`<script id="__NEXT_DATA__">`). One plain same-site request, no scripts run.
2. If the HTML carries no order data (the page fetches it after load), load the same page in
   a hidden same-site frame and copy the JSON answers the page's own requests receive. This is
   why the manifest has a small script that runs in the page's world (`content/hook-main.js`);
   it is inert except inside that frame and during diagnostics.
   The purchase history is one address with ten purchases per page; the following pages are
   reached by pressing the page's own next button in that frame, with the usual pause before
   each press, until the site says there is no further page or the purchases are clearly
   older than the range.
3. Whatever the JSON does not give is read from the rendered text (the "Subtotal", "Sales
   tax", "Qty 1", "*9479" you see on screen).

The site's GraphQL endpoint is not called directly. Its request IDs change with every site
release, and replaying them from an extension is the kind of traffic the site's bot protection
looks for. Letting the page make its own request avoids both. Each order's `data_source` says
which of the three it came from (`json`, `json+page_text`, `page_text`), and the file's
`method` says how pages were loaded.

**Amazon: HTML.** Amazon renders the order list, order details, Your Transactions and the
invoice on the server and the pages call no JSON endpoint for this data, so there is nothing
better to read. The adapter (`adapters/amazon.js`) fetches those same pages with the page's
cookies and reads them by visible label ("Grand Total:", "Order #", "Visa ****1234") rather
than by CSS class where it can, because Amazon renames classes often.

- Order list: `/your-orders/orders?timeFilter=year-YYYY&startIndex=N`, ten per page. The whole
  year is paged so the total can be compared with the "N orders" figure Amazon prints.
- Order details: `/gp/your-account/order-details?orderID=…`; digital orders (IDs starting
  `D01`) use `/gp/digital/your-account/order-summary.html`.
- Charges: `/cpe/yourpayments/transactions`, newest first, following "Next Page" until the
  transactions are older than the start date. Each charge or refund is matched to its order by
  the order number printed on it. This is what gives one charge per shipment.
- If an order that should have a card charge has none there, its invoice page
  (`/gp/css/summary/print.html`) is read for the "Credit Card transactions" lines instead.

## Output

One file, `<merchant>-orders_<start>_<end>.json` (`sams-club-…` or `amazon-…`), in the schema
asked for, plus a few extra keys:

- Top level: `counts` (what was listed and exported, and the site's own figure where it prints
  one), `method`, `extension_version`.
- Per order: `card_total` (what the order says went to a card), `refund_total`, `status`,
  `invoice_url` (Amazon), `ship_to`, `fee_lines` (each fee, discount or gift-card row with its
  label), `data_source`.
- Per item: `image_url` and `item_url`. Amazon items also carry `seller`.

Rules the writer follows:

- Money is a number written with two decimals (`18.50`). Discounts, gift cards and refunds are
  positive amounts.
- Card numbers are cut to the last four digits before anything is stored. `card_type` is a known brand name or the site's wording with all digits removed, and any card-length run of digits in a `descriptor` is masked.
- A value the site does not show is `null`. Nothing is estimated. An order summary with no shipping, discount or gift-card row gives `null` for that field, and the checks count it as zero. More examples: Sam's Club shows no
  charge date or statement descriptor, so `charges[].date` and `descriptor` are `null` there;
  Amazon does not say which items are taxable or what category they are in.
- Amazon prints a quantity only when it is more than 1, so a missing quantity is read as 1.
- Amazon's "Grand Total" is after gift cards and points. `total` is before them
  (`card_total` + `gift_card_or_points_applied`), so the arithmetic check below works the same
  for both merchants.
- `channel`: Sam's Club `online`, `club`, `scan_and_go`; Amazon `online`, `digital`,
  `subscribe_and_save`.
- **Images** are passed as links (`image_url`), not as image files. Downloading the pictures
  would mean contacting the image servers (`i5.samsclubimages.com`, `m.media-amazon.com`),
  which the "samsclub.com and amazon.com only" rule excludes. Whatever reads the JSON can fetch
  them from the links.

### Checks (failures go in `warnings`)

1. Items add up to the subtotal, and subtotal + tax + shipping and fees − discounts = total.
2. Charges less refunds = what the order says hit the card.
3. Orders exported = orders the site lists for the range.
   - Amazon prints a count per year, not per range. Each year in the range is paged in full
     and compared with that figure, and the rows dated inside the range are counted from the
     list before any order page is read, then compared with what was exported.
   - Sam's Club prints no count at all, so there is no site figure to compare with.
     `counts.basis` says so. What is checked instead is that paging ended for a sound reason
     (an empty page, or a page clearly older than the range); any other stop is a warning.

Warnings also say when a value was not on the site, when no card charge was found for an order
(usually not shipped yet), and when Your Transactions could not be read.

## What it does and does not touch

- Permissions: `downloads`, and host access to `*.samsclub.com` and `www.amazon.com`. Nothing
  else: no `tabs`, `storage`, `cookies`, `scripting` or `webRequest`.
- It never asks for, reads or stores a password. If you are signed out it stops and tells you
  to sign in yourself.
- The extension's own requests go only to `www.samsclub.com` or `www.amazon.com`; the core
  refuses any other host (`core/session.js`). No analytics, no remote code, nothing stored
  between runs. One caveat: when a Sam's Club page has to be loaded in the hidden frame, that
  page loads whatever it normally loads (its images, its own scripts), exactly as if you had
  opened it in a tab.
- One request at a time, 1.2 to 1.7 seconds apart. Any error, robot check or sign-in page
  stops the run with a message and writes no file.

## Save page diagnostics

A link at the bottom of the popup. Open the page that would not read (Purchase history, or one
order), click it, and the page reloads once and a file
`order-export-diagnostics_<site>_<time>.json` is saved. It holds structure only: the keys and
types of the page's JSON, element markers, order-link shapes, and the page text with letters
turned into `x` and digits into `9` (label words such as "Subtotal" are kept). No names,
amounts, order numbers or card digits. (Diagnostics files saved before the
2026-12-11 fix could carry order numbers inside element markers; runs of four or more digits
in markers are now turned into `9` as well.) That file is enough to correct an adapter.

## Adding a third merchant

The core (`core/`, `popup/`, `background.js`, `content/content.js`) does not change.

1. Write `adapters/<name>.js` that calls `OrderExport.registerAdapter({ id, label, hosts,
   startUrl, matchPatterns, approach, detectBlock(doc, url), run(session, {start, end}) })`.
   `run` returns `{ orders, counts, method }`. It gets a `session` with `fetchDoc(url)`,
   `renderPage(url, probe)`, `progress(text)` and `warn(text)`; pacing, cancel, sign-in
   detection, the checks and the file are handled for it.
2. List the file in three places: `manifest.json` (content script `js` and `matches`, and the
   site in `host_permissions`), `background.js` (`importScripts`), `popup/popup.html`.

## Tests

```bash
npm install
```

```bash
npm test
```

Unit tests: money, dates, the JSON writer, the checks, and a full one-month run of each
adapter against the stand-in sites.

```bash
npm run test:e2e
```

Browser test (needs Playwright with Chromium): loads the unpacked extension, serves the
stand-in sites in place of the real ones, and runs one export per merchant through the real
popup, service worker, content scripts, hidden frame and `chrome.downloads`. It fails if any
request other than a page's own images goes to another host.

## Known limits

- Sam's Club lists purchases newest first with no usable date filter, so an old range means
  paging from today back to it.
- Sam's Club: an order that ships in several groups is one order; the other groups' pages are
  read only when the items found do not add up to the subtotal.
- Sam's Club has a "Charge history" view per order (the site's scripts call it `getOrderLedger`) that lists each card transaction with its date. The extension does not read it yet, which is why Sam's Club `charges[].date` is `null`. It is the first thing to add once a real run shows how the page loads it.
- Amazon: with more than one charge on an order, `charges[].items` is left empty rather than
  guessed. Orders hidden in "Archived orders" are not exported.
- Amazon `placed_by` is filled only if the order page prints a "Placed by" or "Ordered by"
  line; otherwise `null`.
