import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { D } from '../../src/engine/decimal';
import { choosePeriod, buildComparison, computeResults } from '../../src/engine/backtest';
import { parseCatalog, type RawCatalog } from '../../src/engine/catalog';
import type { MeterReading } from '../../src/engine/intervals';
import { priceIntervalsOf, type PriceMonthFile } from '../../src/engine/prices';
import { parseLiteralJson } from '../../scripts/lib/literal-json';
import { addMonths, firstDayOf, startOfDayUtc } from '../../src/engine/time';

/**
 * Spec §5.3 acceptance: 12 months of 15-minute data against the full catalogue in under 1 s on a
 * mid-range phone. CI hardware is several times faster than a phone, so the budget here is 300 ms
 * for the engine (grid + monthly sums + every package); the phone check itself is manual.
 */
const DATA = join(__dirname, '..', '..', 'public', 'data');
const index = JSON.parse(readFileSync(join(DATA, 'prices/ee/index.json'), 'utf-8'));
const last = index.last_closed_month as string;
const first = addMonths(last, -11);

describe('engine speed', () => {
  it('prices 12 months of 15-minute data against the catalogue quickly', () => {
    const prices = [];
    for (let m = first; m <= last; m = addMonths(m, 1)) {
      prices.push(...priceIntervalsOf(JSON.parse(readFileSync(join(DATA, `prices/ee/${m}.json`), 'utf-8')) as PriceMonthFile));
    }
    const readings: MeterReading[] = [];
    for (let t = startOfDayUtc(firstDayOf(first)); t < startOfDayUtc(firstDayOf(addMonths(last, 1))); t += 900) {
      readings.push({ start: t, minutes: 15, kwh: D('0.0' + String(1000 + (t % 7919)).slice(1)) });
    }
    const catalog = parseCatalog(parseLiteralJson<RawCatalog>(readFileSync(join(DATA, 'catalog.json'), 'utf-8')));
    const t0 = performance.now();
    const choice = choosePeriod(readings, { firstMonth: index.months[0], lastClosedMonth: last, lastDate: null });
    if (typeof choice === 'string') throw new Error(choice);
    const comparison = buildComparison(readings, prices, choice);
    const t1 = performance.now();
    const view = computeResults(comparison, catalog, null);
    const t2 = performance.now();
    console.log(`${readings.length} readings, ${comparison.grid.slices.length} slices: grid+sums ${(t1 - t0).toFixed(0)} ms, ranking ${(t2 - t1).toFixed(0)} ms`);
    expect(view.rows.length).toBe(catalog.entries.filter((e) => e.pkg).length);
    expect(t2 - t0).toBeLessThan(300);
  });
});
