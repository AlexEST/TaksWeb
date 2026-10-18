/**
 * Site-wide settings. Everything that differs between environments or still awaits a decision
 * lives here, so the rest of the code never hard-codes it.
 */

export const SITE_URL = 'https://taksapp.ee';

/** Play package of the Android app (spec §15.10 — read from app/build.gradle.kts applicationId). */
export const PLAY_PACKAGE = 'io.github.alexest.taks';

/**
 * GoatCounter site code (spec §9). Empty → analytics is off and the CSP does not mention the
 * host at all. Set PUBLIC_GOATCOUNTER_CODE at build time once the GoatCounter site exists.
 */
export const GOATCOUNTER_CODE: string = (import.meta.env?.PUBLIC_GOATCOUNTER_CODE ?? '').trim();
export const GOATCOUNTER_ORIGIN = GOATCOUNTER_CODE ? `https://${GOATCOUNTER_CODE}.goatcounter.com` : '';

/**
 * Where the "send the header line" invitation points (spec §6.2). PLACEHOLDER: replace with the
 * address Alexander wants to receive these at.
 */
export const CONTACT_EMAIL = 'info@taksapp.ee';

export type Locale = 'et' | 'ru' | 'en';
export const LOCALES: readonly Locale[] = ['et', 'ru', 'en'];
export const DEFAULT_LOCALE: Locale = 'et';

/** Page paths per locale; Estonian is the root and the x-default (spec §8). */
export const HOME_PATH: Record<Locale, string> = { et: '/', ru: '/ru/', en: '/en/' };
export const PRIVACY_PATH: Record<Locale, string> = { et: '/privaatsus/', ru: '/ru/privacy/', en: '/en/privacy/' };

/** BCP 47 tags for <html lang>, Intl formatting and Open Graph. */
export const LANG_TAG: Record<Locale, string> = { et: 'et-EE', ru: 'ru-EE', en: 'en-GB' };
export const OG_LOCALE: Record<Locale, string> = { et: 'et_EE', ru: 'ru_RU', en: 'en_GB' };

/** Tagged Play link (spec §7): the medium carries the locale so ET and RU conversion separate. */
export function playUrl(locale: Locale): string {
  const referrer = `utm_source=taks_web&utm_medium=${locale}&utm_campaign=results`;
  return `https://play.google.com/store/apps/details?id=${PLAY_PACKAGE}&referrer=${encodeURIComponent(referrer)}`;
}
