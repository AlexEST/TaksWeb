/**
 * Traffic source of the visit (spec §14.1) — the spring checkpoint counts `csv_ok` from organic
 * search, so every `csv_ok` and `play_click` carries this class as a path segment.
 *
 * Classified once, on the first page load of the visit, from document.referrer; a `utm_source` in
 * the landing URL overrides it. Only the class is kept — never the referrer URL or any query
 * string other than the sanitised utm_source value.
 */
export type TrafficSource = 'organic' | 'social' | 'direct' | 'referral' | `utm-${string}`;

const SESSION_KEY = 'taks.src';

const SEARCH_HOSTS = [/(^|\.)google\.[a-z.]+$/, /(^|\.)bing\.com$/, /(^|\.)duckduckgo\.com$/, /(^|\.)yandex\.[a-z.]+$/, /(^|\.)ya\.ru$/];
const SOCIAL_HOSTS = [
  /(^|\.)facebook\.com$/, /(^|\.)fb\.com$/, /(^|\.)fb\.me$/, /(^|\.)instagram\.com$/, /(^|\.)reddit\.com$/,
  /(^|\.)redd\.it$/, /(^|\.)t\.co$/, /(^|\.)twitter\.com$/, /(^|\.)x\.com$/, /(^|\.)linkedin\.com$/,
  /(^|\.)lnkd\.in$/, /(^|\.)vk\.com$/, /(^|\.)ok\.ru$/, /(^|\.)t\.me$/, /(^|\.)telegram\.org$/,
  /(^|\.)threads\.net$/, /(^|\.)youtube\.com$/, /(^|\.)tiktok\.com$/,
];

/** utm_source as a short path-safe token, or null. Anything else in the query is ignored. */
export function sanitiseUtm(value: string | null): string | null {
  if (!value) return null;
  const token = value.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return token || null;
}

export function classifyTraffic(referrer: string, search: string, ownHost: string): TrafficSource {
  const utm = sanitiseUtm(new URLSearchParams(search).get('utm_source'));
  if (utm) return `utm-${utm}`;
  if (!referrer) return 'direct';
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return 'referral';
  }
  // Our own page (storage unavailable on a locale switch) is not a new source.
  if (host === ownHost.toLowerCase()) return 'direct';
  if (SEARCH_HOSTS.some((re) => re.test(host))) return 'organic';
  if (SOCIAL_HOSTS.some((re) => re.test(host))) return 'social';
  return 'referral';
}

let current: TrafficSource | null = null;

function isValid(value: string | null): value is TrafficSource {
  return value != null && /^(organic|social|direct|referral|utm-[a-z0-9_-]{1,32})$/.test(value);
}

/** The visit's class: memory → sessionStorage → classify now (first page load of the visit). */
export function trafficSource(): TrafficSource {
  if (current) return current;
  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY);
    if (isValid(stored)) return (current = stored);
  } catch {
    // Storage unavailable: classify and keep in memory only.
  }
  current = classifyTraffic(document.referrer, location.search, location.hostname);
  try {
    window.sessionStorage.setItem(SESSION_KEY, current);
  } catch {
    // ignore
  }
  return current;
}
