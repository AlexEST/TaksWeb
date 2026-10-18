import { describe, expect, it } from 'vitest';
import { D, Money } from '../../src/engine/decimal';
import type { MeterReading, PriceInterval } from '../../src/engine/intervals';
import { period } from '../../src/engine/intervals';
import { buildPricedGrid, reduceToMonthlySums } from '../../src/engine/grid';
import { evaluateSlices, evaluateSums, isReliable, rank } from '../../src/engine/cost';
import type { PackageDef } from '../../src/engine/packages';
import { unitPriceCentsPerKwh } from '../../src/engine/packages';
import { easterSunday, isDayTariff } from '../../src/engine/calendar';
import { localToUtcCandidates, startOfDayUtc, tallinnOffset, toLocal } from '../../src/engine/time';
import { vatMultiplierOn } from '../../src/engine/vat';

const iso = (s: string) => Date.parse(s) / 1000;

/** Hourly (or [minutes]) readings with a constant kWh value over [from, to). */
function readings(from: number, to: number, minutes: number, kwh: string): MeterReading[] {
  const out: MeterReading[] = [];
  for (let t = from; t < to; t += minutes * 60) out.push({ start: t, minutes, kwh: D(kwh) });
  return out;
}

function prices(from: number, to: number, minutes: number, cents: string | ((t: number) => string)): PriceInterval[] {
  const out: PriceInterval[] = [];
  for (let t = from; t < to; t += minutes * 60) out.push({ start: t, minutes, centsPerKwh: D(typeof cents === 'string' ? cents : cents(t)) });
  return out;
}

const fixed = (rate: string, fee = 0): PackageDef => ({ id: 'fixed', name: 'Fixed', type: 'fixed', monthlyFeeCents: D(fee), rateCentsPerKwh: D(rate) });
const spot = (margin: string, fee = 0): PackageDef => ({ id: 'spot', name: 'Spot', type: 'spot', monthlyFeeCents: D(fee), marginCentsPerKwh: D(margin) });

describe('Tallinn time zone', () => {
  it('matches the platform time-zone database hour by hour over 2024–2027', () => {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Tallinn', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    for (let t = iso('2024-01-01T00:00:00Z'); t < iso('2028-01-01T00:00:00Z'); t += 3600 * 7) {
      const parts = Object.fromEntries(fmt.formatToParts(new Date(t * 1000)).map((p) => [p.type, p.value]));
      const l = toLocal(t);
      expect([l.year, l.month, l.day, l.hour]).toEqual([+parts.year, +parts.month, +parts.day, +parts.hour]);
    }
  });

  it('October duplicate hour has two instants, March gap none', () => {
    expect(localToUtcCandidates(2025, 10, 26, 3, 0)).toEqual([iso('2025-10-26T00:00:00Z'), iso('2025-10-26T01:00:00Z')]);
    expect(localToUtcCandidates(2025, 3, 30, 3, 0)).toEqual([]);
    expect(tallinnOffset(iso('2025-07-01T00:00:00Z'))).toBe(3 * 3600);
  });
});

describe('DST (Android DstTest)', () => {
  it('October DST day has 25 hours and every one is priced', () => {
    const p = period('2025-10-26', '2025-10-27');
    const from = startOfDayUtc('2025-10-26');
    const to = startOfDayUtc('2025-10-27');
    expect((to - from) / 3600).toBe(25);
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 60, '10'), p);
    expect(grid.slices).toHaveLength(25);
    expect(grid.coveragePercent.toFixed(4)).toBe('100.0000');
  });

  it('March DST day has 23 hours', () => {
    const from = startOfDayUtc('2025-03-30');
    const to = startOfDayUtc('2025-03-31');
    expect((to - from) / 3600).toBe(23);
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 60, '10'), period('2025-03-30', '2025-03-31'));
    expect(grid.slices).toHaveLength(23);
    expect(grid.months[0].periodMinutes).toBe(23 * 60);
  });

  it('a full DST month still counts as exactly one month of fee', () => {
    const from = startOfDayUtc('2025-10-01');
    const to = startOfDayUtc('2025-11-01');
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 60, '10'), period('2025-10-01', '2025-11-01'));
    expect(grid.months[0].feeMonths.eq(1)).toBe(true);
    expect(grid.months[0].periodMinutes).toBe(31 * 24 * 60 + 60);
  });
});

describe('VAT boundary 2025-06-30 → 2025-07-01 (Android VatBoundaryTest)', () => {
  it('table returns the rate in force on each date', () => {
    expect(vatMultiplierOn('2023-12-31').toString()).toBe('1.2');
    expect(vatMultiplierOn('2024-01-01').toString()).toBe('1.22');
    expect(vatMultiplierOn('2025-06-30').toString()).toBe('1.22');
    expect(vatMultiplierOn('2025-07-01').toString()).toBe('1.24');
  });

  it('energy and fee use the VAT of their own month inside one period', () => {
    const from = startOfDayUtc('2025-06-30');
    const to = startOfDayUtc('2025-07-02');
    const p = period('2025-06-30', '2025-07-02');
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 60, '10'), p);
    const r = evaluateSlices(grid, fixed('10', 3000));
    const [june, july] = r.months;
    expect(june.energyExVatCents.toString()).toBe('240'); // 24 h × 1 kWh × 10 c
    expect(june.energyInclVatCents.eq(D('240').times('1.22'))).toBe(true);
    expect(july.energyInclVatCents.eq(D('240').times('1.24'))).toBe(true);
    // Fee pro-rated by days: 1/30 of June, 1/31 of July.
    expect(june.feeExVatCents.toString()).toBe('99.999999999'); // 3000 × 0.033333333333 (scale 12, as Kotlin)
    expect(july.feeInclVatCents.eq(july.feeExVatCents.times('1.24'))).toBe(true);
  });
});

describe('resampling (Android ResamplingTest)', () => {
  const from = iso('2025-11-03T10:00:00Z');
  const to = from + 3600;
  const p = period('2025-11-03', '2025-11-04');

  it('hourly consumption against 15-minute prices splits kWh equally', () => {
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 15, (t) => String((t - from) / 900 + 1)), p);
    expect(grid.slices.map((s) => s.kwh.toString())).toEqual(['0.25', '0.25', '0.25', '0.25']);
    // 0.25 × (1 + 2 + 3 + 4) = 2.5 c
    expect(evaluateSlices(grid, spot('0')).months[0].energyExVatCents.toString()).toBe('2.5');
  });

  it('15-minute consumption against an hourly price uses that hour price', () => {
    const grid = buildPricedGrid(readings(from, to, 15, '0.25'), prices(from, to, 60, '8'), p);
    expect(grid.slices).toHaveLength(4);
    expect(evaluateSlices(grid, spot('0')).months[0].energyExVatCents.toString()).toBe('8');
  });

  it('negative spot prices flow through unchanged', () => {
    const grid = buildPricedGrid(readings(from, to, 60, '2'), prices(from, to, 60, '-1.5'), p);
    expect(evaluateSlices(grid, spot('0.5')).months[0].energyExVatCents.toString()).toBe('-2');
  });
});

describe('coverage (Android CoverageTest)', () => {
  it('a month without prices reports 0% coverage and counts uncovered kWh', () => {
    const from = startOfDayUtc('2025-09-01');
    const mid = startOfDayUtc('2025-10-01');
    const to = startOfDayUtc('2025-11-01');
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, mid, 60, '5'), period('2025-09-01', '2025-11-01'));
    const [sep, oct] = grid.months;
    expect(sep.coveredMinutes).toBe(sep.periodMinutes);
    expect(oct.coveredMinutes).toBe(0);
    expect(oct.uncoveredKwh.toString()).toBe(String(31 * 24 + 1));
    const r = evaluateSlices(grid, fixed('10', 100));
    expect(isReliable(r)).toBe(false);
    // The fee is still charged for the uncovered month — the monthly delta handles comparability.
    expect(r.months[1].feeExVatCents.eq(100)).toBe(true);
  });

  it('a fully covered period is reliable (100%)', () => {
    const from = startOfDayUtc('2025-09-01');
    const to = startOfDayUtc('2025-10-01');
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 60, '5'), period('2025-09-01', '2025-10-01'));
    expect(grid.coveragePercent.toFixed(4)).toBe('100.0000');
  });

  it('a reading straddling the period edge is clipped proportionally', () => {
    const start = startOfDayUtc('2025-09-02') - 30 * 60;
    const grid = buildPricedGrid([{ start, minutes: 60, kwh: D('1') }], prices(start - 3600, start + 7200, 60, '10'), period('2025-09-02', '2025-09-03'));
    expect(grid.totalCoveredKwh.toString()).toBe('0.5');
  });

  it('an empty dataset yields zero cost and zero coverage', () => {
    const grid = buildPricedGrid([], [], period('2025-09-01', '2025-10-01'));
    expect(grid.coveragePercent.eq(0)).toBe(true);
    expect(evaluateSlices(grid, fixed('10')).totalInclVatCents.eq(0)).toBe(true);
  });
});

describe('day/night window and holidays (Android DayNightTest)', () => {
  const at = (s: string) => toLocal(iso(s));
  it('weekday day window is 07:00–22:00 local', () => {
    expect(isDayTariff(at('2025-11-03T04:59:00Z'))).toBe(false); // Mon 06:59 local
    expect(isDayTariff(at('2025-11-03T05:00:00Z'))).toBe(true); // Mon 07:00
    expect(isDayTariff(at('2025-11-03T19:59:00Z'))).toBe(true); // Mon 21:59
    expect(isDayTariff(at('2025-11-03T20:00:00Z'))).toBe(false); // Mon 22:00
  });
  it('weekends and public holidays are night around the clock', () => {
    expect(isDayTariff(at('2025-11-08T10:00:00Z'))).toBe(false); // Saturday
    expect(isDayTariff(at('2025-12-24T10:00:00Z'))).toBe(false); // jõululaupäev, Wednesday
    expect(isDayTariff(at('2025-04-18T10:00:00Z'))).toBe(false); // suur reede
  });
  it('Easter matches known dates', () => {
    expect(easterSunday(2024)).toBe('2024-03-31');
    expect(easterSunday(2025)).toBe('2025-04-20');
    expect(easterSunday(2026)).toBe('2026-04-05');
  });
});

describe('schema 2 types (new on the web)', () => {
  const winter = toLocal(iso('2026-01-15T10:00:00Z'));
  const mixed = (share: string): PackageDef => ({
    id: 'm', name: 'Paindlik Klõps', type: 'mixed', monthlyFeeCents: D(154), rateCentsPerKwh: D('13.367'), marginCentsPerKwh: D('0.446'), fixedShare: D(share),
  });

  it('mixed with share 0.5 follows the catalogue formula', () => {
    // 0.5 × 13.367 + 0.5 × (10 + 0.446) = 11.9065
    expect(unitPriceCentsPerKwh(mixed('0.5'), winter, D('10')).toString()).toBe('11.9065');
    expect(unitPriceCentsPerKwh(mixed('0.5'), winter, D('-5')).toString()).toBe('4.4065');
  });

  it('mixed shares outside 0..1 are clamped', () => {
    expect(unitPriceCentsPerKwh(mixed('2'), winter, D('10')).eq('13.367')).toBe(true);
    expect(unitPriceCentsPerKwh(mixed('-1'), winter, D('10')).eq('10.446')).toBe(true);
  });

  it('seasonal switches at local midnight, not at UTC midnight', () => {
    const pkg: PackageDef = {
      id: 's', name: 'Hooajakindel', type: 'seasonal', monthlyFeeCents: D(0), rateCentsPerKwh: D('12'), marginCentsPerKwh: D('0.9'), spotMonths: new Set([4, 5, 6, 7, 8, 9]),
    };
    // 2025-09-30 21:00 UTC is 2025-10-01 00:00 in Tallinn: October → fixed rate.
    const from = iso('2025-09-30T20:00:00Z');
    const to = iso('2025-09-30T22:00:00Z');
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 60, '5'), period('2025-09-30', '2025-10-02'));
    expect(grid.slices.map((s) => s.month)).toEqual(['2025-09', '2025-10']);
    const r = evaluateSlices(grid, pkg);
    expect(r.months[0].energyExVatCents.toString()).toBe('5.9'); // September hour: spot 5 + 0.9
    expect(r.months[1].energyExVatCents.toString()).toBe('12'); // October hour: fixed 12
    expect(evaluateSums(grid, reduceToMonthlySums(grid), pkg).totalInclVatCents.eq(r.totalInclVatCents)).toBe(true);
  });
});

describe('ranking helpers', () => {
  it('negligible lead under 1%', () => {
    const from = startOfDayUtc('2025-09-01');
    const to = startOfDayUtc('2025-10-01');
    const grid = buildPricedGrid(readings(from, to, 60, '1'), prices(from, to, 60, '10'), period('2025-09-01', '2025-10-01'));
    const ranked = rank(grid, [fixed('10.05'), spot('0')], 'fixed');
    expect(ranked.cheapest!.packageId).toBe('spot');
    expect(ranked.isLeadNegligible()).toBe(true);
    expect(Money.centsToEuros(ranked.potentialSavingCents()!).toFixed(2)).toBe('0.45');
  });
});
