import { render } from 'preact';
import type { Locale } from '../config';
import { loadStrings } from '../i18n/client';
import { App } from './App';
import { connectLanding } from './landing';

/**
 * Entry of the calculator. The landing state is static HTML (spec §6.1, readable by crawlers);
 * this bundle wires its file control and demo buttons, and renders the import check and results
 * into #app. All three states live on one page with no routing between them.
 */
const host = document.getElementById('app');
if (host) {
  const locale = (host.dataset.locale ?? 'et') as Locale;
  // The landing works at once; the strings for the next states load alongside.
  const controller = connectLanding();
  void loadStrings(locale).then((strings) => {
    render(<App locale={locale} s={strings} landing={controller} />, host);
  });
}
