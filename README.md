# Taks Web

Free, no-account page that ranks every catalogued Estonian electricity package against the visitor's
own e-elering consumption file — computed entirely in the browser. Spec: `Taks Web — Technical
Specification v0.1.md`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Astro dev server (no CSP in dev) |
| `npm run build` | Static build into `dist/` |
| `npm test` | Unit, golden and archive-integrity tests (Vitest) |
| `npm run test:e2e` | Playwright against the production build (`astro preview`) |
| `npx lhci autorun` | Lighthouse CI, mobile thresholds from spec §8 |
| `npm run rank -- file.csv [--current <id>]` | M1 exit: ranking of a CSV on the command line |
| `npm run catalog` | Copy `catalog.json` from `AlexEST/taks-catalog` (numbers kept as literals) |
| `npm run prices` | Top up the Elering EE price archive (`public/data/prices/ee/YYYY-MM.json`) |
| `npm run demo` | Regenerate the two demo profiles for the last 12 closed months |
| `npm run golden:sync` | Copy the shared golden dataset from `../Taks` |
| `npm run og` | Regenerate favicon / OG image from bolt.svg |

## Layout

- `src/engine/` — pure TypeScript port of Android `:engine` and `EleringCsvParser` (big.js, no
  floats, no DOM). `session.ts` is the whole import path, used by the Web Worker and the CLI.
- `src/app/` — Preact UI, Web Worker, analytics; `src/components`, `src/pages` — static Astro pages
  (ET `/`, RU `/ru/`, EN `/en/`, privacy pages, sitemap).
- `src/i18n/{et,ru,en}.json` — every user-facing string.
- `public/data/` — catalogue, price archive, demo profiles (rebuilt by CI and committed).
- `tests/golden/` — the cross-platform golden dataset (Android repo is the source).

## Decisions taken while implementing

- **Golden dataset extended** with `mixed` and `seasonal` (season boundary at local midnight
  inside the window) in the Android repo: `tools/golden/build_golden.py --offline` reuses the
  committed inputs, so the four existing expected values are unchanged; `GoldenFixtures.kt` got the
  two packages and the Kotlin golden test passes. TS matches to the cent by both the per-slice and
  the monthly-sums route.
- **Period**: last 12 full local months in the file, capped at the last closed archive month;
  a file with less than one full month uses whole days with the fee pro-rated by days.
- **Unknown or incomplete catalogue records** are listed under "not compared" with their source.
- **Preact instead of React** (spec §3 allows compat) — main bundle 13 kB gzip.
- **GoatCounter**: no third-party script; our bundle calls the documented `/count` endpoint.
  Off until `PUBLIC_GOATCOUNTER_CODE` is set (repo variable `GOATCOUNTER_CODE` in CI).
- **Traffic source (§14.1)**: classified once per visit from `document.referrer` / `utm_source`
  (`src/app/traffic.ts`), kept in `sessionStorage`, appended to `csv_ok` and `play_click` as
  `src-<class>`. Promotion links: `?utm_source=fb-et`, `fb-ru`, `reddit`.
- **Colours**: Paber tokens with the three WCAG fixes already made in the Android app; checked by
  `tests/site/site.test.ts`.

## Still needed from Alexander

1. Import-guide screenshots per language (placeholders in the "How to get the file" block).
2. Demo profiles: real anonymised export or keep the synthetic ones; annual totals
   (placeholders 2 000 / 14 000 kWh in `scripts/build-demo.ts` and `src/demo.ts`).
3. Contact address for the "send the header line" link (`CONTACT_EMAIL` in `src/config.ts`).
4. GoatCounter site code; GitHub repo `taks-web`, Pages source "GitHub Actions", custom domain
   `taksapp.ee` (DNS), Search Console verification and sitemap submission.
5. Viru Vaba "Korter"/"Maja" eligibility (§15.7) — shown as published for now.
6. Manual acceptance against your own invoices (§12).
