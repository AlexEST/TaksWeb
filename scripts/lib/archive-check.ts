import type { PriceMonthFile } from '../../src/engine/prices';
import { addMonths, firstDayOf, startOfDayUtc } from '../../src/engine/time';

export interface MonthCheck {
  monthMinutes: number;
  coveredMinutes: number;
  complete: boolean;
  /** Expected interval count from the resolution actually used on each stretch. */
  gaps: Array<{ start: number; end: number }>;
  duplicates: number[];
  badDurations: number[];
}

/**
 * Integrity of one archive month (spec §12): durations are 15 or 60 minutes, intervals never
 * overlap or repeat, and together they fill the local month — 743, 744 or 745 hours depending on
 * DST, at whatever mix of resolutions the market used. Gaps are reported, not filled.
 */
export function checkMonth(file: PriceMonthFile): MonthCheck {
  const start = startOfDayUtc(firstDayOf(file.month));
  const end = startOfDayUtc(firstDayOf(addMonths(file.month, 1)));
  const gaps: MonthCheck['gaps'] = [];
  const duplicates: number[] = [];
  const badDurations: number[] = [];
  let covered = 0;
  let cursor = start;
  for (const [t, minutes] of file.intervals) {
    if (minutes !== 15 && minutes !== 60) badDurations.push(t);
    if (t < cursor) duplicates.push(t);
    else if (t > cursor) gaps.push({ start: cursor, end: t });
    const intervalEnd = Math.min(t + minutes * 60, end);
    if (intervalEnd > cursor) {
      covered += (intervalEnd - Math.max(t, cursor)) / 60;
      cursor = intervalEnd;
    }
  }
  if (cursor < end) gaps.push({ start: cursor, end });
  const monthMinutes = (end - start) / 60;
  return {
    monthMinutes,
    coveredMinutes: covered,
    complete: covered === monthMinutes && duplicates.length === 0 && badDurations.length === 0,
    gaps,
    duplicates,
    badDurations,
  };
}
