import { describe, expect, it } from 'vitest';
import { D } from '../../src/engine/decimal';
import type { RawCatalog } from '../../src/engine/catalog';
import { isCatalogOutdated, parseCatalog } from '../../src/engine/catalog';
import { choosePeriod, computeResults, buildComparison, manualPackage, MANUAL_PACKAGE_ID } from '../../src/engine/backtest';
import type { MeterReading, PriceInterval } from '../../src/engine/intervals';
import { startOfDayUtc } from '../../src/engine/time';

const pkg = (over: Record<string, unknown>) => ({
  id: 'p', name: 'P', type: 'fixed', rate_cents_kwh: '10', margin_cents_kwh: null, day_rate_cents_kwh: null,
  night_rate_cents_kwh: null, fixed_share: null, spot_months: null, monthly_fee_cents: '100', contract_months: '12',
  source_url: 'https://example.ee/hinnad', fetched_at: '2026-10-15T04:00:00Z', ...over,
});

const raw = (packages: Array<Record<string, unknown>>, extra: Partial<RawCatalog> = {}, stale = false): RawCatalog => ({
  schema_version: '2', generated_at: '2026-10-15T04:00:00Z', suppliers: [{ name: 'Müüja', stale, packages }], ...extra,
});

describe('catalogue schema 2 (spec §4.1)', () => {
  it('reads every type of schema 2', () => {
    const c = parseCatalog(raw([
      pkg({ id: 'f' }),
      pkg({ id: 'd', type: 'day_night', rate_cents_kwh: null, day_rate_cents_kwh: '12', night_rate_cents_kwh: '9' }),
      pkg({ id: 's', type: 'spot', rate_cents_kwh: null, margin_cents_kwh: '0.5' }),
      pkg({ id: 'm', type: 'mixed', margin_cents_kwh: '0.43', fixed_share: '0.5' }),
      pkg({ id: 'z', type: 'seasonal', margin_cents_kwh: '0.9', spot_months: ['4', '5', '6', '7', '8', '9'] }),
    ]));
    expect(c.entries.map((e) => e.pkg?.type)).toEqual(['fixed', 'day_night', 'spot', 'mixed', 'seasonal']);
  });

  it('an unknown type never breaks the page: listed as not compared with its source', () => {
    const c = parseCatalog(raw([pkg({ id: 'a' }), pkg({ id: 'b', type: 'hourly_block' })]));
    const unknown = c.entries.find((e) => e.name === 'P' && e.type === 'hourly_block')!;
    expect(unknown.pkg).toBeNull();
    expect(unknown.notComparedReason).toBe('unknown_type');
    expect(unknown.sourceUrl).toBe('https://example.ee/hinnad');
  });

  it('a package missing its rate is not compared rather than priced as free', () => {
    const c = parseCatalog(raw([pkg({ rate_cents_kwh: null })]));
    expect(c.entries[0].notComparedReason).toBe('incomplete');
  });

  it('seasonal with an empty or broken month list is not compared (Android rule)', () => {
    const c = parseCatalog(raw([pkg({ id: 'x', type: 'seasonal', margin_cents_kwh: '1', spot_months: [] }), pkg({ id: 'y', type: 'seasonal', margin_cents_kwh: '1', spot_months: ['13'] })]));
    expect(c.entries.every((e) => e.notComparedReason === 'incomplete')).toBe(true);
  });

  it('carries the supplier stale flag for the "price as of" label', () => {
    expect(parseCatalog(raw([pkg({})], {}, true)).entries[0].supplierStale).toBe(true);
  });

  it('refuses a newer schema as a whole', () => {
    expect(() => parseCatalog(raw([pkg({})], { schema_version: '3' }))).toThrow(/schema_version/);
  });

  it('flags a catalogue older than 14 days', () => {
    const now = Date.parse('2026-10-29T12:00:00Z');
    expect(isCatalogOutdated('2026-10-20T04:00:00Z', now)).toBe(false);
    expect(isCatalogOutdated('2026-10-10T04:00:00Z', now)).toBe(true);
  });

  it('keeps prices exact — the literals are never floats', () => {
    const c = parseCatalog(raw([pkg({ rate_cents_kwh: '13.90' })]));
    const p = c.entries[0].pkg!;
    expect(p.type === 'fixed' && p.rateCentsPerKwh.toFixed(2)).toBe('13.90');
  });
});

function hourly(fromDate: string, toDate: string, kwh = '1'): MeterReading[] {
  const out: MeterReading[] = [];
  for (let t = startOfDayUtc(fromDate); t < startOfDayUtc(toDate); t += 3600) out.push({ start: t, minutes: 60, kwh: D(kwh) });
  return out;
}

const archive = { firstMonth: '2025-09', lastClosedMonth: '2026-09', lastDate: '2026-10-18' };

describe('period choice (spec §4.3)', () => {
  it('uses the last 12 full months and leaves the partial current month out', () => {
    const p = choosePeriod(hourly('2025-06-01', '2026-10-16'), archive);
    expect(typeof p).not.toBe('string');
    if (typeof p === 'string') return;
    expect(p.months).toHaveLength(12);
    expect(p.period).toEqual({ startDate: '2025-10-01', endDateExclusive: '2026-10-01' });
    expect(p.excludedTrailingMonth).toBe('2026-10');
  });

  it('a file starting mid-month starts with the next full month', () => {
    const p = choosePeriod(hourly('2026-03-17', '2026-07-01'), archive);
    if (typeof p === 'string') throw new Error(p);
    expect(p.months).toEqual(['2026-04', '2026-05', '2026-06']);
    expect(p.excludedTrailingMonth).toBeNull();
  });

  it('never runs past the last closed month of the price archive', () => {
    const p = choosePeriod(hourly('2026-01-01', '2026-10-01'), { ...archive, lastClosedMonth: '2026-08' });
    if (typeof p === 'string') throw new Error(p);
    expect(p.months[p.months.length - 1]).toBe('2026-08');
  });

  it('less than one full month falls back to whole days', () => {
    const p = choosePeriod(hourly('2026-09-10', '2026-09-20'), archive);
    if (typeof p === 'string') throw new Error(p);
    expect(p.partialDays).toBe(true);
    expect(p.period).toEqual({ startDate: '2026-09-10', endDateExclusive: '2026-09-20' });
  });

  it('a file older than the archive is refused', () => {
    expect(choosePeriod(hourly('2023-01-01', '2023-06-01'), archive)).toBe('too_old');
  });
});

describe('results view', () => {
  const readings = hourly('2026-08-01', '2026-10-01');
  const prices: PriceInterval[] = readings.map((r) => ({ start: r.start, minutes: 60, centsPerKwh: D('8') }));
  const choice = choosePeriod(readings, archive);
  if (typeof choice === 'string') throw new Error(choice);
  const comparison = buildComparison(readings, prices, choice);
  const catalog = parseCatalog(raw([
    pkg({ id: 'fix', name: 'Fix', rate_cents_kwh: '10', monthly_fee_cents: '0' }),
    pkg({ id: 'spot', name: 'Spot', type: 'spot', rate_cents_kwh: null, margin_cents_kwh: '1', monthly_fee_cents: '0', contract_months: null }),
    pkg({ id: 'new', name: 'New', type: 'future_type' }),
  ]));

  it('ranks, rounds money in the engine and lists not-compared packages', () => {
    const v = computeResults(comparison, catalog, null);
    expect(v.rows.map((r) => r.name)).toEqual(['Spot', 'Fix']);
    // 1464 h × 9 c × 1.24 = 16 338.24 c
    expect(v.rows[0].totalEuros).toBe('163.38');
    expect(v.rows[1].deltaEuros).toBe('18.15'); // 1464 h × 1 c × 1.24
    expect(v.notCompared.map((n) => n.name)).toEqual(['New']);
  });

  it('a manual current package is priced and compared', () => {
    const manual = manualPackage({ type: 'fixed', rate: '9,5', monthlyFeeEuros: '0' }, 'Mine');
    if (typeof manual === 'string') throw new Error(manual);
    const v = computeResults(comparison, catalog, { manual });
    expect(v.currentId).toBe(MANUAL_PACKAGE_ID);
    expect(v.rows.find((r) => r.isCurrent)!.isManual).toBe(true);
    expect(Number(v.savingEuros)).toBeGreaterThan(0);
  });

  it('manual input is validated', () => {
    expect(manualPackage({ type: 'fixed', rate: 'abc', monthlyFeeEuros: '' }, 'x')).toBe('number');
    expect(manualPackage({ type: 'fixed', rate: '0', monthlyFeeEuros: '' }, 'x')).toBe('rate');
    expect(manualPackage({ type: 'fixed', rate: '10', monthlyFeeEuros: '-1' }, 'x')).toBe('fee');
  });
});
