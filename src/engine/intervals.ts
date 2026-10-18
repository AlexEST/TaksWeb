import type { Dec } from './decimal';
import type { LocalDate } from './time';
import { startOfDayUtc } from './time';

/**
 * Interval model (spec §11.5): every price and every reading is a start instant plus a duration.
 * No code assumes an hour — the archive mixes 60- and 15-minute prices, and a CSV may mix both.
 * Instants are integer epoch seconds (UTC); durations are integer minutes.
 */
export interface TimeInterval {
  start: number;
  minutes: number;
}

/** Spot price of an interval in cents per kWh, VAT excluded. Negative prices pass through. */
export interface PriceInterval extends TimeInterval {
  centsPerKwh: Dec;
}

/** Consumption of an interval in kWh. Production is ignored in v1. */
export interface MeterReading extends TimeInterval {
  kwh: Dec;
}

export function endOf(i: TimeInterval): number {
  return i.start + i.minutes * 60;
}

/** Overlap of two intervals in minutes; 0 when they do not meet. */
export function overlapMinutes(a: TimeInterval, b: TimeInterval): number {
  const start = Math.max(a.start, b.start);
  const end = Math.min(endOf(a), endOf(b));
  return start < end ? (end - start) / 60 : 0;
}

/**
 * Backtest period in LOCAL dates: "the last N months" is a calendar notion. Local dates give an
 * exact monthly fee share and survive the DST switch (a DST month is still a whole month).
 */
export interface BacktestPeriod {
  startDate: LocalDate;
  endDateExclusive: LocalDate;
}

export function period(startDate: LocalDate, endDateExclusive: LocalDate): BacktestPeriod {
  if (!(startDate < endDateExclusive)) throw new Error('period start must precede end');
  return { startDate, endDateExclusive };
}

export function periodStartUtc(p: BacktestPeriod): number {
  return startOfDayUtc(p.startDate);
}

export function periodEndUtc(p: BacktestPeriod): number {
  return startOfDayUtc(p.endDateExclusive);
}
