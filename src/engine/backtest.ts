import type { Dec } from './decimal';
import { HUNDRED, Money, ZERO, dec, decInt, divScale } from './decimal';
import type { BacktestPeriod, MeterReading, PriceInterval } from './intervals';
import { endOf, period as makePeriod, periodEndUtc, periodStartUtc } from './intervals';
import type { MonthlySums, PricedGrid } from './grid';
import { buildPricedGrid, monthCoveragePercent, reduceToMonthlySums } from './grid';
import type { BacktestResult } from './cost';
import { COVERAGE_WARNING_THRESHOLD, RankedBacktest, averagePerMonthCents, monthTotalCents, rank, totalCents } from './cost';
import type { Catalog, CatalogEntry } from './catalog';
import type { PackageDef } from './packages';
import type { LocalDate, YearMonth } from './time';
import { addDays, addMonths, firstDayOf, formatDate, toLocal, yearMonthOf } from './time';

/** At most the last 12 full months (spec §2, §4.3). */
export const MAX_PERIOD_MONTHS = 12;

export type PeriodError = 'too_short' | 'too_old';

export interface PeriodChoice {
  period: BacktestPeriod;
  /** Calendar months of the period, ascending. */
  months: YearMonth[];
  /** True when the file holds less than one full month and whole days are used instead. */
  partialDays: boolean;
  /** The trailing partial month left out of the comparison — the page says so (spec §4.3). */
  excludedTrailingMonth: YearMonth | null;
}

/**
 * Period used for the comparison: the last full calendar months present in the file, at most 12,
 * and not past the last complete month of the price archive.
 *
 * A month counts as full when the file reaches from its first to its last local day; a partial
 * leading or trailing month is left out (the export usually ends a day or two before "today").
 * Gaps INSIDE the period stay inside and show up as coverage. A file shorter than one full month
 * falls back to the whole local days it covers, with the monthly fee pro-rated by days.
 */
export function choosePeriod(
  readings: readonly MeterReading[],
  archive: { firstMonth: YearMonth; lastClosedMonth: YearMonth | null; lastDate: LocalDate | null },
): PeriodChoice | PeriodError {
  if (readings.length === 0) return 'too_short';
  let firstStart = Infinity;
  let lastEnd = -Infinity;
  for (const r of readings) {
    if (r.start < firstStart) firstStart = r.start;
    const e = endOf(r);
    if (e > lastEnd) lastEnd = e;
  }

  const first = toLocal(firstStart);
  const last = toLocal(lastEnd);
  const startsAtMonth = first.day === 1 && first.hour === 0 && first.minute === 0;
  const endsAtMonth = last.day === 1 && last.hour === 0 && last.minute === 0;
  const firstFull = startsAtMonth ? yearMonthOf(first) : addMonths(yearMonthOf(first), 1);
  const lastFull = addMonths(yearMonthOf(last), -1);
  const excludedTrailingMonth = endsAtMonth ? null : yearMonthOf(last);

  if (lastFull < archive.firstMonth) return 'too_old';

  let lastMonth = lastFull;
  if (archive.lastClosedMonth && archive.lastClosedMonth < lastMonth) lastMonth = archive.lastClosedMonth;
  let startMonth = addMonths(lastMonth, -(MAX_PERIOD_MONTHS - 1));
  if (firstFull > startMonth) startMonth = firstFull;
  if (archive.firstMonth > startMonth) startMonth = archive.firstMonth;

  if (startMonth <= lastMonth) {
    const months: YearMonth[] = [];
    for (let m = startMonth; m <= lastMonth; m = addMonths(m, 1)) months.push(m);
    return {
      period: makePeriod(firstDayOf(startMonth), firstDayOf(addMonths(lastMonth, 1))),
      months,
      partialDays: false,
      excludedTrailingMonth: lastMonth === lastFull ? excludedTrailingMonth : null,
    };
  }

  // Less than one full month: whole local days inside the file.
  const startDate = first.hour === 0 && first.minute === 0
    ? formatDate(first.year, first.month, first.day)
    : addDays(formatDate(first.year, first.month, first.day), 1);
  let endDate = formatDate(last.year, last.month, last.day);
  if (archive.lastDate && addDays(archive.lastDate, 1) < endDate) endDate = addDays(archive.lastDate, 1);
  if (!(startDate < endDate)) return 'too_short';
  const months: YearMonth[] = [];
  for (let m = startDate.slice(0, 7); m <= addDays(endDate, -1).slice(0, 7); m = addMonths(m, 1)) months.push(m);
  return { period: makePeriod(startDate, endDate), months, partialDays: true, excludedTrailingMonth: null };
}

/** Summary shown before results (spec §6.2). Strings are plain decimals; the UI only formats. */
export interface ImportSummary {
  periodStart: LocalDate;
  periodEndExclusive: LocalDate;
  months: YearMonth[];
  partialDays: boolean;
  excludedTrailingMonth: YearMonth | null;
  totalKwh: string;
  intervalMinutes: number | null;
  coveragePercent: string;
  reliable: boolean;
  gapCount: number;
}

export interface Comparison {
  grid: PricedGrid;
  sums: MonthlySums[];
  choice: PeriodChoice;
}

/** Reads + prices → the grid every package is priced on, and its per-month sums (spec §5.3). */
export function buildComparison(
  readings: readonly MeterReading[],
  prices: readonly PriceInterval[],
  choice: PeriodChoice,
): Comparison {
  const grid = buildPricedGrid(readings, prices, choice.period);
  return { grid, sums: reduceToMonthlySums(grid), choice };
}

/** Coverage shown rounded DOWN to 0.1: 99.96% must not read as 100.0%. */
export function coverageForDisplay(percent: Dec): string {
  return percent.round(1, 0).toFixed(1);
}

export function importSummary(c: Comparison, intervalMinutes: number | null, gapCount: number): ImportSummary {
  // Total kWh of the file inside the period — priced or not.
  const total = c.grid.totalCoveredKwh.plus(c.grid.totalUncoveredKwh);
  return {
    periodStart: c.choice.period.startDate,
    periodEndExclusive: c.choice.period.endDateExclusive,
    months: c.choice.months,
    partialDays: c.choice.partialDays,
    excludedTrailingMonth: c.choice.excludedTrailingMonth,
    totalKwh: total.round(1, 1).toFixed(1),
    intervalMinutes,
    coveragePercent: coverageForDisplay(c.grid.coveragePercent),
    reliable: c.grid.coveragePercent.gte(COVERAGE_WARNING_THRESHOLD),
    gapCount,
  };
}

/** Readings inside the period, for the gap count of the summary. */
export function gapsInside(gaps: ReadonlyArray<{ start: number; end: number }>, p: BacktestPeriod): number {
  const from = periodStartUtc(p);
  const to = periodEndUtc(p);
  return gaps.filter((g) => g.end > from && g.start < to).length;
}

// ---------------------------------------------------------------------------------------------
// Current package entered by hand (spec §6.3)
// ---------------------------------------------------------------------------------------------

export const MANUAL_PACKAGE_ID = 'manual--current';

export interface ManualPackageInput {
  type: 'fixed' | 'spot' | 'day_night';
  /** c/kWh excl. VAT: the rate (fixed), the margin (spot) or the day rate (day/night). */
  rate: string;
  /** c/kWh excl. VAT, day/night only. */
  nightRate?: string;
  /** €/month excl. VAT. */
  monthlyFeeEuros: string;
}

export type ManualPackageError = 'number' | 'rate' | 'fee';

/** Normalises "12,5" → "12.5" and parses as a decimal; never through Number. */
export function parseUserDecimal(raw: string | undefined): Dec | null {
  const text = (raw ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (text === '') return null;
  return dec(text);
}

export function manualPackage(input: ManualPackageInput, name: string): PackageDef | ManualPackageError {
  const rate = parseUserDecimal(input.rate);
  const feeEuros = parseUserDecimal(input.monthlyFeeEuros || '0');
  if (rate == null || feeEuros == null) return 'number';
  if (feeEuros.lt(0)) return 'fee';
  const monthlyFeeCents = feeEuros.times(HUNDRED);
  const base = { id: MANUAL_PACKAGE_ID, name, monthlyFeeCents };
  switch (input.type) {
    case 'fixed':
      // Zero is an empty field, not free electricity (Android pk_err_rate).
      return rate.lte(0) ? 'rate' : { ...base, type: 'fixed', rateCentsPerKwh: rate };
    case 'spot':
      // A spot margin may legitimately be zero or even negative.
      return { ...base, type: 'spot', marginCentsPerKwh: rate };
    case 'day_night': {
      const night = parseUserDecimal(input.nightRate);
      if (night == null) return 'number';
      if (rate.lte(0) || night.lte(0)) return 'rate';
      return { ...base, type: 'day_night', dayRateCentsPerKwh: rate, nightRateCentsPerKwh: night };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Results view model — every money figure is rounded here, by the engine (spec §11.6).
// ---------------------------------------------------------------------------------------------

export interface ResultRow {
  id: string;
  rank: number;
  name: string;
  supplier: string | null;
  type: string;
  isCurrent: boolean;
  isManual: boolean;
  totalEuros: string;
  avgPerMonthEuros: string;
  /** Against the current package when one is set, otherwise against the cheapest. */
  deltaEuros: string | null;
  deltaBase: 'current' | 'cheapest';
  contractMonths: number | null;
  sourceUrl: string | null;
  fetchedAt: string | null;
  supplierStale: boolean;
  /** Bar length 0..1 relative to the most expensive row — geometry only, not money. */
  barRatio: number;
}

export interface BreakdownSeries {
  id: string;
  name: string;
  isCurrent: boolean;
  isWinner: boolean;
  /** Euros per month of the period; null when the month has no data. */
  values: Array<string | null>;
  /** Geometry only. */
  ratios: number[];
}

export interface ResultsView {
  months: YearMonth[];
  periodStart: LocalDate;
  periodEndExclusive: LocalDate;
  partialDays: boolean;
  coveragePercent: string;
  reliable: boolean;
  totalKwh: string;
  rows: ResultRow[];
  notCompared: Array<{ id: string; name: string; supplier: string; type: string; sourceUrl: string; reason: string }>;
  cheapestId: string | null;
  currentId: string | null;
  currentRank: number | null;
  cheapestTotalEuros: string | null;
  /** Current minus cheapest, ≥ 0; null without a current package. */
  savingEuros: string | null;
  savingPerMonthEuros: string | null;
  leadNegligible: boolean;
  savingNegligible: boolean;
  breakdown: { months: YearMonth[]; series: BreakdownSeries[]; maxEuros: string };
}

function euros(cents: Dec): string {
  return Money.centsToEuros(cents).toFixed(2);
}

function ratio(part: Dec, whole: Dec): number {
  if (whole.lte(0) || part.lte(0)) return 0;
  const r = Number(divScale(part, whole, 6).toFixed(6));
  return Math.min(1, Math.max(0, r));
}

export function computeResults(
  comparison: Comparison,
  catalog: Catalog,
  current: { catalogId: string } | { manual: PackageDef } | null,
): ResultsView {
  const { grid, sums } = comparison;
  const comparable = catalog.entries.filter((e) => e.pkg);
  const packages: PackageDef[] = comparable.map((e) => e.pkg!);
  let currentId: string | null = null;
  if (current && 'manual' in current) {
    packages.push(current.manual);
    currentId = current.manual.id;
  } else if (current && 'catalogId' in current && comparable.some((e) => e.id === current.catalogId)) {
    currentId = current.catalogId;
  }

  const ranked: RankedBacktest = rank(grid, packages, currentId, true, sums);
  const entryById = new Map<string, CatalogEntry>(comparable.map((e) => [e.id, e]));
  const pkgById = new Map(packages.map((p) => [p.id, p]));

  let maxTotal = ZERO;
  for (const r of ranked.results) if (totalCents(r).gt(maxTotal)) maxTotal = totalCents(r);

  const rows: ResultRow[] = ranked.results.map((r, i) => {
    const entry = entryById.get(r.packageId);
    const pkg = pkgById.get(r.packageId)!;
    const vsCurrent = ranked.current != null;
    const delta = vsCurrent ? ranked.deltaVsCurrentCents(r) : ranked.deltaVsCheapestCents(r);
    return {
      id: r.packageId,
      rank: i + 1,
      name: pkg.name,
      supplier: entry?.supplier ?? null,
      type: pkg.type,
      isCurrent: r.packageId === currentId,
      isManual: !entry,
      totalEuros: euros(totalCents(r)),
      avgPerMonthEuros: euros(averagePerMonthCents(r)),
      deltaEuros: delta == null ? null : euros(delta),
      deltaBase: vsCurrent ? 'current' : 'cheapest',
      contractMonths: entry?.contractMonths ?? null,
      sourceUrl: entry?.sourceUrl ?? null,
      fetchedAt: entry?.fetchedAt ?? null,
      supplierStale: entry?.supplierStale ?? false,
      barRatio: ratio(totalCents(r), maxTotal),
    };
  });

  const saving = ranked.potentialSavingCents();
  const months = grid.months.map((m) => m.month);

  return {
    months,
    periodStart: grid.period.startDate,
    periodEndExclusive: grid.period.endDateExclusive,
    partialDays: comparison.choice.partialDays,
    coveragePercent: coverageForDisplay(grid.coveragePercent),
    reliable: grid.coveragePercent.gte(COVERAGE_WARNING_THRESHOLD),
    totalKwh: grid.totalCoveredKwh.round(1, 1).toFixed(1),
    rows,
    notCompared: catalog.entries.filter((e) => !e.pkg).map((e) => ({
      id: e.id, name: e.name, supplier: e.supplier, type: e.type, sourceUrl: e.sourceUrl,
      reason: e.notComparedReason ?? 'incomplete',
    })),
    cheapestId: ranked.cheapest?.packageId ?? null,
    currentId: ranked.current?.packageId ?? null,
    currentRank: ranked.currentRank(),
    cheapestTotalEuros: ranked.cheapest ? euros(totalCents(ranked.cheapest)) : null,
    savingEuros: saving == null ? null : euros(saving),
    savingPerMonthEuros: saving == null || months.length === 0
      ? null
      : euros(divScale(saving, decInt(months.length), 12)),
    leadNegligible: ranked.isLeadNegligible(),
    savingNegligible: ranked.isSavingNegligible(),
    breakdown: breakdown(ranked, grid, (id) => pkgById.get(id)?.name ?? id),
  };
}

/** Monthly breakdown for the top 3 plus the current package (spec §6.3). */
function breakdown(ranked: RankedBacktest, grid: PricedGrid, nameOf: (id: string) => string): ResultsView['breakdown'] {
  const picked: BacktestResult[] = ranked.results.slice(0, 3);
  if (ranked.current && !picked.includes(ranked.current)) picked.push(ranked.current);
  const coverageByMonth = new Map(grid.months.map((m) => [m.month, monthCoveragePercent(m)]));
  let max = ZERO;
  for (const r of picked) for (const m of r.months) {
    const t = monthTotalCents(m);
    if (t.gt(max)) max = t;
  }
  return {
    months: grid.months.map((m) => m.month),
    maxEuros: euros(max),
    series: picked.map((r) => ({
      id: r.packageId,
      name: nameOf(r.packageId),
      isCurrent: r.packageId === ranked.currentPackageId,
      isWinner: r === ranked.cheapest,
      values: r.months.map((m) => (coverageByMonth.get(m.month)?.gt(0) ? euros(monthTotalCents(m)) : null)),
      ratios: r.months.map((m) => ratio(monthTotalCents(m), max)),
    })),
  };
}

/** Rows for the analytics bucket of `csv_ok` (spec §9). */
export function monthsBucket(monthCount: number): '1-3' | '4-6' | '7-12' {
  if (monthCount <= 3) return '1-3';
  if (monthCount <= 6) return '4-6';
  return '7-12';
}
