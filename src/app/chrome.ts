import { trackPageview } from './analytics';
import { trafficSource } from './traffic';
import type { ThemeChoice } from './storage';
import { getLanguage, getTheme, setLanguage, setTheme } from './storage';

/** Page chrome shared by every page: theme toggle, language suggestion, page-view count. */

function applyTheme(choice: ThemeChoice): void {
  if (choice === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', choice);
  document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice));
  });
}

function initTheme(): void {
  const toggle = document.getElementById('theme-toggle');
  if (!toggle) return;
  toggle.classList.remove('js-pending');
  applyTheme(getTheme());
  toggle.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-theme-choice]');
    if (!button) return;
    const choice = button.dataset.themeChoice as ThemeChoice;
    setTheme(choice);
    applyTheme(choice);
  });
}

/**
 * No automatic redirect by browser language — crawlers must see every locale (spec §8). Instead a
 * dismissible one-line suggestion when navigator.language points to another of our locales.
 */
function initLanguageSuggestion(): void {
  const current = document.documentElement.dataset.locale ?? 'et';
  document.querySelectorAll<HTMLAnchorElement>('[data-lang-link]').forEach((a) => {
    a.addEventListener('click', () => setLanguage(a.dataset.langLink!));
  });

  const chosen = getLanguage();
  if (chosen === current) return;
  const preferred = (navigator.languages?.length ? navigator.languages : [navigator.language])
    .map((l) => l.toLowerCase().slice(0, 2))
    .find((l) => l === 'et' || l === 'ru' || l === 'en');
  const target = chosen ?? preferred;
  if (!target || target === current) return;

  const template = document.getElementById('lang-suggestions') as HTMLTemplateElement | null;
  const entry = template?.content.querySelector<HTMLElement>(`[data-lang="${target}"]`);
  const banner = document.getElementById('lang-suggest');
  if (!entry || !banner) return;
  document.getElementById('lang-suggest-text')!.textContent = entry.dataset.text ?? '';
  const link = document.getElementById('lang-suggest-link') as HTMLAnchorElement;
  link.textContent = entry.dataset.open ?? '';
  link.href = entry.dataset.href ?? '/';
  link.lang = target;
  link.addEventListener('click', () => setLanguage(target));
  banner.lang = target;
  banner.hidden = false;
  document.getElementById('lang-suggest-dismiss')!.addEventListener('click', () => {
    setLanguage(current);
    banner.hidden = true;
  });
}

// The visit's traffic source is fixed on its first page load (spec §14.1), before any navigation.
trafficSource();
initTheme();
initLanguageSuggestion();
trackPageview();
