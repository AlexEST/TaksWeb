import type { Locale } from '../config';
import en from './en.json';
import et from './et.json';
import ru from './ru.json';
import type { Strings } from './text';

export type { Strings } from './text';
export { fill, monthsLabel } from './text';

/** Build-time access to every locale (Astro pages). The browser loads only its own: see client.ts. */
const STRINGS: Record<Locale, Strings> = { et: et as Strings, ru: ru as Strings, en };

export function stringsFor(locale: Locale): Strings {
  return STRINGS[locale];
}
