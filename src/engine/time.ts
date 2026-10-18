/**
 * Europe/Tallinn calendar without Intl (spec §11.4: UTC inside, Tallinn for display, for the
 * day/night window and for DST handling).
 *
 * Instants are integer epoch seconds. Estonia has followed the EU summer-time rule since 2002:
 * EEST (UTC+3) from the last Sunday of March 01:00 UTC to the last Sunday of October 01:00 UTC,
 * EET (UTC+2) otherwise. Hand-written instead of Intl because the engine converts tens of
 * thousands of intervals and must give the same answer in every browser; a unit test checks it
 * against the platform time-zone database.
 */

export type LocalDate = string; // "YYYY-MM-DD"
export type YearMonth = string; // "YYYY-MM"

export interface LocalDateTime {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number;
  minute: number;
  /** ISO day of week: 1 = Monday … 7 = Sunday. */
  dayOfWeek: number;
}

const HOUR = 3600;
const DAY_MS = 86_400_000;

/** Epoch second of the last Sunday of a month at 01:00 UTC. */
function lastSunday0100Utc(year: number, month: number): number {
  const lastDay = new Date(Date.UTC(year, month, 0)); // day 0 of the next month
  const back = lastDay.getUTCDay(); // 0 = Sunday
  return Date.UTC(year, month - 1, lastDay.getUTCDate() - back, 1) / 1000;
}

const dstCache = new Map<number, [number, number]>();

function dstRange(year: number): [number, number] {
  let range = dstCache.get(year);
  if (!range) {
    range = [lastSunday0100Utc(year, 3), lastSunday0100Utc(year, 10)];
    dstCache.set(year, range);
  }
  return range;
}

/** UTC offset of Tallinn in seconds at an instant. */
export function tallinnOffset(epochSec: number): number {
  const year = new Date(epochSec * 1000).getUTCFullYear();
  if (year < 2002) return 2 * HOUR; // outside any archive; Estonia had no DST in 2000–2001
  const [start, end] = dstRange(year);
  return epochSec >= start && epochSec < end ? 3 * HOUR : 2 * HOUR;
}

export function toLocal(epochSec: number): LocalDateTime {
  const d = new Date((epochSec + tallinnOffset(epochSec)) * 1000);
  const dow = d.getUTCDay();
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    dayOfWeek: dow === 0 ? 7 : dow,
  };
}

/**
 * Valid instants for a local wall-clock time, earliest first — java.time getValidOffsets.
 * Empty in the March gap, two entries in the duplicated October hour.
 */
export function localToUtcCandidates(
  year: number, month: number, day: number, hour: number, minute: number, second = 0,
): number[] {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
  const out: number[] = [];
  for (const offset of [3 * HOUR, 2 * HOUR]) {
    const instant = wall - offset;
    if (tallinnOffset(instant) === offset) out.push(instant);
  }
  return out;
}

/** Local midnight → instant. Midnight always exists in Tallinn (transitions are at 03:00/04:00). */
export function startOfDayUtc(date: LocalDate): number {
  const [y, m, d] = parseDate(date);
  return localToUtcCandidates(y, m, d, 0, 0)[0];
}

export function parseDate(date: LocalDate): [number, number, number] {
  return [
    parseInt(date.slice(0, 4), 10),
    parseInt(date.slice(5, 7), 10),
    parseInt(date.slice(8, 10), 10),
  ];
}

export function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

export function formatDate(year: number, month: number, day: number): LocalDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

export function formatYearMonth(year: number, month: number): YearMonth {
  return `${pad(year, 4)}-${pad(month, 2)}`;
}

export function localDateOf(t: LocalDateTime): LocalDate {
  return formatDate(t.year, t.month, t.day);
}

export function yearMonthOf(t: LocalDateTime): YearMonth {
  return formatYearMonth(t.year, t.month);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function lengthOfMonth(ym: YearMonth): number {
  return daysInMonth(parseInt(ym.slice(0, 4), 10), parseInt(ym.slice(5, 7), 10));
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const [y, m, d] = parseDate(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return formatDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function daysBetween(from: LocalDate, toExclusive: LocalDate): number {
  const [y1, m1, d1] = parseDate(from);
  const [y2, m2, d2] = parseDate(toExclusive);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY_MS);
}

export function addMonths(ym: YearMonth, months: number): YearMonth {
  const y = parseInt(ym.slice(0, 4), 10);
  const m = parseInt(ym.slice(5, 7), 10);
  const index = y * 12 + (m - 1) + months;
  return formatYearMonth(Math.floor(index / 12), (index % 12) + 1);
}

export function yearMonthOfDate(date: LocalDate): YearMonth {
  return date.slice(0, 7);
}

export function firstDayOf(ym: YearMonth): LocalDate {
  return `${ym}-01`;
}

/** Number of months from [from] to [toInclusive], both included. */
export function monthsBetween(from: YearMonth, toInclusive: YearMonth): number {
  const y1 = parseInt(from.slice(0, 4), 10);
  const m1 = parseInt(from.slice(5, 7), 10);
  const y2 = parseInt(toInclusive.slice(0, 4), 10);
  const m2 = parseInt(toInclusive.slice(5, 7), 10);
  return (y2 * 12 + m2) - (y1 * 12 + m1) + 1;
}

/** Local calendar month containing an instant. */
export function yearMonthAt(epochSec: number): YearMonth {
  return yearMonthOf(toLocal(epochSec));
}
