import { Money, decStrict } from './decimal';
import type { PriceInterval } from './intervals';
import type { LocalDate, YearMonth } from './time';
import { addDays, localDateOf, toLocal } from './time';

/**
 * One month of the spot-price archive, `data/prices/ee/YYYY-MM.json` (spec §4.2). Values are the
 * Elering literals (€/MWh, VAT excluded) as decimal strings; each interval keeps its native
 * resolution. The month is the LOCAL (Tallinn) month of the interval start.
 */
export interface PriceMonthFile {
  month: YearMonth;
  area: 'ee';
  unit: 'EUR/MWh';
  vat: 'excluded';
  /** True once the month is over and its file is never rewritten again. */
  closed: boolean;
  /** [startUtc epoch seconds, durationMinutes, eurPerMwh literal] */
  intervals: Array<[number, number, string]>;
}

export interface PriceIndex {
  /** Months that have a file, ascending. */
  months: YearMonth[];
  /** Latest month whose file is closed (complete). */
  lastClosedMonth: YearMonth | null;
  /** Last local date fully covered by the archive. */
  lastFullDate: LocalDate | null;
  generatedAt: string;
}

/** `index.json` as written by scripts/fetch-prices.ts. */
export interface RawPriceIndex {
  generated_at: string;
  months: string[];
  last_closed_month: string | null;
  last_interval_end: string | null;
}

export function priceIndexFrom(raw: RawPriceIndex): PriceIndex {
  let lastFullDate: LocalDate | null = null;
  if (raw.last_interval_end) {
    const end = Math.floor(Date.parse(raw.last_interval_end) / 1000);
    lastFullDate = addDays(localDateOf(toLocal(end)), -1);
  }
  return {
    months: [...raw.months].sort(),
    lastClosedMonth: raw.last_closed_month,
    lastFullDate,
    generatedAt: raw.generated_at,
  };
}

export function priceIntervalsOf(file: PriceMonthFile): PriceInterval[] {
  return file.intervals.map(([start, minutes, eurPerMwh]) => ({
    start,
    minutes,
    centsPerKwh: Money.eurPerMwhToCentsPerKwh(decStrict(eurPerMwh)),
  }));
}
