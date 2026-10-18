import BigLib from 'big.js';

/**
 * Decimal arithmetic for money and kWh (spec §11.1: no floating point).
 *
 * An isolated big.js constructor, so no other code can change its precision. The settings mirror
 * the Kotlin engine: divisions keep 12 decimal places, rounded half-up (WORKING_SCALE), and the
 * only rounding to cents happens at the output boundary (Money).
 */
export const D = BigLib();
D.DP = 12;
D.RM = 1; // ROUND_HALF_UP — same as java.math.RoundingMode.HALF_UP, away from zero on ties
D.NE = -30;
D.PE = 40;

export type Dec = BigLib.Big;

export const WORKING_SCALE = 12;
export const ZERO: Dec = D(0);
export const ONE: Dec = D(1);
export const HUNDRED: Dec = D(100);

const DECIMAL_LITERAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Parses a decimal from its literal; never goes through Number. Returns null when unreadable. */
export function dec(value: string | null | undefined): Dec | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!DECIMAL_LITERAL.test(text)) return null;
  return D(text);
}

/** Like [dec], but throws: for data the build itself produced. */
export function decStrict(value: string): Dec {
  const parsed = dec(value);
  if (parsed == null) throw new Error(`not a decimal: ${value}`);
  return parsed;
}

/** Integers only (counts, minutes) — safe to pass through Number. */
export function decInt(value: number): Dec {
  if (!Number.isInteger(value)) throw new Error(`not an integer: ${value}`);
  return D(value);
}

/** divide(x, scale, HALF_UP) as in java.math.BigDecimal. */
export function divScale(a: Dec, b: Dec, scale: number): Dec {
  const saved = D.DP;
  D.DP = scale;
  try {
    return a.div(b);
  } finally {
    D.DP = saved;
  }
}

export function sum(values: Iterable<Dec>): Dec {
  let acc = ZERO;
  for (const v of values) acc = acc.plus(v);
  return acc;
}

export function clamp(value: Dec, lo: Dec, hi: Dec): Dec {
  if (value.lt(lo)) return lo;
  if (value.gt(hi)) return hi;
  return value;
}

/** Money output boundary — the only places where cents are rounded (Kotlin Money). */
export const Money = {
  /** Cents → euros with two decimals, half-up. "To the cent" of the acceptance criteria. */
  centsToEuros(cents: Dec): Dec {
    return divScale(cents, HUNDRED, 2);
  },
  /** Cents → whole cents, half-up. For reconciliation with the reference script. */
  roundCents(cents: Dec): Dec {
    return cents.round(0, 1);
  },
  /** Rate for display: two decimals in cents per kWh. */
  rateForDisplay(centsPerKwh: Dec): Dec {
    return centsPerKwh.round(2, 1);
  },
  /** Elering €/MWh ex VAT → cents/kWh. Division by 10 is exact. */
  eurPerMwhToCentsPerKwh(eurPerMwh: Dec): Dec {
    return eurPerMwh.div(10);
  },
};
