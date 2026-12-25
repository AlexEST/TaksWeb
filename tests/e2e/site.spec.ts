import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// The site itself, plus the analytics host when the build has one (the CSP allows exactly these).
const GOATCOUNTER = process.env.PUBLIC_GOATCOUNTER_CODE ? `${process.env.PUBLIC_GOATCOUNTER_CODE}.goatcounter.com` : null;
const ALLOWED_HOSTS = new Set(['127.0.0.1:4321', ...(GOATCOUNTER ? [GOATCOUNTER] : [])]);

// Test runs must never be counted: analytics requests are aborted before they leave.
test.beforeEach(async ({ context }) => {
  await context.route(/goatcounter\.com/, (route) => route.abort());
});
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, '..', 'fixtures');

/** Every request must stay on the CSP list (spec §11.2): this site (and analytics, off in tests). */
function watchRequests(page: Page): string[] {
  const foreign: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (!ALLOWED_HOSTS.has(url.host)) foreign.push(req.url());
  });
  return foreign;
}

/** A 12-month, 15-minute e-elering style CSV with a Russian header, built from the demo profile. */
function quarterHourCsv(): Buffer {
  const src = readFileSync(join(HERE, '..', '..', 'public', 'data', 'demo', 'apartment.csv'), 'utf-8');
  // The generator writes CRLF, but a git checkout normalises the file to LF (.gitattributes).
  const lines = src.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).slice(1);
  const out = ['Начало,Конец,Потребление (кВт·ч),Производство (кВт·ч)'];
  for (const line of lines) {
    const [stamp, value] = line.split(';');
    const [date, time] = stamp.split(' ');
    const quarter = (Number(value.replace(',', '.')) / 4).toFixed(4);
    for (const m of ['00', '15', '30', '45']) out.push(`${date} ${time.slice(0, 2)}:${m},,${quarter},0`);
  }
  return Buffer.from(out.join('\n'));
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('fixture CSV → import check → results, and nothing leaves the browser', async ({ page }) => {
  const foreign = watchRequests(page);
  await page.goto('/ru/');
  await page.locator('#file-input').setInputFiles({ name: 'tarbimine.csv', mimeType: 'text/csv', buffer: quarterHourCsv() });
  await expect(page.getByRole('heading', { name: 'Проверка файла' })).toBeVisible();
  await expect(page.locator('#app')).toContainText('15 мин');
  await expect(page.locator('#app')).toContainText('100,0 %');
  await page.getByRole('button', { name: 'Показать сравнение' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'results');
  await expect(page.locator('.ranking > li').first()).toBeVisible();
  await expect(page.locator('.info-strip')).toContainText('Только энергетическая составляющая');
  await expect(page.locator('#app')).not.toContainText('Пример — это не ваше потребление');

  // Current package from the catalogue → difference against it.
  const select = page.locator('#current-select');
  const fixedOption = await select.locator('option').filter({ hasText: 'Kindel (12 kuud)' }).first().getAttribute('value');
  await select.selectOption(fixedOption!);
  await expect(page.locator('.headline')).toContainText('На текущем пакете вы заплатили бы');
  await noHorizontalScroll(page);

  await page.getByRole('button', { name: 'Начать заново' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'landing');
  expect(foreign).toEqual([]);
});

test('demo profile is labelled and reaches results fast', async ({ page }) => {
  const foreign = watchRequests(page);
  await page.goto('/en/');
  const started = Date.now();
  await page.getByRole('button', { name: 'Try an example profile' }).click();
  await page.getByRole('button', { name: /House with electric heating/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'results');
  expect(Date.now() - started).toBeLessThan(3000);
  await expect(page.getByText('Example profile — not your consumption')).toBeVisible();
  await expect(page.locator('.cta')).toBeVisible();
  await noHorizontalScroll(page);
  expect(foreign).toEqual([]);
});

test('manual current package', async ({ page }) => {
  await page.goto('/en/');
  await page.getByRole('button', { name: 'Try an example profile' }).click();
  await page.getByRole('button', { name: /Apartment/ }).click();
  await page.locator('#current-select').selectOption('__manual__');
  await page.getByLabel('Price, c/kWh').fill('0');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('greater than zero');
  await page.getByLabel('Price, c/kWh').fill('16,9');
  await page.getByLabel('Monthly fee, €').fill('2.5');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('.ranking')).toContainText('Your package');
  await expect(page.locator('.headline')).toContainText('more');
});

test('weekly export gets the resolution message', async ({ page }) => {
  await page.goto('/');
  await page.locator('#file-input').setInputFiles(join(FIXTURES, 'weekly.csv'));
  await expect(page.getByRole('alert')).toContainText('nädalane väljavõte');
});

test('locale switch and hreflang', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'et-EE');
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute('href', 'https://taksapp.ee/');
  await page.locator('a[data-lang-link="ru"]').click();
  await expect(page).toHaveURL(/\/ru\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru-EE');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Какой пакет электричества');
});

test('dark theme toggle persists', async ({ page }) => {
  await page.goto('/en/');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(23, 21, 18)');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('CSP is present, blocks foreign hosts, and the page has no inline script', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self'");
  const inline = await page.evaluate(() => [...document.querySelectorAll('script:not([src])')]
    .filter((s) => s.getAttribute('type') !== 'application/ld+json').length);
  expect(inline).toBe(0);
  const blocked = await page.evaluate(async () => {
    try {
      await fetch('https://example.com/collect', { method: 'POST', body: 'x' });
      return false;
    } catch {
      return true;
    }
  });
  expect(blocked).toBe(true);
});

test('landing at 360 px has no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/ru/');
  await noHorizontalScroll(page);
});

const MIN_GAP_ABOVE_FOOTER_PX = 40;

for (const width of [360, 768, 1440]) {
  test(`the last card keeps its distance from the footer at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/ru/');
    const gap = await page.evaluate(() => {
      const visible = [...document.querySelectorAll<HTMLElement>('main > section')].filter((s) => s.offsetParent !== null);
      const lastBottom = visible[visible.length - 1].getBoundingClientRect().bottom;
      return document.querySelector('.site-footer')!.getBoundingClientRect().top - lastBottom;
    });
    expect(gap).toBeGreaterThanOrEqual(MIN_GAP_ABOVE_FOOTER_PX);
  });
}

test('on a page shorter than the screen the footer sits at the bottom edge', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1600 });
  await page.goto('/ru/privacy/');
  const distanceToBottom = await page.evaluate(() =>
    window.innerHeight - document.querySelector('.site-footer')!.getBoundingClientRect().bottom);
  expect(Math.abs(distanceToBottom)).toBeLessThanOrEqual(1);
  await noHorizontalScroll(page);
});

test('phone header keeps the wordmark and the language switch on one row', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/ru/');
  const wordmark = (await page.locator('.wordmark').boundingBox())!;
  const languages = (await page.locator('.site-header nav').boundingBox())!;
  expect(languages.y).toBeLessThan(wordmark.y + wordmark.height);
  expect(languages.x).toBeGreaterThan(wordmark.x + wordmark.width);
  await noHorizontalScroll(page);
});

test('traffic source survives a locale switch and is attached to play_click (spec §14.1)', async ({ page, context }) => {
  const counted: string[] = [];
  await context.route(/goatcounter\.com/, (route) => {
    counted.push(route.request().url());
    return route.abort();
  });
  await page.goto('/?utm_source=fb-et&fbclid=secret');
  await page.locator('a[data-lang-link="ru"]').click();
  await expect(page).toHaveURL(/\/ru\/$/);
  expect(await page.evaluate(() => sessionStorage.getItem('taks.src'))).toBe('utm-fb-et');
  if (!GOATCOUNTER) return; // analytics is off in this build: the classification is all there is to see
  await page.getByRole('button', { name: 'Попробовать на примере' }).click();
  await page.getByRole('button', { name: /Квартира/ }).click();
  await expect(page.locator('.cta')).toBeVisible();
  await page.locator('.cta a.btn-primary').click({ noWaitAfter: true });
  await expect.poll(() => counted.map((u) => new URL(u).searchParams.get('p'))).toContain('play_click/ru/src-utm-fb-et');
  expect(counted.join(' ')).not.toContain('secret');
  expect(counted.join(' ')).not.toContain('fbclid');
});
