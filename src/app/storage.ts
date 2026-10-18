/**
 * localStorage holds theme and language only, and every access is wrapped in try/catch (spec §6.4):
 * private windows and blocked site data must never break the page.
 */
export type ThemeChoice = 'system' | 'light' | 'dark';

const THEME_KEY = 'taks.theme';
const LANG_KEY = 'taks.lang';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice simply lasts for this page view.
  }
}

export function getTheme(): ThemeChoice {
  const t = read(THEME_KEY);
  return t === 'light' || t === 'dark' ? t : 'system';
}

export function setTheme(choice: ThemeChoice): void {
  write(THEME_KEY, choice === 'system' ? null : choice);
}

/** The language the visitor chose explicitly (by switching or dismissing the suggestion). */
export function getLanguage(): string | null {
  return read(LANG_KEY);
}

export function setLanguage(locale: string): void {
  write(LANG_KEY, locale);
}
