import type { Dec } from './decimal';
import { dec } from './decimal';
import type { PackageDef, PackageType } from './packages';
import { PACKAGE_TYPES } from './packages';

/**
 * Package catalogue, `taks-catalog` schema 2 (spec §4.1).
 *
 * The build rewrites every JSON number as its original literal string (scripts/fetch-catalog.mjs),
 * so prices never pass through floating point. This module accepts only those strings.
 */

export const SUPPORTED_SCHEMA_VERSION = 2;
/** A catalogue older than this is flagged "outdated", as in Android. */
export const CATALOG_STALE_AFTER_DAYS = 14;

type Literal = string | null | undefined;

export interface RawCatalogPackage {
  id?: Literal;
  name?: Literal;
  type?: Literal;
  rate_cents_kwh?: Literal;
  margin_cents_kwh?: Literal;
  day_rate_cents_kwh?: Literal;
  night_rate_cents_kwh?: Literal;
  fixed_share?: Literal;
  spot_months?: Literal[] | null;
  monthly_fee_cents?: Literal;
  contract_months?: Literal;
  source_url?: Literal;
  fetched_at?: Literal;
  [key: string]: unknown;
}

export interface RawCatalog {
  schema_version: Literal;
  generated_at: Literal;
  suppliers: Array<{ name?: Literal; stale?: boolean; packages?: RawCatalogPackage[] }>;
}

export type NotComparedReason = 'unknown_type' | 'incomplete';

export interface CatalogEntry {
  /** Unique across suppliers. */
  id: string;
  supplier: string;
  name: string;
  /** Type as published — may be a value this build does not know. */
  type: string;
  contractMonths: number | null;
  sourceUrl: string;
  fetchedAt: string;
  /** Supplier-level `stale: true`: show "price as of fetched_at" instead of hiding the row. */
  supplierStale: boolean;
  /** Present when the package can be priced; otherwise see [notComparedReason]. */
  pkg: PackageDef | null;
  notComparedReason: NotComparedReason | null;
}

export interface Catalog {
  schemaVersion: number;
  generatedAt: string;
  entries: CatalogEntry[];
  /** Records without the fields needed to show them at all (name, source). */
  skipped: number;
}

function text(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 && t !== 'null' ? t : null;
}

function money(v: unknown): Dec | null {
  return typeof v === 'string' ? dec(v) : null;
}

function intOrNull(v: unknown): number | null {
  const t = text(v);
  if (t == null || !/^\d+$/.test(t)) return null;
  return parseInt(t, 10);
}

function slug(value: string): string {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Strict on the document, lenient on records — the Android rule: another schema version may
 * redefine what a price field means, so it is refused whole; one broken record only drops out.
 * The web adds one rule (spec §4.1, §11.11): a record with an unknown `type`, or one missing the
 * rates its type needs, is not dropped silently but listed as "not compared" with its source.
 */
export function parseCatalog(raw: RawCatalog): Catalog {
  const version = intOrNull(raw.schema_version);
  if (version == null) throw new Error('catalog has no schema_version');
  if (version > SUPPORTED_SCHEMA_VERSION) {
    throw new Error(`catalog schema_version=${version}, supported up to ${SUPPORTED_SCHEMA_VERSION}`);
  }
  const generatedAt = text(raw.generated_at);
  if (!generatedAt || Number.isNaN(Date.parse(generatedAt))) throw new Error('catalog has no readable generated_at');

  const entries: CatalogEntry[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const supplierObj of raw.suppliers ?? []) {
    const supplier = text(supplierObj.name);
    const packages = supplierObj.packages ?? [];
    if (!supplier) {
      skipped += packages.length;
      continue;
    }
    for (const p of packages) {
      const entry = parseEntry(supplier, supplierObj.stale === true, p);
      if (!entry || seen.has(entry.id)) {
        skipped++;
        continue;
      }
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  return { schemaVersion: version, generatedAt, entries, skipped };
}

function parseEntry(supplier: string, supplierStale: boolean, p: RawCatalogPackage): CatalogEntry | null {
  const catalogId = text(p.id);
  const name = text(p.name);
  const sourceUrl = text(p.source_url);
  const fetchedAt = text(p.fetched_at);
  if (!catalogId || !name || !sourceUrl || !fetchedAt || !/^https?:\/\//.test(sourceUrl)) return null;

  const rawType = (text(p.type) ?? '').toLowerCase();
  const type = rawType === 'daynight' ? 'day_night' : rawType;
  const id = `${slug(supplier)}--${slug(catalogId)}`;
  const base = {
    id,
    supplier,
    name,
    type: type || 'unknown',
    contractMonths: intOrNull(p.contract_months),
    sourceUrl,
    fetchedAt,
    supplierStale,
  };

  if (!(PACKAGE_TYPES as readonly string[]).includes(type)) {
    return { ...base, pkg: null, notComparedReason: 'unknown_type' };
  }
  const pkg = buildPackage(id, name, type as PackageType, p);
  return pkg
    ? { ...base, pkg, notComparedReason: null }
    : { ...base, pkg: null, notComparedReason: 'incomplete' };
}

/**
 * Rates without which a type is meaningless. A package missing its rate would be priced as free
 * and win — Android refuses such records, and so does the web (listed as not compared).
 */
function buildPackage(id: string, name: string, type: PackageType, p: RawCatalogPackage): PackageDef | null {
  const fee = money(p.monthly_fee_cents);
  if (fee == null || fee.lt(0)) return null;
  const rate = money(p.rate_cents_kwh);
  const margin = money(p.margin_cents_kwh);
  const day = money(p.day_rate_cents_kwh);
  const night = money(p.night_rate_cents_kwh);
  const share = money(p.fixed_share);
  const base = { id, name, monthlyFeeCents: fee };

  switch (type) {
    case 'fixed':
      return rate ? { ...base, type, rateCentsPerKwh: rate } : null;
    case 'day_night':
      return day && night ? { ...base, type, dayRateCentsPerKwh: day, nightRateCentsPerKwh: night } : null;
    case 'spot':
      return margin ? { ...base, type, marginCentsPerKwh: margin } : null;
    case 'mixed':
      return rate && margin && share
        ? { ...base, type, rateCentsPerKwh: rate, marginCentsPerKwh: margin, fixedShare: share }
        : null;
    case 'seasonal': {
      // Strict, as Android after its fix: an unreadable or empty month list would turn a seasonal
      // package into a year-round fixed one — confidently wrong.
      const months = parseSpotMonths(p.spot_months);
      return rate && margin && months
        ? { ...base, type, rateCentsPerKwh: rate, marginCentsPerKwh: margin, spotMonths: months }
        : null;
    }
  }
}

function parseSpotMonths(v: unknown): Set<number> | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  const out = new Set<number>();
  for (const item of v) {
    const n = intOrNull(item);
    if (n == null || n < 1 || n > 12) return null;
    out.add(n);
  }
  return out;
}

/** Days between generation and [now]; > 14 → the "catalogue outdated" badge. */
export function catalogAgeDays(generatedAt: string, nowMs: number): number {
  return Math.floor((nowMs - Date.parse(generatedAt)) / 86_400_000);
}

export function isCatalogOutdated(generatedAt: string, nowMs: number): boolean {
  return catalogAgeDays(generatedAt, nowMs) > CATALOG_STALE_AFTER_DAYS;
}
