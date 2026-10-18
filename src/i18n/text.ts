import type { Locale } from '../config';
import { LANG_TAG } from '../config';
import type en from './en.json';

/** All user-facing text comes from the locale files (spec §11.9). */
export type Strings = typeof en;

/** Replaces {name} placeholders. Values are already formatted strings. */
export function fill(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in params ? String(params[key]) : m));
}

/** "12 months" with the plural rules of the locale (Russian has three forms). */
export function monthsLabel(s: Strings, locale: Locale, n: number): string {
  const forms = s.months as Record<string, string>;
  const rule = new Intl.PluralRules(LANG_TAG[locale]).select(n);
  return fill(forms[rule] ?? forms.other, { n });
}
