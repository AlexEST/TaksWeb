# Taks Web — Technical Specification v0.1

Oct 15, 2026 · @Alexander

## 1. Purpose

Taks Web is a free, no-account page that ranks every catalogued Estonian electricity package against the visitor's own e-elering consumption file. It exists to answer one business question by 2026-12-10: does the Taks idea have demand at all (§14). Its second job is to send interested users to the Android app.

- **Why the web.** Android v1 shipped in September 2026 and has about 3 installs, none in Estonia. The likely cause is discovery, not the product: people choose a package a few times a year, and that search starts in Google, not in the Play Store.
- **Split of roles.** The web answers the one-off question (Android F3, backtest) for visitors from search. The app keeps the continuous part — stale-fix alerts and contract-end reminders — and becomes the follow-up the web offers after a result.
- **Relation to existing specs.** This document extends Taks Android spec v1.1 and the Paber design system v1.0. Where it is silent, those apply. On money logic, the shared golden dataset (§5) is the final authority for both platforms.

## 2. Scope v1 and non-goals

v1 is one page per language that turns a CSV file into a ranked list in under a minute, plus a demo profile for visitors who don't have the file at hand.

**In scope**

- CSV import of e-elering consumption, parsed entirely in the browser.
- Demo profile (bundled, clearly labelled) for visitors without a file.
- Ranking of all catalogue packages over the period the file covers, at most the last 12 full months.
- Optional current package (picked from the catalogue or entered by hand), shown as the difference against the cheapest.
- Monthly breakdown for the top 3 packages and the current one.
- ET, RU and EN pages; Paber light and dark themes.
- Android call to action with a tracked Play referrer (§7).

**Non-goals v1**

- No backend, accounts, or server-side storage of anything the visitor provides.
- No e-elering API-key flow. That stays an Android feature; a browser is a worse place to hold the key.
- No alerts, reminders or e-mail capture. Those are the reason to install the app.
- No live today/tomorrow price chart. Many sites already show it; it is not the differentiator.
- No network fees, excise, renewable charge or solar netting — energy component only, as in Android §4.3.
- No paid tier and no supplier affiliate links on the web in v1.

## 3. Architecture, stack and hosting

Taks Web is a static site rebuilt once a day by GitHub Actions; there is no server code at runtime. Catalogue and prices arrive as same-origin JSON files baked into the build, and the visitor's CSV is processed only inside their browser.

**Daily build** (new repo `taks-web`, cron after the catalogue job, e.g. 04:30 UTC, plus on every push):

1. Copy `catalog.json` from `AlexEST/taks-catalog` into the site's data folder.
2. Top up the price archive from the Elering API (§4.2) and commit new month files.
3. Run unit, golden and E2E tests; any failure stops the deploy and the previous site stays live.
4. Build with Astro and deploy to GitHub Pages under the custom domain.

&#91;embedded content: Data flow · build in CI, compute in the browser\]

Everything above the browser runs once a day in CI; the only things that leave the browser are anonymous event counts and the visitor's own tap through to Google Play.

| Concern | Choice | Reason |
| --- | --- | --- |
| Site generator | Astro, static output | Landing and FAQ are real HTML per locale, so search engines read them |
| Calculator | One React + TypeScript island | Stated preference; Preact compat is fine if bundle size matters |
| Decimal math | big.js (or BigInt scaled integers — pick one) | No floating point for money, as Android §10.1 |
| CSV parsing | Own parser ported from Android `CsvImportSource` | Same tolerance rules on both platforms |
| Charts | Hand-written SVG | Paber bars; no chart library, as Android §9 |
| QR code | `qrcode` npm package, rendered to SVG at build time | Zero runtime cost |
| Hosting | GitHub Pages + custom domain (`taksapp.ee`) | Free; deploys from the same Actions run |
| Analytics | GoatCounter, script self-hosted | No cookies, no consent banner (§9) |

**Inputs Claude Code needs before starting:** the Android app repo (`:engine`, CSV parser, golden fixtures, Python reference script, RU/ET strings), `AlexEST/taks-catalog`, and `bolt.svg` from the assets repo.

## 4. Data sources

All three inputs are static at runtime: the catalogue and the price archive come from the build, and the consumption file comes from the visitor's disk and stays there.

### 4.1 Package catalogue (`taks-catalog`, schema 2)

- The live file is `schema_version: 2`, not the schema 1 documented in Android spec §4.4. It has five package types: `fixed`, `day_night`, `spot`, `mixed`, `seasonal`. Every package carries the full field set; fields that don't apply are `null`.
- Snapshot of 2026-10-15: 5 suppliers, 30 packages (Alexela 5, Elektrum 12, Elenger 1, Enefit 8, Viru Elektrivõrgud 4). Three Elektrum "Paindlik Klõps" packages are `mixed`; no `seasonal` entry is live yet.
- Prices are VAT-exclusive, in euro cents per kWh; `monthly_fee_cents` is VAT-exclusive too.
- Supplier-level `stale: true` → each of its packages shows "price as of \<fetched\_at>" instead of being hidden.
- An unknown `type` value never crashes the page: the package is listed under "not compared" with its source link.
- `generated_at` is shown under the results; older than 14 days → the same "catalogue outdated" badge as Android.
- Every row shows its `source_url` and `fetched_at` date, and the "verify with the supplier" line stays visible.

### 4.2 Spot prices — archive built in CI

- Source: Elering dashboard API `/api/nps/price`, EE area only (Android §4.1). It is called by the build job, never by the browser, so CORS and API availability never affect a visitor.
- Storage: one file per month, `data/prices/ee/YYYY-MM.json`, committed to `taks-web`. Values are stored as decimal strings exactly as received (€/MWh, VAT-exclusive) so no float rounding enters the archive.
- Each interval keeps its native resolution: `[startUtc, durationMinutes, eurPerMwh]`. The archive mixes 60-minute and 15-minute intervals; the engine handles both.
- Scope: the last 13 full months plus the current month. Closed months are never rewritten; only the current month file changes daily.
- The browser loads only the month files its CSV period needs.
- The fetch script uses an identifying User-Agent linking to the repo and requests only days it doesn't have.

### 4.3 Consumption — e-elering CSV in the browser

- Source: the user's export from e.elering.ee, section "Energia mõõteandmed", as in Android §4.2A.
- Parsed in a Web Worker with `FileReader`; never uploaded, never written to browser storage.
- Port the Android parser rules unchanged: `;` and `,` delimiters, decimal comma, ET/RU/EN headers, 60- and 15-minute rows, production column ignored, gaps recorded and never interpolated, Europe/Tallinn local time → UTC with both DST cases.
- Period used: the last 12 full calendar months present in the file; the partial current month is excluded and the page says so.
- Files over 20 MB are rejected with a message.
- Import guide on the landing page: 4 text steps per language, without screenshots (decided 2026-12-25: the steps already name the portal's own labels, and screenshots go stale when the portal changes). Claude Code does not invent menu labels.

### 4.4 Demo profiles

- Two bundled 12-month hourly profiles: an apartment and a house with electric heating. Annual totals and source are Alexander's decision (§15).
- Results from a demo profile carry a permanent "example profile" label and never count as a completed comparison in analytics (§9).

## 5. Cost engine

The web engine is a TypeScript port of Android `:engine`, and the two are held together by one shared golden dataset extended to all five catalogue types: both must match it to the cent, in CI, on every build.

### 5.1 Module

- `src/engine/`: pure TypeScript, no DOM, no network; runs inside the Web Worker.
- Formula, resampling rule, per-interval VAT by date (20% → 22% from 2024-01-01 → 24% from 2025-07-01), coverage % and the 95% warning: exactly as Android §6.1–6.2.
- Monthly fee for partial months and the final rounding rule: copied from the Kotlin code, not re-derived. If Android rounds only the final total half-up to 0.01 €, so does the web.
- Decimal arithmetic end to end; inputs parsed from strings, never through `Number`.

### 5.2 Unit price per type

| `type` | Price per kWh for interval *i* | Fields used |
| --- | --- | --- |
| `fixed` | rate | `rate_cents_kwh` |
| `day_night` | day or night rate by the interval's local start | `day_rate_cents_kwh`, `night_rate_cents_kwh` |
| `spot` | spot*ᵢ* + margin | `margin_cents_kwh` |
| `mixed` | share × rate + (1 − share) × (spot*ᵢ* + margin) | `rate_cents_kwh`, `margin_cents_kwh`, `fixed_share` |
| `seasonal` | spot*ᵢ* + margin in `spot_months`, rate otherwise (month in local time) | `rate_cents_kwh`, `margin_cents_kwh`, `spot_months` |

The day/night window is one constant shared with Android (Android §5 and §14.3), never redefined on the web.

### 5.3 Speed through monthly sums

Every package cost is linear in a few sums, so the engine first reduces the CSV and prices to per-month, per-VAT-rate totals: Σ kWh, Σ kWh day, Σ kWh night, Σ kWh × spot. Each package is then priced from those totals, not by looping over 35,000 intervals again. Exact decimal arithmetic makes both routes identical; the golden test proves it.

*Acceptance:* 12 months of 15-minute data against the full catalogue in under 1 s on a mid-range phone.

### 5.4 Golden dataset as the cross-platform contract

1. Android `:engine` already reads catalogue schema 2, including `mixed` and `seasonal` (confirmed by Alexander, 2026-10-17).
2. Check that the golden fixtures and the Python reference script cover `mixed` and `seasonal`, including a `seasonal` month boundary in local time; add the cases if they are missing.
3. The TypeScript engine passes the same files (copied into `taks-web` by a script, or a git submodule).

Both platforms therefore rank the same catalogue packages, the three Elektrum "Paindlik Klõps" packages included.

### 5.5 What the numbers mean

Results answer: *"What would the last N months have cost on this package at today's published price?"* They are not a forecast. That sentence, in the visitor's language, sits directly above the ranking.

## 6. Screens and user flow

One page per language with three states and no routing between them: landing → import check → results. A visitor with a CSV reaches results in under 60 s from landing; the demo path in under 3 s.

### 6.1 Landing (static HTML)

- H1 states the question: which package would have been cheapest for *your* consumption.
- One-line privacy promise next to the file control: the file is read on this device and never sent anywhere.
- Drop zone with a "Choose file" button (the one primary button on this state) and a secondary "Try an example profile".
- Collapsible "How to get the file" guide: 4 text steps (§4.3).
- Static FAQ, which also carries the search content: what is compared, why network fees are excluded, how often prices update, who built it and why it is free.

### 6.2 Import check

- Summary before results: period covered, total kWh, interval length (60 or 15 min), coverage %.
- Parse errors map to one of four classes, each with a plain message: not a CSV · no consumption column · unknown header · empty or unreadable. For an unknown header, the page invites the visitor to send only the header line by e-mail so the parser can learn the format; nothing is sent automatically.

### 6.3 Results

- **Headline:** cheapest package over the period and its total. If a current package is set: how much less the visitor would have paid. Accent colour appears only when the visitor is losing money (Paber §2).
- **Current package:** dropdown of catalogue packages plus "Other — enter manually" (type, rate or margin, monthly fee).
- **Ranking:** every comparable package, cheapest first. Each row: name, supplier, type, total €, average €/month, difference from the cheapest (or from the current), contract length, source link, price date. Filters: package type; contract length up to N months.
- **Bars:** Paber backtest bars, winner in accent, values in JetBrains Mono.
- **Monthly breakdown:** top 3 plus the current package, by month.
- **Info strip, always visible:** energy component only · VAT included · prices as of the catalogue date · past is not a forecast (§5.5) · verify with the supplier.
- **Android call to action** (§7), below the ranking.
- **Start over:** clears everything from memory.

### 6.4 State

- Consumption and results live in memory only; reload clears them.
- `localStorage` holds theme and language only, every access wrapped in try/catch.
- `sessionStorage` holds only the traffic-source class of the visit (§14.1), also inside try/catch.

## 7. Android handoff

The web offers the app only after it has shown a result, and only for what the web cannot do: watch the contract over time.

- **App-only features (the reason to install):** stale-fix alert (Android F5), contract-end reminders 30 and 7 days ahead, today/tomorrow dashboard and widgets, automatic consumption updates via API key (once Android M4 ships).
- **Placement:** one block below the ranking; none on the landing state. Copy in Paber tone, e.g. "Taks can watch this for you: a notification when your fixed price stops paying off, and before your contract ends." On the results state this button is the one primary action.
- **Link:** `https://play.google.com/store/apps/details?id=<package>&referrer=` + URL-encoded `utm_source=taks_web&utm_medium=<et|ru|en>&utm_campaign=results`. The medium carries the locale, so ET and RU conversion are visible separately.
- **Desktop:** at viewport width ≥ 900 px or without touch input, show a QR code with the same tagged link beside the button — the CSV is usually exported on a computer, the app goes on a phone.
- **iOS:** the block reads "Android only" with no Play button.
- **Reverse link:** add "Also on the web: taksapp.ee" to the Play listing in all three locales and to the app's About screen.

## 8. Localization and SEO

Each language is its own static page that search engines can read in full; the hypothesis under test is that people find Taks through search, so this section is part of the product, not polish.

- **Routes:** `/` Estonian (also `x-default`), `/ru/`, `/en/`. `hreflang` alternates on every page.
- **No automatic redirects** by browser language — crawlers must see every locale. A dismissible one-line suggestion appears when `navigator.language` differs from the page.
- **Strings:** one JSON file per locale. Reuse the Android RU and ET wording where the meaning is the same; the RU copy has already been reviewed by a native speaker.
- **Per page:** unique `<title>` (≤ 60 characters), meta description (≤ 155), canonical URL, Open Graph image in Paber colours, JSON-LD `WebApplication` with a free offer.
- **Site files:** `sitemap.xml`, `robots.txt`. Verify the domain in Google Search Console and submit the sitemap on launch day.
- **Lighthouse (mobile):** SEO ≥ 95, performance ≥ 90, accessibility ≥ 95.
- **Target queries — hypotheses, not measured:** ET "elektripaketi võrdlus", "milline elektripakett valida", "fikseeritud või börsihind"; RU "сравнение пакетов электричества", "какой пакет электричества выбрать", "фиксированная или биржевая цена". Search Console data after launch replaces this list.
- **Copy rules:** Paber §11 — short, factual, no exclamation marks, no emoji; numbers in text never rounded more than on the adjacent chart.

## 9. Privacy, CSP and analytics

The privacy promise is enforced by the page's Content Security Policy, not only stated: the browser itself blocks any request that could carry the file elsewhere.

- **CSP** as a `<meta http-equiv>` tag (GitHub Pages cannot set headers): `default-src 'self'`; `script-src 'self'` (GoatCounter's `count.js` self-hosted); `connect-src 'self' https://<code>.goatcounter.com`; `img-src 'self' data: https://<code>.goatcounter.com`; `font-src 'self'`; `object-src 'none'`; `base-uri 'self'`.
- **Fonts** self-hosted (no Google Fonts request).
- **No cookies.** No consent banner is planned; the privacy page in each language lists exactly what is counted.
- **Analytics events** go to GoatCounter as event paths. They never contain file contents, kWh, euro amounts or package choices.

| Event | Fired when | Extra in the path |
| --- | --- | --- |
| `csv_ok` | A real CSV parsed and results shown | interval 60 / 15; months 1–3 / 4–6 / 7–12; traffic source (§14.1) |
| `csv_fail` | Parsing failed | error class from §6.2 |
| `demo_run` | Demo profile results shown | profile: apartment / house |
| `current_set` | Visitor set a current package | — |
| `play_click` | Play button clicked | locale; traffic source (§14.1) |
| `qr_shown` | QR code rendered on desktop | locale |

`csv_ok` is the counter for the kill criteria (§14). `demo_run` is reported separately and never added to it.

## 10. Paber on the web

The site uses Paber v1.0 unchanged; only the implementation layer differs from Compose.

- **Tokens:** every Paber §2 colour becomes a CSS custom property on `:root`, redefined for dark under `prefers-color-scheme: dark` and under a `data-theme` attribute for the manual Light / Dark / System toggle. No raw hex outside the token file.
- **Type:** Inter for UI, JetBrains Mono with `font-variant-numeric: tabular-nums` for every money, kWh and percent value; Paber §3 scale with sp read as px (16 px root).
- **Layout:** single column, max width 720 px, 20 px side padding on phones, cards radius 18 px, no shadows, no horizontal scroll at 360 px.
- **Components:** Paber §5 one to one — primary button at most once per state, accent status badge only for losing money or low coverage, bars as inline SVG.
- **Icon:** `bolt.svg` as favicon, app header glyph and Open Graph image.
- **Accessibility:** WCAG AA on every token pair (check `textMuted` on `surfaceDim`, and `onAccent` on `accent` in dark); the drop zone works by keyboard through its button; the results headline is in an `aria-live` region; every chart has a one-line text summary.
- **Motion:** 150–250 ms transitions only; no count-up figures.

## 11. Hard constraints — must not be violated

1. **No floating point for money or kWh** in the engine; prices and consumption are parsed from strings into decimals.
2. **The consumption file never leaves the browser.** CSP `connect-src` allows only the site itself and the analytics host.
3. **No runtime calls to third-party APIs** other than analytics; catalogue and prices are same-origin static files.
4. **UTC internally, Europe/Tallinn for display**, for day/night windows and for DST handling.
5. **Interval model everywhere** (start + duration); 60- and 15-minute data both supported, no code assumes hourly.
6. **The engine is a pure module;** UI code never computes money.
7. **Missing data is shown as coverage, never interpolated.**
8. **Energy component only;** the info strip is visible whenever results are.
9. **All user-facing text comes from locale files;** ET, RU and EN complete at launch.
10. **Golden parity with Android to the cent;** CI fails the deploy otherwise.
11. **An unknown catalogue `type` never breaks the page;** it is listed as not compared.
12. **No cookies;** `localStorage` only for theme and language, `sessionStorage` only for the traffic-source class (§14.1).

## 12. Testing

The golden fixtures are the gate: a deploy happens only when the TypeScript engine matches the shared expected values to the cent.

- **Golden (Vitest):** the shared fixtures and expected values from the Python reference script (§5.4), including `mixed` and `seasonal`.
- **Unit, ported from Android §12:** DST March gap day; DST October duplicate hour; negative spot prices; VAT boundary 2025-06-30 → 2025-07-01 inside one period; 15-minute prices with hourly consumption and the inverse; months with 0% and 100% coverage; CSV with ET and RU headers and both delimiters.
- **Unit, new on the web:** `mixed` with share 0.5; `seasonal` month switch at local midnight; unknown `type` skipped; stale supplier badge; monthly-sum route equals the per-interval route.
- **Price archive script:** each closed month has the expected interval count for its resolution and DST; no duplicate intervals; gaps are printed in the CI log.
- **End to end (Playwright):** fixture CSV → results; demo profile; locale switch; dark theme; a request listener asserts no request leaves for any host outside the CSP list.
- **Lighthouse CI** with the thresholds in §8.
- **Manual acceptance:** Alexander runs his own export and checks the result against the energy line of his supplier invoices for the same months (a sanity check, not a to-the-cent match).

## 13. Milestones

Two weeks of build lead to a launch on 2026-10-29; the go/kill decision falls on 2026-12-10, at the end of a six-week measurement window.

&#91;embedded content: Taks Web plan · launch Oct 29, decision Dec 10\]

1. **M1 Engine and prices.** TypeScript engine passes the extended golden fixtures, Kotlin passes them too, price archive backfilled for 13 months. Exit: a command-line run on a fixture CSV prints the ranking.
2. **M2 Site.** Landing, import check, results, demo, ET/RU/EN, Android CTA, analytics, CSP, deploy on the domain. Exit: every §12 test green on the deployed build.
3. **Launch and promotion.** Search Console, sitemap, the posts listed in §14.
4. **Decision.** Read the two counts and apply the §14 table as written.

## 14. Experiment and kill criteria

The decision is taken on 2026-12-10, six weeks after the planned launch on 2026-10-29, by two counts fixed now and not changed after launch.

| Result by 2026-12-10 | Decision |
| --- | --- |
| Fewer than 100 `csv_ok` | Close Taks: the site stays as a static page or goes offline, Android development stops |
| ≥ 100 `csv_ok`, fewer than 10 Play installs with `utm_source=taks_web` | Keep the web, stop Android development |
| ≥ 100 `csv_ok` and ≥ 10 tagged installs | Keep both; next question is retention in Play Console |

- **Counts:** `csv_ok` from GoatCounter (demo runs excluded); installs from Play Console acquisition reports filtered by `utm_source`.
- **Promotion is part of the test,** so a null result means "no demand", not "nobody heard". Minimum in the first two weeks after launch: one post in an Estonian-language and one in a Russian-language Facebook group about electricity or Ida-Virumaa, one on r/Eesti, each with a real worked example ("my last 12 months: package X would have cost Y € less").
- **Season:** the window covers the autumn contract-switching period and the start of heating season, when fixed-price questions peak.

### 14.1 Spring checkpoint — organic search

The 2026-12-10 decision measures demand from promotion only; a new domain gets almost no Google traffic in six weeks. Search is judged separately on 2027-05-15, after the spring contract-switching season, and decides whether `taksapp.ee` is renewed (it expires 2027-10-18).

- **Window:** 2027-04-01 to 2027-05-15.
- **Primary metric:** `csv_ok` events whose traffic source is `organic`. Threshold: at least 50 in the window.
- **Diagnostic only:** Google Search Console clicks and impressions from Estonia for the §8 target queries, ET and RU separately.
- **Decision:** threshold met → renew the domain and decide on further work. Not met → let the domain lapse and archive `taks-web`.
- **Running cost until then:** none beyond the domain; the site rebuilds itself daily and needs no maintenance unless CI turns red.

**Implementation requirement (needed now, at M2):** every `csv_ok` and `play_click` event carries the visitor's traffic source as a path segment, e.g. `csv_ok/src-organic`.

1. Classify once, on the first page load of the visit, from `document.referrer`: a Google, Bing, DuckDuckGo or Yandex host → `organic`; Facebook, Reddit or another social host → `social`; empty → `direct`; anything else → `referral`. A `utm_source` in the landing URL overrides the referrer class (`utm-<value>`).
2. Keep the class in memory for the visit (also in `sessionStorage`, inside try/catch, so it survives a locale switch).
3. Never record the full referrer URL or any query string other than `utm_source`.
4. Promotion posts in §14 use tagged links (`?utm_source=fb-et`, `fb-ru`, `reddit`) so social traffic is separable from search.

## 15. Open questions

Resolve each from code, docs or Alexander's answer — never by guessing.

1. Resolved 2026-10-17: Android reads schema 2 with `mixed` and `seasonal`. Remaining: confirm the golden fixtures cover both types (§5.4).
2. Which e-elering CSV variants exist? Take the fixtures from the Android repo; check whether one file can hold several metering points and how Android handles that.
3. Day/night window: use the constant Android verified (Android §14.3) and share it.
4. Monthly fee for partial months and the rounding rule: read from the Kotlin code.
5. Resolved 2026-10-18: domain `taksapp.ee`, registered to Alexander as a private person; taks.ee is taken.
6. Demo profiles: Alexander's own anonymised export or a synthetic profile from the golden-data generator; annual totals for the apartment and the house.
7. Viru Vaba "Korter" and "Maja" look like eligibility variants (apartment vs house). Add an `eligibility` field to the catalogue, or show them as published?
8. Elering price API: response shape at 15-minute resolution (Android §14.2) and any usage terms for one daily CI request.
9. Does elektrihind.ee or any other site already accept a consumption file? Changes landing copy, not scope.
10. Play package name of the Android app, for the CTA link.
