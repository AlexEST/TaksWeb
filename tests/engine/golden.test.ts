import { describe, expect, it } from 'vitest';
import { D, Money } from '../../src/engine/decimal';
import { period } from '../../src/engine/intervals';
import { buildPricedGrid, reduceToMonthlySums } from '../../src/engine/grid';
import { evaluateSlices, evaluateSums, rank } from '../../src/engine/cost';
import { goldenConsumption, goldenExpected, goldenPackages, goldenPrices } from './fixtures';

/**
 * The cross-platform contract (spec §5.4, §11.10): the TypeScript engine matches the values of
 * the independent Python reference to the cent — the same files the Kotlin engine must match.
 * The window 2025-09-15…2025-11-15 holds the market's 60→15-minute switch, the autumn DST change,
 * both resampling directions and (for `seasonal`) a season boundary at local midnight.
 */
const expected = goldenExpected();
const grid = buildPricedGrid(goldenConsumption(), goldenPrices(), period(expected.period_start, expected.period_end_exclusive));
const sums = reduceToMonthlySums(grid);
const packages = goldenPackages();

describe('golden dataset', () => {
  it('covers every package type of catalogue schema 2', () => {
    expect(new Set(packages.map((p) => p.type))).toEqual(new Set(['spot', 'fixed', 'day_night', 'mixed', 'seasonal']));
    expect(expected.packages.map((p) => p.id).sort()).toEqual(packages.map((p) => p.id).sort());
  });

  for (const route of ['per-slice', 'monthly-sums'] as const) {
    describe(route, () => {
      for (const pkg of packages) {
        const reference = expected.packages.find((p) => p.id === pkg.id)!;
        const result = route === 'per-slice' ? evaluateSlices(grid, pkg) : evaluateSums(grid, sums, pkg);

        it(`${pkg.name}: totals match to the cent`, () => {
          expect(Money.roundCents(result.totalInclVatCents).toString()).toBe(reference.total_incl_vat_cents);
          expect(Money.roundCents(result.totalExVatCents).toString()).toBe(reference.total_ex_vat_cents);
          expect(Money.centsToEuros(result.totalInclVatCents).toFixed(2)).toBe(reference.total_incl_vat_euros);
          expect(Money.centsToEuros(result.totalExVatCents).toFixed(2)).toBe(reference.total_ex_vat_euros);
        });

        it(`${pkg.name}: monthly breakdown matches to the cent`, () => {
          expect(result.months.map((m) => m.month)).toEqual(reference.months.map((m) => m.month));
          reference.months.forEach((ref, i) => {
            const m = result.months[i];
            expect(Money.roundCents(m.energyInclVatCents).toString()).toBe(Money.roundCents(D(ref.energy_incl_vat_cents)).toString());
            expect(Money.roundCents(m.energyExVatCents).toString()).toBe(Money.roundCents(D(ref.energy_ex_vat_cents)).toString());
            expect(Money.roundCents(m.feeInclVatCents).toString()).toBe(Money.roundCents(D(ref.fee_incl_vat_cents)).toString());
            expect(m.kwh.eq(D(ref.kwh))).toBe(true);
          });
        });
      }
    });
  }

  it('coverage and kWh match the reference', () => {
    expect(grid.coveragePercent.toFixed(4)).toBe(expected.coverage_percent);
    expect(grid.totalCoveredKwh.eq(D(expected.total_covered_kwh))).toBe(true);
    expect(grid.totalUncoveredKwh.eq(D(expected.total_uncovered_kwh))).toBe(true);
  });

  it('monthly-sum route equals the per-interval route exactly, not only to the cent', () => {
    for (const pkg of packages) {
      const a = evaluateSlices(grid, pkg);
      const b = evaluateSums(grid, sums, pkg);
      expect(b.totalInclVatCents.eq(a.totalInclVatCents)).toBe(true);
      expect(b.totalExVatCents.eq(a.totalExVatCents)).toBe(true);
      a.months.forEach((m, i) => {
        expect(b.months[i].energyInclVatCents.eq(m.energyInclVatCents)).toBe(true);
        expect(b.months[i].energyExVatCents.eq(m.energyExVatCents)).toBe(true);
      });
    }
  });

  it('ranks cheapest first and computes the delta versus the current package', () => {
    const ranked = rank(grid, packages, 'fixed');
    const totals = ranked.results.map((r) => r.totalInclVatCents);
    for (let i = 1; i < totals.length; i++) expect(totals[i].gte(totals[i - 1])).toBe(true);
    expect(ranked.cheapest!.packageId).toBe('spot-bare');
    expect(ranked.potentialSavingCents()!.gt(0)).toBe(true);
    expect(ranked.deltaVsCurrentCents(ranked.current!)).toBeNull();
    expect(ranked.deltaVsCurrentCents(ranked.cheapest!)!.lt(0)).toBe(true);
    const perMonth = ranked.deltaVsCurrentPerMonthCents(ranked.cheapest!)!;
    expect(Money.roundCents(perMonth.times(ranked.cheapest!.months.length)).toString())
      .toBe(Money.roundCents(ranked.deltaVsCurrentCents(ranked.cheapest!)!).toString());
  });
});
