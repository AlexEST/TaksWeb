// Step 2 of the daily build (spec §4.2): top up the EE spot-price archive from the Elering
// dashboard API. Called by CI only, never by the browser.
//
//  - one file per LOCAL month: public/data/prices/ee/YYYY-MM.json, committed to the repo;
//  - values are kept as the decimal literals Elering sent (€/MWh, VAT excluded);
//  - each interval keeps its native resolution: [startUtc, durationMinutes, eurPerMwh];
//  - scope: the last 13 full months plus the current month; a closed (complete) month is never
//    rewritten, and only days that are missing are requested;
//  - an identifying User-Agent links to the repo.
//
//   tsx scripts/fetch-prices.ts [--months 13]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PriceMonthFile } from '../src/engine/prices';
import { addMonths, firstDayOf, startOfDayUtc, yearMonthAt, type YearMonth } from '../src/engine/time';
import { USER_AGENT, parseLiteralJson } from './lib/literal-json';
import { checkMonth } from './lib/archive-check';

const DIR = resolve('public/data/prices/ee');
const API = 'https://dashboard.elering.ee/api/nps/price';
/** 60 minutes is the coarsest market resolution: a hole must never stretch an interval. */
const MAX_INTERVAL_MINUTES = 60;
const monthsArg = process.argv.indexOf('--months');
const FULL_MONTHS = monthsArg > 0 ? parseInt(process.argv[monthsArg + 1], 10) : 13;

type Point = [number, string];

async function fetchRange(fromSec: number, toSec: number): Promise<Point[]> {
  const out: Point[] = [];
  const chunk = 14 * 86400;
  for (let start = fromSec; start < toSec; start += chunk) {
    const end = Math.min(start + chunk, toSec);
    const url = `${API}?start=${new Date(start * 1000).toISOString()}&end=${new Date(end * 1000).toISOString()}`;
    console.log(`  GET ${url}`);
    let body = '';
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
      if (res.ok) {
        body = await res.text();
        break;
      }
      if (attempt >= 3) throw new Error(`Elering responded ${res.status} for ${url}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
    const payload = parseLiteralJson<{ success: unknown; data?: { ee?: Array<{ timestamp: string; price: string }> } }>(body);
    if (payload.success !== true) throw new Error('Elering returned success=false');
    // The API's `end` is inclusive: keep [start, end) so chunks never overlap.
    for (const row of payload.data?.ee ?? []) {
      const ts = parseInt(row.timestamp, 10);
      if (ts >= start && ts < end) out.push([ts, row.price]);
    }
  }
  return out;
}

function readMonth(month: YearMonth): PriceMonthFile | null {
  const path = join(DIR, `${month}.json`);
  return existsSync(path) ? parseLiteralJson<PriceMonthFile>(readFileSync(path, 'utf-8')) : null;
}

/** Literal-preserving read gives strings for every number; restore the integer columns. */
function normalise(file: PriceMonthFile): PriceMonthFile {
  return {
    ...file,
    intervals: file.intervals.map(([t, m, p]) => [Number(t), Number(m), String(p)] as [number, number, string]),
  };
}

function writeMonth(file: PriceMonthFile): void {
  const rows = file.intervals.map(([t, m, p]) => `    [${t}, ${m}, "${p}"]`).join(',\n');
  const text = `{\n  "month": "${file.month}",\n  "area": "ee",\n  "unit": "EUR/MWh",\n  "vat": "excluded",\n  "closed": ${file.closed},\n  "intervals": [\n${rows}\n  ]\n}\n`;
  writeFileSync(join(DIR, `${file.month}.json`), text);
}

/** Durations from the distance to the next stamp, capped at 60 minutes (Android EleringPriceClient). */
function toIntervals(points: Point[]): Array<[number, number, string]> {
  const sorted = [...new Map(points.map((p) => [p[0], p])).values()].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number, string]> = [];
  for (let i = 0; i < sorted.length; i++) {
    const [ts, price] = sorted[i];
    const minutes = i + 1 < sorted.length
      ? Math.min((sorted[i + 1][0] - ts) / 60, MAX_INTERVAL_MINUTES)
      : (out.length > 0 ? out[out.length - 1][1] : MAX_INTERVAL_MINUTES);
    if (minutes > 0) out.push([ts, minutes, price]);
  }
  return out;
}

mkdirSync(DIR, { recursive: true });
const nowSec = Math.floor(Date.now() / 1000);
const currentMonth = yearMonthAt(nowSec);
const firstMonth = addMonths(currentMonth, -FULL_MONTHS);
// Day-ahead prices for tomorrow are published in the early afternoon; ask up to two days ahead.
const horizon = Math.min(startOfDayUtc(firstDayOf(addMonths(currentMonth, 1))), nowSec + 2 * 86400);

for (let month = firstMonth; month <= currentMonth; month = addMonths(month, 1)) {
  const existing = readMonth(month);
  if (existing?.closed) continue;

  const monthStart = startOfDayUtc(firstDayOf(month));
  const monthEnd = startOfDayUtc(firstDayOf(addMonths(month, 1)));
  const known = existing ? normalise(existing).intervals : [];
  // Re-request from the start of the last stored day (its tail may have been incomplete).
  const lastKnown = known.length > 0 ? known[known.length - 1][0] : null;
  const from = lastKnown == null ? monthStart : Math.max(monthStart, lastKnown - ((lastKnown - monthStart) % 86400));
  // One extra hour past the end gives the last interval of the month its duration.
  const to = Math.min(monthEnd + 3600, horizon);
  if (from >= to) continue;

  console.log(`${month}: fetching ${existing ? 'missing days' : 'whole month'}`);
  const fresh = await fetchRange(from, to);
  const merged = new Map<number, Point>(known.map(([t, , p]) => [t, [t, p] as Point]));
  for (const p of fresh) merged.set(p[0], p);
  const intervals = toIntervals([...merged.values()]).filter(([t]) => t >= monthStart && t < monthEnd);
  const file: PriceMonthFile = { month, area: 'ee', unit: 'EUR/MWh', vat: 'excluded', closed: false, intervals };
  const check = checkMonth(file);
  file.closed = month < currentMonth && check.complete;
  writeMonth(file);
  console.log(`  ${intervals.length} intervals, ${check.coveredMinutes}/${check.monthMinutes} min${file.closed ? ', closed' : ''}`);
  // Future days of the open month are not gaps yet.
  for (const gap of check.gaps.filter((g) => g.start < horizon - 86400)) console.log(`  GAP ${new Date(gap.start * 1000).toISOString()} → ${new Date(gap.end * 1000).toISOString()}`);
  for (const dup of check.duplicates) console.log(`  DUPLICATE/OVERLAP at ${new Date(dup * 1000).toISOString()}`);
}

const months = readdirSync(DIR).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 7)).sort();
const lastClosed = [...months].reverse().find((m) => readMonth(m)?.closed) ?? null;
const lastFile = months.length ? normalise(readMonth(months[months.length - 1])!) : null;
const lastInterval = lastFile?.intervals[lastFile.intervals.length - 1];
const index = {
  generated_at: new Date(nowSec * 1000).toISOString(),
  months,
  last_closed_month: lastClosed,
  last_interval_end: lastInterval ? new Date((lastInterval[0] + lastInterval[1] * 60) * 1000).toISOString() : null,
};
writeFileSync(join(DIR, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log(`index: ${months.length} months, last closed ${lastClosed}`);
