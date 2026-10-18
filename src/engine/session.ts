import type { Comparison, ImportSummary, PeriodError } from './backtest';
import { buildComparison, choosePeriod, gapsInside, importSummary } from './backtest';
import type { CsvErrorClass, CsvResolutionHint } from './csv';
import { decodeCsvBytes, dominantIntervalMinutes, parseEleringCsv } from './csv';
import type { PriceInterval } from './intervals';
import type { PriceIndex, PriceMonthFile } from './prices';
import { priceIntervalsOf } from './prices';
import type { YearMonth } from './time';
import { MAX_FILE_BYTES } from '../limits';

export { MAX_FILE_BYTES };

export type ImportError = CsvErrorClass | PeriodError | 'too_large' | 'prices_unavailable';

export type ImportOutcome =
  | { ok: false; error: ImportError; resolution: CsvResolutionHint }
  | { ok: true; comparison: Comparison; summary: ImportSummary };

export interface PriceSource {
  index: PriceIndex;
  /** Loads one archive month; null when the archive has no file for it. */
  month(ym: YearMonth): Promise<PriceMonthFile | null>;
}

/**
 * The whole import path, shared by the Web Worker and the command-line runner: bytes → readings →
 * period → only the price months that period needs → grid and monthly sums.
 */
export async function importConsumption(input: Uint8Array | string, prices: PriceSource): Promise<ImportOutcome> {
  if (typeof input !== 'string' && input.byteLength > MAX_FILE_BYTES) return { ok: false, error: 'too_large', resolution: null };
  const text = typeof input === 'string' ? input : decodeCsvBytes(input);
  if (text == null) return { ok: false, error: 'not_csv', resolution: null };

  const parsed = parseEleringCsv(text);
  if (parsed.error) return { ok: false, error: parsed.error, resolution: parsed.resolution };

  const months = prices.index.months;
  if (months.length === 0) return { ok: false, error: 'prices_unavailable', resolution: null };
  const choice = choosePeriod(parsed.readings, {
    firstMonth: months[0],
    lastClosedMonth: prices.index.lastClosedMonth,
    lastDate: prices.index.lastFullDate,
  });
  if (typeof choice === 'string') return { ok: false, error: choice, resolution: null };

  // Only the months the period needs (spec §4.2). Archive files are cut at local midnight, so no
  // price interval of the period lives in a neighbouring month's file.
  const loaded = await Promise.all(choice.months.filter((m) => months.includes(m)).map((m) => prices.month(m)));
  const intervals: PriceInterval[] = [];
  for (const file of loaded) if (file) intervals.push(...priceIntervalsOf(file));

  const comparison = buildComparison(parsed.readings, intervals, choice);
  return {
    ok: true,
    comparison,
    summary: importSummary(comparison, dominantIntervalMinutes(parsed.readings), gapsInside(parsed.gaps, choice.period)),
  };
}
