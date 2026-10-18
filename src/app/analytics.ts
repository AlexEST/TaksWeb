import { GOATCOUNTER_ORIGIN } from '../config';
import type { TrafficSource } from './traffic';
import { trafficSource } from './traffic';

/**
 * Anonymous counts to GoatCounter (spec §9) through its documented /count endpoint — the same
 * request its count.js makes, sent from our own bundle so script-src stays 'self'. No cookies.
 *
 * Event paths never contain file contents, kWh, euro amounts or package choices: callers can only
 * pass one of the fixed events below with its fixed buckets. `csv_ok` and `play_click` also carry
 * the visit's traffic-source class (spec §14.1).
 */
export type AnalyticsEvent =
  | { name: 'csv_ok'; interval: 60 | 15 | 'other'; months: '1-3' | '4-6' | '7-12' }
  | { name: 'csv_fail'; errorClass: 'not_csv' | 'no_consumption_column' | 'unknown_header' | 'empty' }
  | { name: 'demo_run'; profile: 'apartment' | 'house' }
  | { name: 'current_set' }
  | { name: 'play_click'; locale: string }
  | { name: 'qr_shown'; locale: string };

export function eventPath(e: AnalyticsEvent, source: TrafficSource): string {
  switch (e.name) {
    case 'csv_ok':
      return `csv_ok/interval-${e.interval}/months-${e.months}/src-${source}`;
    case 'csv_fail':
      return `csv_fail/${e.errorClass}`;
    case 'demo_run':
      return `demo_run/${e.profile}`;
    case 'current_set':
      return 'current_set';
    case 'play_click':
      return `play_click/${e.locale}/src-${source}`;
    case 'qr_shown':
      return `qr_shown/${e.locale}`;
  }
}

function send(params: Record<string, string>): void {
  if (!GOATCOUNTER_ORIGIN || typeof navigator === 'undefined') return;
  const query = new URLSearchParams({ ...params, rnd: Math.random().toString(36).slice(2) });
  const url = `${GOATCOUNTER_ORIGIN}/count?${query.toString()}`;
  try {
    if (navigator.sendBeacon && navigator.sendBeacon(url)) return;
  } catch {
    // fall through to the image request
  }
  const img = new Image();
  img.src = url;
}

export function trackEvent(e: AnalyticsEvent): void {
  send({ p: eventPath(e, trafficSource()), t: e.name, e: 'true' });
}

export function trackPageview(): void {
  send({ p: location.pathname, t: document.title });
}
