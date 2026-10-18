import type { Locale } from '../config';
import type { Strings } from './text';

/** One chunk per locale, so a page downloads only its own strings. */
const LOADERS: Record<Locale, () => Promise<{ default: unknown }>> = {
  et: () => import('./et.json'),
  ru: () => import('./ru.json'),
  en: () => import('./en.json'),
};

export async function loadStrings(locale: Locale): Promise<Strings> {
  return (await LOADERS[locale]()).default as Strings;
}
