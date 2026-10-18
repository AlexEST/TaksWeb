import type { Dec } from './decimal';
import { D, ONE } from './decimal';
import type { LocalDate } from './time';

/**
 * Estonian VAT by date (Android Vat.kt, spec §5.1): 20% → 22% from 2024-01-01 → 24% from
 * 2025-07-01. Applied per interval by its local date, so a 12-month period that crosses a change
 * is not priced at today's rate.
 */
export const VAT_TABLE: ReadonlyArray<{ from: LocalDate; rate: string }> = [
  { from: '0000-01-01', rate: '0.20' },
  { from: '2024-01-01', rate: '0.22' },
  { from: '2025-07-01', rate: '0.24' },
];

const descending = VAT_TABLE.map((e) => ({ from: e.from, multiplier: ONE.plus(D(e.rate)) }))
  .sort((a, b) => (a.from < b.from ? 1 : -1));

/** (1 + rate) in force on a local date. */
export function vatMultiplierOn(date: LocalDate): Dec {
  for (const e of descending) if (date >= e.from) return e.multiplier;
  return descending[descending.length - 1].multiplier;
}
