# promo-radar

[![CI](https://github.com/ricotriwahyu/promo-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/ricotriwahyu/promo-radar/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-22%20%7C%2024-339933?logo=node.js&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

**An all-in-one panel for Indonesian travel deals.** It collects promos and vouchers from airline, rail, bank and hotel pages. It logs flight prices from pages you open yourself. It opens one search on every booking site at once, and it alerts you when a promo or price matches your own rules.

It does all of this **without scraping sites that say no**. Every request checks robots.txt first, uses an honest User-Agent, and stops when a site refuses. The [Why no scraping](#why-no-scraping) section explains each source decision. There is no made-up data: every promo comes from a real page, and every price comes from a page you opened or from an official API.

![Overview](docs/screenshots/overview.png)

## Features

**Promos & vouchers**
- Real promos from **KAI**, **AirAsia**, **BCA**, **Danamon** and **Swiss-Belhotel**. Each card shows the voucher code, the discount (% or Rp), minimum spend, validity, terms, payment methods and a link.
- Filter by type (train, flight, bank, hotel), source, bank or payment method, "I'm spending Rp X" (hides promos whose minimum spend is higher), expiring within 3/7/14/30 days, has a code, and saved. Sort by newest, biggest discount or ending soonest.
- **Save** a promo to get an **expiry reminder** N days before it ends (default 3).

**Prices**
- A **Chrome/Edge extension (MV3)** reads the prices you see on Google Flights, Skyscanner and airline sites and sends them to the panel.
- **Watchlist** per route with a **target price** and an optional travel window.
- Per route: price history with the 30-day median, a **price calendar heatmap** by departure date, and a **fare comparison across sites** for a date.
- Alerts when a price is ≤ X% of the 30-day median, is a new low, or reaches your target.
- Optional **Travelpayouts** provider: set a token and watched routes are polled through the official Data API.

**Alerts & rules**
- An **inbox** with filters by alert type.
- A **rule builder**:
  - Promo rules: keywords, sources, types, payment methods, minimum discount, maximum minimum spend.
  - Price rules: route, sites, maximum price or ≤ X% of the median.
  - New rules are checked against what is already stored.
- **Quiet hours** and **digest mode** (hourly or daily) for Telegram, email and desktop notifications, in your time zone. The panel always shows alerts right away.
- Channels: the panel, **RSS**, **Web Notifications**, and **Telegram** or **email** if configured.

**Everything else**
- **Search everywhere**: one form builds search links for Google Flights, Skyscanner, tiket.com, Traveloka, AirAsia and KAYAK.
- **CSV/JSON export** of promos, price history, alerts and the watchlist. CSV cells are protected against formula injection.
- **PWA**: install the panel as an app. The app shell works offline.
- **Extension popup** with the latest alerts and "mark all read". An **options page** sets the panel URL, the sites to log and an unread-alert badge.
- Indonesian/English, light/dark, IDR formatting.
- **Docker** and **Render** deploy files, password-protected when reachable from other machines.
- A **GitHub Actions → Pages** workflow that publishes the promos as JSON, CSV and RSS without a server.

## Screenshots

| Promos with filters (light) | Price calendar (dark) |
|---|---|
| ![Promos](docs/screenshots/promos.png) | ![Prices](docs/screenshots/prices-dark.png) |

| Alerts and rule builder | Extension popup |
|---|---|
| ![Alerts](docs/screenshots/alerts.png) | ![Popup](docs/screenshots/extension-popup.png) |

All screenshots were taken with headless Microsoft Edge against a local run on 17 Dec 2026. The promos and alerts are real data from the five sources. The prices in the price screenshot are **sample values** that were sent through `POST /api/prices` in the extension's message format to fill the chart. They are not fares.

## Quick start

```bash
git clone https://github.com/ricotriwahyu/promo-radar.git
cd promo-radar
npm install
npm start            # http://127.0.0.1:3999
```

- On start, the watcher checks every source once. After that it checks every 30 minutes, but each source runs **at most once every 3 hours**. A source's first run raises one summary alert instead of one per promo.
- Price data only comes from the extension, or from Travelpayouts if you set a token. A new install has promos but no prices until you browse a fare site with the extension loaded.
- `npm run watch:once` runs the watcher from the terminal and prints what it found.
- Copy `.env.example` to `.env` to change ports, thresholds or notifications. The app runs without a `.env` file.

### Load the extension (Chrome or Edge)

1. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the [`extension/`](extension) folder.
3. Keep `npm start` running and use Google Flights, Skyscanner or an airline site as usual. The extension reads the route from the URL, for example `skyscanner.co.id/transport/flights/cgk/dps/270110/`. If it can't, enter the route in the popup.

The popup shows the panel's latest alerts. **Options** (the gear icon) sets the panel URL, turns logging off for single sites, and controls the unread count on the toolbar icon. The panel URL must be `http://127.0.0.1` or `http://localhost` (any port). The extension has no permission to send data anywhere else.

Selectors live in one file, [`extension/selectors.js`](extension/selectors.js). If a site changes its layout, the extension falls back to scanning the visible text for rupiah prices and skips struck-out ones.

### Settings

| Variable | Effect |
|---|---|
| `PANEL_PASSWORD` | HTTP Basic password for the panel (any user name). **Required** when `HOST` is not `127.0.0.1`/`localhost`: the server refuses to start without it. `/api/health` stays open for health checks. |
| `TRAVELPAYOUTS_TOKEN` | Polls watched routes through the official Travelpayouts Data API. The token is sent in a header, never in the URL. |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | Sends alerts to Telegram. |
| `SMTP_URL` + `ALERT_EMAIL_TO` | Sends alerts by email (nodemailer). |
| `SOURCES` | Comma-separated source ids (default `kai,airasia,bca,danamon,swissbelhotel`). |
| `BIG_DISCOUNT_PCT`, `BIG_DISCOUNT_IDR`, `PRICE_DROP_PCT`, `EXPIRY_REMINDER_DAYS` | Default alert thresholds. You can also change them in **Pengaturan / Settings**, along with quiet hours and digest mode. |
| `HOST_DELAY_MS`, `SOURCE_INTERVAL_HOURS` | Politeness limits (defaults: 5 s between requests to a host, 3 h between runs of a source). |

## Deploy

**Docker**

```bash
docker build -t promo-radar .
docker run -d -p 3999:3999 -v promo-radar-data:/data -e PANEL_PASSWORD=change-me promo-radar
```

The image runs as the `node` user and keeps the SQLite database in the `/data` volume. Its health check calls `/api/health`. CI builds the image on every push and checks that it refuses to start without a password.

**Render**

[`render.yaml`](render.yaml) is a Blueprint for one Docker web service with a 1 GB disk mounted at `/data`. Set `PANEL_PASSWORD` (and optionally the Telegram or Travelpayouts values) in the dashboard. A persistent disk needs a paid instance.

The browser extension only sends prices to a panel on your own machine. A deployed panel still collects promos and runs your alert rules, and you can view it from your phone as a PWA.

**GitHub Pages feed**

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs the watcher every 6 hours and publishes `index.html`, `promos.json`, `promos.csv`, `promos.xml` and `alerts.xml`. To turn it on, set **Settings → Pages → Source** to **GitHub Actions** and run the workflow once. The SQLite file is kept in the Actions cache, so "first seen" dates and new-promo alerts carry over between runs.

## Architecture

```mermaid
flowchart LR
  subgraph Web["Public pages allowed by robots.txt"]
    S1["kai.id · airasia.com<br/>promo.bca.co.id · danamon.co.id<br/>swiss-belhotel.com"]
  end
  subgraph Server["Node.js · Express 5 · node:sqlite"]
    PF["polite-fetch<br/>robots.txt per hop · honest UA<br/>5 s/host · stop on refusal"]
    SRC["sources/*.js<br/>(cheerio parsers)"]
    W["watcher<br/>≤ 1 run / 3 h / source"]
    EN["engine<br/>built-in alerts · your rules<br/>targets · expiry reminders"]
    DB[("SQLite<br/>promos · prices · alerts<br/>rules · watchlist")]
    DSP["dispatcher<br/>quiet hours · digest"]
    API["REST API · RSS · CSV/JSON"]
    PR["Travelpayouts<br/>(only with a token)"]
  end
  EXT["Extension (MV3)<br/>prices from pages you open<br/>popup · options"]
  UI["Panel / PWA<br/>ID/EN · light/dark"]
  N["Telegram · email · desktop"]

  S1 --> PF --> SRC --> W --> EN --> DB
  PR --> EN
  EXT -- "POST /api/prices (validated)" --> API --> EN
  EN --> DSP --> N
  DB --> API --> UI
  API -- "GET /api/alerts" --> EXT
```

```
src/
  robots.js, polite-fetch.js   RFC 9309 parser; robots check on every hop, UA, per-host delay
  sources/                     kai, airasia, bca, danamon, swissbelhotel, parse-utils, index (kept + dropped)
  watcher.js                   runs sources, fetches detail pages for new promos, dedupes
  engine.js, alerts.js         one path for storing data and raising alerts (built-in rules + yours)
  dispatch.js, notify.js       quiet hours, digests, Telegram/email
  store.js, db.js              SQLite queries and schema migrations
  validate-input.js, export.js input validation for rules/watchlist/settings; CSV/JSON export
  auth.js                      optional Basic auth (required off localhost)
  providers/                   interface, travelpayouts.js, none.js (extension only)
  app.js, server.js            REST API, RSS, CSP headers, scheduler
public/                        panel, service worker, manifest, icons
extension/                     manifest, content/background scripts, popup, options, lib/ (shared with the API)
scripts/                       watch-once.js, build-pages.js
test/                          node:test suites + synthetic HTML fixtures
```

### REST API

| Method | Path | |
|---|---|---|
| GET | `/api/overview` | Counts, provider, sources, dropped sources, settings |
| GET | `/api/promos?q=&kind=&source=&payment=&maxMinSpend=&expiringDays=&hasCode=1&saved=1&sort=` | Promos with filters · `/api/promos/facets` for filter counts |
| POST/DELETE | `/api/promos/:id/save` | Save a promo (expiry reminder) |
| GET | `/api/alerts?type=&unread=1` · POST `/api/alerts/read` | Alert inbox |
| GET/POST/PUT/DELETE | `/api/rules` · `/api/rules/:id` | Alert rules |
| POST | `/api/prices` | Price message from the extension (validated by `extension/lib/validate.js`) |
| GET | `/api/routes` · `/api/routes/:o/:d/history` · `/calendar` · `/compare?departDate=` | Routes, history, calendar heatmap, site comparison |
| GET · POST/DELETE | `/api/watchlist` · `/api/routes/watch` | Watched routes with target price and travel window |
| GET/PUT | `/api/settings` | Thresholds, expiry reminder, quiet hours, digest |
| POST | `/api/notify/flush` | Send the queued digest now |
| GET | `/api/export/{promos,prices,alerts,watchlist}.{csv,json}` | Export |
| GET | `/api/deeplinks?origin=&destination=&departDate=` | Search-everywhere links |
| POST | `/api/watcher/run` | Run the watcher now (the per-source interval still applies) |
| GET | `/feed/promos.xml` · `/feed/alerts.xml` | RSS 2.0 |

## Why no scraping

The first idea was a panel that scrapes every OTA (Traveloka, tiket.com, Google Flights, Skyscanner). I checked each site's robots.txt and how it answers a plain, honestly identified client. Where a site says no or puts up bot protection, this project does not work around it. That rules out stealth browsers, CAPTCHA solving, proxy rotation and reverse-engineered private APIs. It also skips pages that only render with JavaScript, because reading them would take a headless browser pretending to be a person.

**What the watcher does on every run**

- Fetches `/robots.txt` for each origin (cached 6 h) and applies RFC 9309 rules: the most specific user-agent group, the longest match, Allow wins a tie, and `*`/`$` wildcards. A robots.txt that answers 4xx means no restrictions. A 5xx or network error means **disallow everything**.
- Checks robots.txt again on **every redirect hop**. AirAsia's ID page redirects to `static.airasia.com`, which has its own robots.txt.
- Sends `User-Agent: promo-radar/1.0 (+https://github.com/ricotriwahyu/promo-radar; personal deal watcher; respects robots.txt)`.
- Waits at least 5 s between requests to the same host and runs each source at most once every 3 h. It fetches at most 6 detail pages per run, and only for promos it hasn't stored yet.
- Treats HTTP 401/403/406/429/503 and bot-challenge pages ("Just a moment", "Attention Required", "Robot atau manusia?") as a **refusal**. It records the run as `blocked` and does not retry.

**Sources kept**

| Source | robots.txt | What is read |
|---|---|---|
| KAI `www.kai.id/promo` | `User-Agent: * / Allow: /` | Server-rendered list and detail pages: title, validity, benefit, terms. |
| AirAsia `www.airasia.com/promotions/id/id` → `static.airasia.com` | `/promotions` not disallowed on either host | Server-rendered promo cards with codes and % off. |
| BCA `promo.bca.co.id/id/all/c/travel` | `Allow: /`, `Disallow: /*/search` (never requested) | Travel & leisure category, 2 list pages, detail pages with validity, payment methods and terms. |
| Danamon `www.danamon.co.id/id/promo` | No Disallow rule for the page | Server-rendered cards. Only travel-related ones (flights, hotels, trains, travel agents) are kept. |
| Swiss-Belhotel `www.swiss-belhotel.com/offers` | `User-agent: *` with no Disallow | Hotel packages and bank/airline partner offers. |

**Sources dropped (and why)**

These were checked in December 2026. Every source that was asked for but isn't in the table above is here with the reason.

| Source | What I found |
|---|---|
| Traveloka | robots.txt is `User-agent: * / Disallow: /`. |
| tiket.com promo pages | `/promo` is allowed, but plain requests get HTTP 403 with a "Robot atau manusia?" challenge page. The promo data API (`*/krakend-gateway-promo`) is disallowed. |
| Google Flights | `/travel/flights/search` and `/travel/flights/s/` are disallowed, and prices come from an internal RPC. Covered by the extension and deep links. |
| Skyscanner | `/transport/*` is disallowed, and plain requests are redirected to a bot check. Covered by the extension and deep links. |
| Citilink | `/promo` is allowed, but the server answers HTTP 406 to a non-browser client. |
| Garuda Indonesia | robots.txt allows everything, but `/special-offers` answers HTTP 403. |
| Pelita Air, Super Air Jet | Even `/robots.txt` answers HTTP 403. |
| Lion Air | Reachable, but "Promosi Perjalanan" is a grid of images with no promo text, codes or dates. |
| Batik Air | `/id/promo` answers 404, and no other public promo page was found. |
| TransNusa | The promo page renders with JavaScript. The HTML only says there are no promotions. |
| Trip.com deals, Mister Aladin | Content loads with JavaScript. The HTML has no offers. |
| PELNI, ASDP / Ferizy | No public promo page (404). |
| KRL / KAI Wisata, redBus, Pegipegi | Connection failed during evaluation. |
| booking.kai.id | Cloudflare block page. Not needed, since the promo pages are on www.kai.id. |
| Accor, Santika, Archipelago | Promo URLs answer 404 or redirect to the homepage. |
| Bank Mandiri, CIMB Niaga, Bank Mega | Promo lists are rendered by JavaScript. No promo cards in the HTML. |
| OCBC | Cards have no title text (image + "Selengkapnya"), and robots.txt disallows every URL with a query string. |
| BNI, BSI, PermataBank | robots.txt or the promo page answers HTTP 403. |
| BRI, Maybank, Jenius | Promo URLs redirect away or answer 404. |
| OVO, DANA, GoPay | No server-rendered promo list (404, connection failure, or blog only). |

The same list is in [`src/sources/index.js`](src/sources/index.js) and in the panel under **Pengaturan / Settings**. Some promos from dropped banks still show up through partner pages; for example, Swiss-Belhotel lists offers for BRI, Mandiri, UOB and others.

**Why an extension for prices?** Flight prices are what these sites protect most, and that's their right. A content script that reads the page **you** loaded, in **your** browser, during **your** normal visit, makes no extra requests and gets past no protection. If you want automated price checks, use an official API. That's what the Travelpayouts provider is for.

## Tests

```bash
npm test
```

90 tests with `node:test`, running in CI on Node 22 and 24, plus a Docker build job:

- **Parsers**: list and detail pages for all five sources, against **synthetic** fixture HTML that copies the real markup shape with invented content. Also dates, rupiah amounts (`Rp1,5 juta`, `150rb`), discounts, voucher codes, minimum spend and payment methods.
- **robots.txt and the watcher**: wildcards, `$`, longest match, 4xx/5xx behaviour, honest UA, per-host delay, robots checks on redirects, and no retry on 403 or challenge pages.
- **Alerts**: built-in rules, target prices with travel windows, promo and price rules, expiry reminders, and backfill of new rules.
- **Dispatcher**: quiet hours across midnight, hourly and daily digests, time zones.
- **Store and API** (supertest): filters and facets, saved promos, watchlist, calendar, comparison, rules CRUD, input validation, CSV export with formula-injection protection, CORS limited to extension origins, Basic auth, PWA files and schema migration from older databases.
- **Extension**: price-message validation, URL route parsing, settings (local panel URLs only), and manifest checks.

## License

MIT © 2026 Rico Tri Wahyu
