import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import et from '../../src/i18n/et.json';
import ru from '../../src/i18n/ru.json';
import { eventPath } from '../../src/app/analytics';
import { classifyTraffic, sanitiseUtm } from '../../src/app/traffic';
import { formatDeltaEuros, formatEuros } from '../../src/app/format';
import { playUrl } from '../../src/config';
import type { PriceMonthFile } from '../../src/engine/prices';
import { checkMonth } from '../../scripts/lib/archive-check';

function keys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]);
}

describe('locales (spec §8, §11.9)', () => {
  const plural = (k: string) => k === 'months.few' || k === 'months.many';
  it('ET, RU and EN have the same keys', () => {
    const base = keys(en).sort();
    expect(keys(et).sort()).toEqual(base);
    expect(keys(ru).filter((k) => !plural(k)).sort()).toEqual(base);
  });

  it('titles ≤ 60 and descriptions ≤ 155 characters', () => {
    for (const s of [et, ru, en]) {
      expect(s.meta.title.length).toBeLessThanOrEqual(60);
      expect(s.meta.description.length).toBeLessThanOrEqual(155);
      expect(s.privacy.title.length).toBeLessThanOrEqual(60);
      expect(s.privacy.description.length).toBeLessThanOrEqual(155);
    }
  });

  it('copy has no exclamation marks and no emoji (Paber §11)', () => {
    for (const s of [et, ru, en]) {
      const text = JSON.stringify(s);
      expect(text).not.toMatch(/!/);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it('placeholders match across locales', () => {
    const placeholders = (s: Record<string, unknown>) => Object.fromEntries(keys(s).map((k) => {
      const v = k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)[p], s);
      return [k, typeof v === 'string' ? (v.match(/\{\w+\}/g) ?? []).sort().join() : ''];
    }));
    const base = placeholders(en);
    for (const s of [et, ru]) {
      const other = placeholders(s);
      for (const k of Object.keys(base)) expect(other[k], k).toBe(base[k]);
    }
  });
});

describe('analytics events carry no personal data (spec §9)', () => {
  it('paths contain only fixed buckets', () => {
    expect(eventPath({ name: 'csv_ok', interval: 15, months: '7-12' }, 'organic')).toBe('csv_ok/interval-15/months-7-12/src-organic');
    expect(eventPath({ name: 'csv_fail', errorClass: 'unknown_header' }, 'organic')).toBe('csv_fail/unknown_header');
    expect(eventPath({ name: 'demo_run', profile: 'house' }, 'direct')).toBe('demo_run/house');
    expect(eventPath({ name: 'current_set' }, 'direct')).toBe('current_set');
    expect(eventPath({ name: 'play_click', locale: 'ru' }, 'utm-fb-ru')).toBe('play_click/ru/src-utm-fb-ru');
  });
});

describe('traffic source (spec §14.1)', () => {
  const own = 'taksapp.ee';
  it('search engines are organic', () => {
    for (const r of ['https://www.google.ee/', 'https://www.google.com/search?q=x', 'https://www.bing.com/', 'https://duckduckgo.com/', 'https://yandex.ru/search/?text=x']) {
      expect(classifyTraffic(r, '', own), r).toBe('organic');
    }
  });
  it('social hosts are social, empty is direct, the rest referral', () => {
    expect(classifyTraffic('https://l.facebook.com/l.php?u=x', '', own)).toBe('social');
    expect(classifyTraffic('https://www.reddit.com/r/Eesti/', '', own)).toBe('social');
    expect(classifyTraffic('', '', own)).toBe('direct');
    expect(classifyTraffic('https://elektrihind.ee/', '', own)).toBe('referral');
    expect(classifyTraffic('https://taksapp.ee/ru/', '', own)).toBe('direct');
    expect(classifyTraffic('https://notgoogle.com/', '', own)).toBe('referral');
  });
  it('utm_source overrides the referrer, sanitised; other parameters are ignored', () => {
    expect(classifyTraffic('https://www.google.com/', '?utm_source=fb-et&gclid=123', own)).toBe('utm-fb-et');
    expect(classifyTraffic('', '?utm_source=Reddit', own)).toBe('utm-reddit');
    expect(sanitiseUtm('a b/c?d=<x>')).toBe('a-b-c-d-x');
    expect(sanitiseUtm('x'.repeat(80))).toHaveLength(32);
    expect(classifyTraffic('', '?utm_source=%20', own)).toBe('direct');
  });
});

describe('Play link (spec §7)', () => {
  it('carries a URL-encoded referrer with the locale as medium', () => {
    expect(playUrl('ru')).toBe('https://play.google.com/store/apps/details?id=io.github.alexest.taks&referrer=utm_source%3Dtaks_web%26utm_medium%3Dru%26utm_campaign%3Dresults');
  });
});

describe('money formatting never re-rounds', () => {
  it('formats engine strings per locale', () => {
    expect(formatEuros('1698.78', 'et')).toBe('1 698,78 €');
    expect(formatEuros('1698.78', 'en')).toBe('€1,698.78');
    expect(formatDeltaEuros('-4.10', 'ru')).toBe('−4,10 €');
    expect(formatDeltaEuros('12.30', 'en')).toBe('+€12.30');
    expect(formatDeltaEuros('0.00', 'en')).toBe('€0.00');
  });
});

/** WCAG relative-luminance contrast, from the token file itself (Paber §2, spec §10). */
describe('token contrast (WCAG AA)', () => {
  const css = readFileSync(join(__dirname, '..', '..', 'src', 'styles', 'tokens.css'), 'utf-8');
  const block = (selector: string) => {
    const start = css.indexOf(selector);
    const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
    return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]));
  };
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  for (const [name, t] of [['light', block(':root {')], ['dark', block(':root[data-theme="dark"]')]] as const) {
    it(`${name}: text pairs ≥ 4.5:1, data bars ≥ 3:1`, () => {
      for (const bg of ['background', 'surface', 'surface-dim']) {
        expect(ratio(t['text-primary'], t[bg]), `textPrimary on ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(t['text-muted'], t[bg]), `textMuted on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(ratio(t['on-accent'], t.accent), 'onAccent on accent').toBeGreaterThanOrEqual(4.5);
      expect(ratio(t['bar-data'], t.surface), 'barData on surface').toBeGreaterThanOrEqual(3);
      expect(ratio(t.accent, t.surface), 'accent bar on surface').toBeGreaterThanOrEqual(3);
    });
  }
});

/** Price archive integrity (spec §12): interval counts per resolution and DST, no duplicates. */
describe('price archive', () => {
  const dir = join(__dirname, '..', '..', 'public', 'data', 'prices', 'ee');
  const files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f));
  it('has at least 13 months', () => expect(files.length).toBeGreaterThanOrEqual(13));
  for (const f of files) {
    const file = JSON.parse(readFileSync(join(dir, f), 'utf-8')) as PriceMonthFile;
    if (!file.closed) continue;
    it(`${file.month}: complete, 15/60-min intervals, no overlaps`, () => {
      const check = checkMonth(file);
      if (check.gaps.length) console.log(`${file.month} gaps`, check.gaps);
      expect(check.duplicates).toEqual([]);
      expect(check.badDurations).toEqual([]);
      expect(check.coveredMinutes).toBe(check.monthMinutes);
      // Values are decimal literals, never floats in disguise.
      expect(file.intervals.every(([, , p]) => typeof p === 'string' && /^-?\d+(\.\d+)?$/.test(p))).toBe(true);
    });
  }
});
