/**
 * Demo profile labels. Must follow ANNUAL_KWH in scripts/build-demo.ts — the totals are
 * placeholders until Alexander decides them (spec §15.6).
 */
export const DEMO_PROFILES = ['apartment', 'house'] as const;
export type DemoProfile = (typeof DEMO_PROFILES)[number];

export const ANNUAL_KWH_LABEL = {
  et: { apartment: '2 000', house: '14 000' },
  ru: { apartment: '2 000', house: '14 000' },
  en: { apartment: '2,000', house: '14,000' },
} as const;
