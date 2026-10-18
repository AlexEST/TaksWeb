/**
 * JSON.parse that keeps every number as its ORIGINAL literal string (TC39 "JSON.parse source text
 * access", Node ≥ 21). Prices therefore never pass through floating point: "13.90" stays "13.90".
 */
export function parseLiteralJson<T = unknown>(text: string): T {
  return JSON.parse(text, function reviver(this: unknown, _key: string, value: unknown, context?: { source?: string }) {
    if (typeof value === 'number') {
      if (!context || typeof context.source !== 'string') {
        throw new Error('JSON.parse source text access is unavailable — use Node 22 or newer');
      }
      return context.source;
    }
    return value;
  } as (this: unknown, key: string, value: unknown) => unknown) as T;
}

export const USER_AGENT = 'taks-web-build/1.0 (+https://github.com/AlexEST/taks-web)';
