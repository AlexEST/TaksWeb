import type { LocalDate, LocalDateTime } from './time';
import { addDays, formatDate, localDateOf } from './time';

/**
 * Estonian public holidays (riigipühad). Elektrilevi bills them entirely at the night rate,
 * so a day/night package needs them. Easter is computed (Meeus/Jones/Butcher), not tabulated.
 * Port of Android Holidays.kt.
 */
export function easterSunday(year: number): LocalDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return formatDate(year, month, day);
}

const holidayCache = new Map<number, Set<LocalDate>>();

export function holidaysOf(year: number): Set<LocalDate> {
  let set = holidayCache.get(year);
  if (!set) {
    const easter = easterSunday(year);
    set = new Set([
      formatDate(year, 1, 1), // uusaasta
      formatDate(year, 2, 24), // iseseisvuspäev
      addDays(easter, -2), // suur reede
      easter, // ülestõusmispühade 1. püha
      formatDate(year, 5, 1), // kevadpüha
      addDays(easter, 49), // nelipühade 1. püha
      formatDate(year, 6, 23), // võidupüha
      formatDate(year, 6, 24), // jaanipäev
      formatDate(year, 8, 20), // taasiseseisvumispäev
      formatDate(year, 12, 24), // jõululaupäev
      formatDate(year, 12, 25), // esimene jõulupüha
      formatDate(year, 12, 26), // teine jõulupüha
    ]);
    holidayCache.set(year, set);
  }
  return set;
}

export function isHoliday(date: LocalDate): boolean {
  return holidaysOf(parseInt(date.slice(0, 4), 10)).has(date);
}

/**
 * Day/night tariff window — the constant shared with Android (DayNightWindow.ELEKTRILEVI,
 * verified against the Elektrilevi price list on 2026-07-31): day is Mon–Fri 07:00–22:00 local
 * time except public holidays; night is the rest. Decided by the local START of the interval;
 * boundaries are whole hours, so neither a 15- nor a 60-minute interval crosses one.
 */
export const DAY_NIGHT_WINDOW = {
  dayStartHour: 7,
  dayEndHour: 22, // exclusive: 22:00 is already night
  weekdays: new Set([1, 2, 3, 4, 5]),
  holidaysAreNight: true,
} as const;

export function isDayTariff(local: LocalDateTime): boolean {
  if (DAY_NIGHT_WINDOW.holidaysAreNight && isHoliday(localDateOf(local))) return false;
  if (!DAY_NIGHT_WINDOW.weekdays.has(local.dayOfWeek)) return false;
  return local.hour >= DAY_NIGHT_WINDOW.dayStartHour && local.hour < DAY_NIGHT_WINDOW.dayEndHour;
}
