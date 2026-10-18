import type { Dec } from './decimal';
import { HUNDRED, ONE, WORKING_SCALE, ZERO, decInt, divScale } from './decimal';
import type { BacktestPeriod } from './intervals';
import type { MonthlySums, PricedGrid } from './grid';
import { monthCoveragePercent, reduceToMonthlySums } from './grid';
import type { PackageDef } from './packages';
import { effectiveShare, unitPriceCentsPerKwh } from './packages';
import type { YearMonth } from './time';

/** Cost of a package in one calendar month. All values in cents. */
export interface MonthCost {
  month: YearMonth;
  energyExVatCents: Dec;
  energyInclVatCents: Dec;
  feeExVatCents: Dec;
  feeInclVatCents: Dec;
  kwh: Dec;
  coveragePercent: Dec;
}

export function monthTotalCents(m: MonthCost, withVat = true): Dec {
  return withVat ? m.energyInclVatCents.plus(m.feeInclVatCents) : m.energyExVatCents.plus(m.feeExVatCents);
}

/** Backtest of one package over the grid (Android BacktestResult). */
export interface BacktestResult {
  packageId: string;
  period: BacktestPeriod;
  months: MonthCost[];
  coveragePercent: Dec;
  uncoveredKwh: Dec;
  totalExVatCents: Dec;
  totalInclVatCents: Dec;
  totalKwh: Dec;
}

/** Below this coverage the UI shows a warning badge instead of a bare figure (Android §6.1). */
export const COVERAGE_WARNING_THRESHOLD = '95';

/**
 * Below this percentage a lead is not treated as meaningful (Android NEGLIGIBLE_DIFFERENCE_PERCENT):
 * two spot packages measured 0.3% apart over a year swap places on any price-list edit.
 */
export const NEGLIGIBLE_DIFFERENCE_PERCENT = '1';

export function totalCents(r: BacktestResult, withVat = true): Dec {
  return withVat ? r.totalInclVatCents : r.totalExVatCents;
}

export function isReliable(r: BacktestResult): boolean {
  return r.coveragePercent.gte(COVERAGE_WARNING_THRESHOLD);
}

/** Average cost per month of the period — the "€/month" column. */
export function averagePerMonthCents(r: BacktestResult, withVat = true): Dec {
  if (r.months.length === 0) return ZERO;
  return divScale(totalCents(r, withVat), decInt(r.months.length), WORKING_SCALE);
}

function assemble(
  grid: PricedGrid,
  pkg: PackageDef,
  energyEx: Map<YearMonth, Dec>,
  energyIncl: Map<YearMonth, Dec>,
): BacktestResult {
  const months: MonthCost[] = grid.months.map((coverage) => {
    const feeEx = pkg.monthlyFeeCents.times(coverage.feeMonths);
    return {
      month: coverage.month,
      energyExVatCents: energyEx.get(coverage.month) ?? ZERO,
      energyInclVatCents: energyIncl.get(coverage.month) ?? ZERO,
      feeExVatCents: feeEx,
      feeInclVatCents: feeEx.times(coverage.vatMultiplier),
      kwh: coverage.coveredKwh,
      coveragePercent: monthCoveragePercent(coverage),
    };
  });
  let ex = ZERO;
  let incl = ZERO;
  let kwh = ZERO;
  for (const m of months) {
    ex = ex.plus(m.energyExVatCents).plus(m.feeExVatCents);
    incl = incl.plus(m.energyInclVatCents).plus(m.feeInclVatCents);
    kwh = kwh.plus(m.kwh);
  }
  return {
    packageId: pkg.id,
    period: grid.period,
    months,
    coveragePercent: grid.coveragePercent,
    uncoveredKwh: grid.totalUncoveredKwh,
    totalExVatCents: ex,
    totalInclVatCents: incl,
    totalKwh: kwh,
  };
}

/**
 * Per-slice route — a direct port of Android CostEngine.evaluate:
 *   energy = Σ kWh × unitPrice, fee = monthly fee × month share, both × (1 + VAT of that date).
 * Kept as the reference the fast route is tested against.
 */
export function evaluateSlices(grid: PricedGrid, pkg: PackageDef): BacktestResult {
  const energyEx = new Map<YearMonth, Dec>();
  const energyIncl = new Map<YearMonth, Dec>();
  for (const s of grid.slices) {
    const cost = s.kwh.times(unitPriceCentsPerKwh(pkg, s.local, s.spotCentsPerKwh));
    energyEx.set(s.month, (energyEx.get(s.month) ?? ZERO).plus(cost));
    energyIncl.set(s.month, (energyIncl.get(s.month) ?? ZERO).plus(cost.times(s.vatMultiplier)));
  }
  return assemble(grid, pkg, energyEx, energyIncl);
}

/** Energy cost ex VAT of one monthly-sums bucket — the linear form of [unitPriceCentsPerKwh]. */
function energyFromSums(pkg: PackageDef, s: MonthlySums): Dec {
  switch (pkg.type) {
    case 'fixed':
      return pkg.rateCentsPerKwh.times(s.kwh);
    case 'day_night':
      return pkg.dayRateCentsPerKwh.times(s.kwhDay).plus(pkg.nightRateCentsPerKwh.times(s.kwhNight));
    case 'spot':
      return s.kwhSpotCents.plus(pkg.marginCentsPerKwh.times(s.kwh));
    case 'mixed': {
      const share = effectiveShare(pkg);
      const spotPart = s.kwhSpotCents.plus(pkg.marginCentsPerKwh.times(s.kwh));
      return share.times(pkg.rateCentsPerKwh).times(s.kwh).plus(ONE.minus(share).times(spotPart));
    }
    case 'seasonal': {
      const month = parseInt(s.month.slice(5, 7), 10);
      return pkg.spotMonths.has(month)
        ? s.kwhSpotCents.plus(pkg.marginCentsPerKwh.times(s.kwh))
        : pkg.rateCentsPerKwh.times(s.kwh);
    }
  }
}

/** Fast route (spec §5.3): the same result from per-month sums. */
export function evaluateSums(grid: PricedGrid, sums: readonly MonthlySums[], pkg: PackageDef): BacktestResult {
  const energyEx = new Map<YearMonth, Dec>();
  const energyIncl = new Map<YearMonth, Dec>();
  for (const s of sums) {
    const cost = energyFromSums(pkg, s);
    energyEx.set(s.month, (energyEx.get(s.month) ?? ZERO).plus(cost));
    energyIncl.set(s.month, (energyIncl.get(s.month) ?? ZERO).plus(cost.times(s.vatMultiplier)));
  }
  return assemble(grid, pkg, energyEx, energyIncl);
}

export interface MonthDelta {
  month: YearMonth;
  /** null — the month is not comparable: one side has no data in it. */
  deltaCents: Dec | null;
}

/**
 * Ranking with differences against the current package (Android RankedBacktest). Sorted by the
 * total incl. VAT; ties keep catalogue order (Array.prototype.sort is stable).
 */
export class RankedBacktest {
  readonly current: BacktestResult | null;
  readonly cheapest: BacktestResult | null;

  constructor(
    readonly results: BacktestResult[],
    readonly currentPackageId: string | null,
    readonly withVat = true,
  ) {
    this.current = results.find((r) => r.packageId === currentPackageId) ?? null;
    this.cheapest = results[0] ?? null;
  }

  /** Negative — cheaper than the current package. null for the current package itself. */
  deltaVsCurrentCents(r: BacktestResult): Dec | null {
    const base = this.current;
    if (!base || base.packageId === r.packageId) return null;
    return totalCents(r, this.withVat).minus(totalCents(base, this.withVat));
  }

  deltaVsCurrentPerMonthCents(r: BacktestResult): Dec | null {
    const delta = this.deltaVsCurrentCents(r);
    if (delta == null || r.months.length === 0) return null;
    return divScale(delta, decInt(r.months.length), WORKING_SCALE);
  }

  /** Difference against the cheapest package; zero for the cheapest itself. */
  deltaVsCheapestCents(r: BacktestResult): Dec | null {
    const best = this.cheapest;
    if (!best) return null;
    return totalCents(r, this.withVat).minus(totalCents(best, this.withVat));
  }

  /** Month-by-month difference with the current package; null months are not comparable. */
  monthlyDeltaCents(r: BacktestResult): MonthDelta[] | null {
    const base = this.current;
    if (!base || base.packageId === r.packageId) return null;
    const byMonth = new Map(base.months.map((m) => [m.month, m]));
    return r.months.map((m) => {
      const mine = byMonth.get(m.month);
      const comparable = mine != null && mine.coveragePercent.gt(0) && m.coveragePercent.gt(0);
      return {
        month: m.month,
        deltaCents: comparable
          ? monthTotalCents(m, this.withVat).minus(monthTotalCents(mine!, this.withVat))
          : null,
      };
    });
  }

  /** How much switching to the cheapest package would have saved. Zero or more. */
  potentialSavingCents(): Dec | null {
    const base = this.current;
    const best = this.cheapest;
    if (!base || !best) return null;
    const diff = totalCents(base, this.withVat).minus(totalCents(best, this.withVat));
    return diff.gt(0) ? diff : ZERO;
  }

  leadOverRunnerUpPercent(): Dec | null {
    const best = this.results[0];
    const second = this.results[1];
    if (!best || !second) return null;
    return percentOf(totalCents(second, this.withVat).minus(totalCents(best, this.withVat)), totalCents(best, this.withVat));
  }

  savingPercent(): Dec | null {
    const base = this.current;
    const saving = this.potentialSavingCents();
    if (!base || saving == null) return null;
    return percentOf(saving, totalCents(base, this.withVat));
  }

  isLeadNegligible(): boolean {
    const lead = this.leadOverRunnerUpPercent();
    return lead != null && lead.lt(NEGLIGIBLE_DIFFERENCE_PERCENT);
  }

  isSavingNegligible(): boolean {
    const saving = this.savingPercent();
    return saving != null && saving.lt(NEGLIGIBLE_DIFFERENCE_PERCENT);
  }

  /** 1-based place of the current package, or null. */
  currentRank(): number | null {
    const i = this.results.findIndex((r) => r.packageId === this.currentPackageId);
    return i < 0 ? null : i + 1;
  }
}

function percentOf(part: Dec, whole: Dec): Dec | null {
  if (whole.lte(0)) return null;
  return divScale(part.times(HUNDRED), whole, 4);
}

/**
 * Prices every package over one grid and ranks them (Android CostEngine.rank), using the fast
 * monthly-sums route.
 */
export function rank(
  grid: PricedGrid,
  packages: readonly PackageDef[],
  currentPackageId: string | null = null,
  withVat = true,
  sums: readonly MonthlySums[] = reduceToMonthlySums(grid),
): RankedBacktest {
  const results = packages.map((p) => evaluateSums(grid, sums, p));
  results.sort((a, b) => totalCents(a, withVat).cmp(totalCents(b, withVat)));
  return new RankedBacktest(results, currentPackageId, withVat);
}
