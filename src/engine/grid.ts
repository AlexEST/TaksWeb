import type { Dec } from './decimal';
import { HUNDRED, WORKING_SCALE, ZERO, decInt, divScale } from './decimal';
import type { BacktestPeriod, MeterReading, PriceInterval } from './intervals';
import { endOf, periodEndUtc, periodStartUtc } from './intervals';
import { isDayTariff } from './calendar';
import type { LocalDate, LocalDateTime, YearMonth } from './time';
import {
  addDays, addMonths, daysBetween, firstDayOf, lengthOfMonth, localDateOf, startOfDayUtc, toLocal,
  yearMonthOf, yearMonthOfDate,
} from './time';
import { vatMultiplierOn } from './vat';

/**
 * A piece of consumption covered by exactly one price. Local time, month and VAT multiplier are
 * computed once while the grid is built (Android PricedSlice).
 */
export interface PricedSlice {
  start: number;
  minutes: number;
  kwh: Dec;
  spotCentsPerKwh: Dec;
  local: LocalDateTime;
  month: YearMonth;
  vatMultiplier: Dec;
}

/** Coverage and fee share of one calendar month (Android MonthCoverage). */
export interface MonthCoverage {
  month: YearMonth;
  /** Minutes of the period where there is BOTH consumption AND a price. */
  coveredMinutes: number;
  /** All minutes of the month that fall inside the period. */
  periodMinutes: number;
  coveredKwh: Dec;
  /** Consumption without a price — not priced, but counted (Android spec §6.1). */
  uncoveredKwh: Dec;
  /** Share of the month inside the period, in DAYS: a full month = 1. Multiplies the fee. */
  feeMonths: Dec;
  /** VAT multiplier for the fee — by the first date of the month inside the period. */
  vatMultiplier: Dec;
}

export function monthCoveragePercent(m: MonthCoverage): Dec {
  if (m.periodMinutes === 0) return ZERO;
  return divScale(decInt(m.coveredMinutes).times(HUNDRED), decInt(m.periodMinutes), 4);
}

/**
 * Consumption cut along price boundaries (Android PricedGrid, spec §5.1).
 *
 * Built ONCE and used for EVERY package: fixed and day/night are priced only over intervals that
 * also have a spot price, so every package covers the same consumption and the same coverage %.
 * Resampling is plain interval intersection — 15-minute consumption inside an hourly price takes
 * that hour's price; hourly consumption against 15-minute prices splits into four equal quarters.
 */
export interface PricedGrid {
  period: BacktestPeriod;
  slices: PricedSlice[];
  months: MonthCoverage[];
  totalCoveredKwh: Dec;
  totalUncoveredKwh: Dec;
  coveragePercent: Dec;
}

/**
 * Builds the grid. Readings and prices may come in any order and with any step; gaps are NOT
 * interpolated — they land in uncovered and show up in coveragePercent (spec §11.7).
 */
export function buildPricedGrid(
  readings: readonly MeterReading[],
  prices: readonly PriceInterval[],
  p: BacktestPeriod,
): PricedGrid {
  const periodStart = periodStartUtc(p);
  const periodEnd = periodEndUtc(p);

  const sortedPrices = prices.filter((x) => endOf(x) > periodStart && x.start < periodEnd)
    .sort((a, b) => a.start - b.start);
  const sortedReadings = readings.filter((x) => endOf(x) > periodStart && x.start < periodEnd)
    .sort((a, b) => a.start - b.start);

  const slices: PricedSlice[] = [];
  const coveredMinutesByMonth = new Map<YearMonth, number>();
  const coveredKwhByMonth = new Map<YearMonth, Dec>();
  const uncoveredKwhByMonth = new Map<YearMonth, Dec>();
  const vatByDate = new Map<LocalDate, Dec>();

  let priceCursor = 0;
  for (const reading of sortedReadings) {
    // A reading may stick out of the period — take the proportional share of its kWh.
    const clipped = clipTo(reading, periodStart, periodEnd);
    if (!clipped) continue;
    const clippedEnd = endOf(clipped);

    // The cursor never moves back: both lists are sorted, so the whole pass is O(n + m).
    while (priceCursor < sortedPrices.length && endOf(sortedPrices[priceCursor]) <= clipped.start) {
      priceCursor++;
    }

    let coveredForReading = 0;
    for (let i = priceCursor; i < sortedPrices.length && sortedPrices[i].start < clippedEnd; i++) {
      const price = sortedPrices[i];
      const sliceStart = Math.max(clipped.start, price.start);
      const sliceEnd = Math.min(clippedEnd, endOf(price));
      if (sliceStart >= sliceEnd) continue;
      const minutes = (sliceEnd - sliceStart) / 60;

      const local = toLocal(sliceStart);
      const month = yearMonthOf(local);
      const date = localDateOf(local);
      let vat = vatByDate.get(date);
      if (!vat) {
        vat = vatMultiplierOn(date);
        vatByDate.set(date, vat);
      }
      const kwh = portionKwh(clipped, minutes);

      slices.push({
        start: sliceStart,
        minutes,
        kwh,
        spotCentsPerKwh: price.centsPerKwh,
        local,
        month,
        vatMultiplier: vat,
      });
      coveredForReading += minutes;
      coveredMinutesByMonth.set(month, (coveredMinutesByMonth.get(month) ?? 0) + minutes);
      coveredKwhByMonth.set(month, (coveredKwhByMonth.get(month) ?? ZERO).plus(kwh));
    }

    const uncoveredMinutes = clipped.minutes - coveredForReading;
    if (uncoveredMinutes > 0) {
      const month = yearMonthOf(toLocal(clipped.start));
      uncoveredKwhByMonth.set(
        month,
        (uncoveredKwhByMonth.get(month) ?? ZERO).plus(portionKwh(clipped, uncoveredMinutes)),
      );
    }
  }

  const months: MonthCoverage[] = monthsOf(p).map((span) => ({
    month: span.month,
    coveredMinutes: coveredMinutesByMonth.get(span.month) ?? 0,
    periodMinutes: span.minutes,
    coveredKwh: coveredKwhByMonth.get(span.month) ?? ZERO,
    uncoveredKwh: uncoveredKwhByMonth.get(span.month) ?? ZERO,
    feeMonths: span.feeMonths,
    vatMultiplier: vatMultiplierOn(span.firstCoveredDate),
  }));

  let coveredMinutes = 0;
  let periodMinutes = 0;
  let totalCoveredKwh = ZERO;
  let totalUncoveredKwh = ZERO;
  for (const m of months) {
    coveredMinutes += m.coveredMinutes;
    periodMinutes += m.periodMinutes;
    totalCoveredKwh = totalCoveredKwh.plus(m.coveredKwh);
    totalUncoveredKwh = totalUncoveredKwh.plus(m.uncoveredKwh);
  }

  return {
    period: p,
    slices,
    months,
    totalCoveredKwh,
    totalUncoveredKwh,
    coveragePercent: periodMinutes === 0
      ? ZERO
      : divScale(decInt(coveredMinutes).times(HUNDRED), decInt(periodMinutes), 4),
  };
}

function clipTo(r: MeterReading, from: number, to: number): MeterReading | null {
  const start = Math.max(r.start, from);
  const end = Math.min(endOf(r), to);
  if (start >= end) return null;
  const minutes = (end - start) / 60;
  if (minutes === r.minutes) return r;
  return { start, minutes, kwh: portionKwh(r, minutes) };
}

/**
 * kWh falling on [minutes] of the reading. A whole interval is returned without division — faster,
 * and no rounding error in the most common case (price and reading aligned).
 */
function portionKwh(r: MeterReading, minutes: number): Dec {
  if (minutes === r.minutes) return r.kwh;
  return divScale(r.kwh.times(minutes), decInt(r.minutes), WORKING_SCALE);
}

interface MonthSpan {
  month: YearMonth;
  minutes: number;
  feeMonths: Dec;
  firstCoveredDate: LocalDate;
}

/**
 * Calendar months touched by the period with each one's share. The share is counted in DAYS,
 * not minutes: March and October have an hour less/more, and a full March by minutes would bill
 * 0.9987 of a monthly fee instead of 1.
 */
function monthsOf(p: BacktestPeriod): MonthSpan[] {
  const out: MonthSpan[] = [];
  let month = yearMonthOfDate(p.startDate);
  const last = yearMonthOfDate(addDays(p.endDateExclusive, -1));
  while (month <= last) {
    const monthFirst = firstDayOf(month);
    const monthEndExclusive = firstDayOf(addMonths(month, 1));
    const from = monthFirst > p.startDate ? monthFirst : p.startDate;
    const toExclusive = monthEndExclusive < p.endDateExclusive ? monthEndExclusive : p.endDateExclusive;
    const days = daysBetween(from, toExclusive);
    out.push({
      month,
      minutes: (startOfDayUtc(toExclusive) - startOfDayUtc(from)) / 60,
      feeMonths: divScale(decInt(days), decInt(lengthOfMonth(month)), WORKING_SCALE),
      firstCoveredDate: from,
    });
    month = addMonths(month, 1);
  }
  return out;
}


/**
 * Per-month, per-VAT-rate totals (spec §5.3). Every package cost is linear in these sums, so the
 * full catalogue is priced from a few dozen numbers instead of re-walking 35 000 slices. Exact
 * decimal arithmetic makes this route identical to the per-slice route; a test proves it.
 */
export interface MonthlySums {
  month: YearMonth;
  vatMultiplier: Dec;
  kwh: Dec;
  kwhDay: Dec;
  kwhNight: Dec;
  /** Σ kWh × spot price (cents). */
  kwhSpotCents: Dec;
}

export function reduceToMonthlySums(grid: PricedGrid): MonthlySums[] {
  const byKey = new Map<string, MonthlySums>();
  const order: string[] = [];
  for (const s of grid.slices) {
    const key = `${s.month}|${s.vatMultiplier.toString()}`;
    let acc = byKey.get(key);
    if (!acc) {
      acc = { month: s.month, vatMultiplier: s.vatMultiplier, kwh: ZERO, kwhDay: ZERO, kwhNight: ZERO, kwhSpotCents: ZERO };
      byKey.set(key, acc);
      order.push(key);
    }
    acc.kwh = acc.kwh.plus(s.kwh);
    if (isDayTariff(s.local)) acc.kwhDay = acc.kwhDay.plus(s.kwh);
    else acc.kwhNight = acc.kwhNight.plus(s.kwh);
    acc.kwhSpotCents = acc.kwhSpotCents.plus(s.kwh.times(s.spotCentsPerKwh));
  }
  return order.map((k) => byKey.get(k)!);
}
