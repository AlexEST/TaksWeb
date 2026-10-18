import type { Locale } from '../config';
import { LANG_TAG } from '../config';

/**
 * Display formatting only. Money arrives from the engine already rounded, as a plain decimal
 * string ("1698.78"); this module changes separators and never parses it into a Number.
 */

const NBSP = ' ';
const NNBSP = ' ';

function groupThousands(intPart: string, separator: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/** "1698.78" → "1 698,78" (et, ru) or "1,698.78" (en). */
export function formatDecimal(value: string, locale: Locale): string {
  const negative = value.startsWith('-');
  const [intPart, frac] = (negative ? value.slice(1) : value).split('.');
  const grouped = locale === 'en' ? groupThousands(intPart, ',') : groupThousands(intPart, NNBSP);
  const body = frac != null ? `${grouped}${locale === 'en' ? '.' : ','}${frac}` : grouped;
  return negative ? `−${body}` : body;
}

/** "1698.78" → "1 698,78 €" / "€1,698.78". */
export function formatEuros(value: string, locale: Locale): string {
  const negative = value.startsWith('-');
  const body = formatDecimal(negative ? value.slice(1) : value, locale);
  const sign = negative ? '−' : '';
  return locale === 'en' ? `${sign}€${body}` : `${sign}${body}${NBSP}€`;
}

/** Signed difference: "+12,30 €", "−4,10 €", "0,00 €". */
export function formatDeltaEuros(value: string, locale: Locale): string {
  if (/^-?0(\.0+)?$/.test(value)) return formatEuros('0.00', locale);
  return value.startsWith('-') ? formatEuros(value, locale) : `+${formatEuros(value, locale)}`;
}

export function formatPercent(value: string, locale: Locale): string {
  return `${formatDecimal(value, locale)}${NBSP}%`;
}

export function formatKwh(value: string, locale: Locale, unit: string): string {
  return `${formatDecimal(value, locale)}${NBSP}${unit}`;
}

/** "2026-09" → "september 2026" / "сентябрь 2026" / "September 2026". */
export function formatMonth(ym: string, locale: Locale, style: 'long' | 'short' = 'long'): string {
  const [y, m] = ym.split('-').map((p) => parseInt(p, 10));
  const fmt = new Intl.DateTimeFormat(LANG_TAG[locale], { month: style, year: 'numeric', timeZone: 'UTC' });
  if (locale === 'ru') {
    // A month alone formats in the nominative ("сентябрь 2026", not "сентябрь 2026 г.").
    const month = new Intl.DateTimeFormat('ru', { month: style === 'long' ? 'long' : 'short', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, 1)));
    return `${month} ${y}`;
  }
  return fmt.format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "2026-09" → "sept" / "сент" / "Sep" — chart axis labels. */
export function formatMonthShort(ym: string, locale: Locale): string {
  const [y, m] = ym.split('-').map((p) => parseInt(p, 10));
  return new Intl.DateTimeFormat(LANG_TAG[locale], { month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, 1))).replace(/\.$/, '');
}

/** "2026-01-01" … "2027-01-01" (exclusive) → "01.01.2026 – 31.12.2026". */
export function formatPeriod(startDate: string, endExclusive: string, locale: Locale): string {
  const end = new Date(Date.UTC(+endExclusive.slice(0, 4), +endExclusive.slice(5, 7) - 1, +endExclusive.slice(8, 10) - 1));
  return `${formatDate(startDate, locale)} – ${formatDate(end.toISOString().slice(0, 10), locale)}`;
}

/** "2026-10-18" or an ISO instant → "18.10.2026" (et, ru) / "18 Oct 2026" (en), Tallinn time. */
export function formatDate(value: string, locale: Locale): string {
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (locale === 'en') {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Tallinn' }).format(date);
  }
  return new Intl.DateTimeFormat(LANG_TAG[locale], { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Tallinn' }).format(date);
}
