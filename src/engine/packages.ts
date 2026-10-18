import type { Dec } from './decimal';
import { ONE, ZERO, clamp } from './decimal';
import { isDayTariff } from './calendar';
import type { LocalDateTime } from './time';

/**
 * A package definition (Android PackageDef, spec §5.2). Only the energy component is compared.
 * Every rate is cents per kWh EXCLUDING VAT; [monthlyFeeCents] is cents per month excluding VAT.
 */
interface Base {
  id: string;
  name: string;
  monthlyFeeCents: Dec;
}

export interface FixedPackage extends Base { type: 'fixed'; rateCentsPerKwh: Dec }
export interface DayNightPackage extends Base {
  type: 'day_night';
  dayRateCentsPerKwh: Dec;
  nightRateCentsPerKwh: Dec;
}
export interface SpotPackage extends Base { type: 'spot'; marginCentsPerKwh: Dec }
/** share × rate + (1 − share) × (spot + margin), per interval. */
export interface MixedPackage extends Base {
  type: 'mixed';
  rateCentsPerKwh: Dec;
  marginCentsPerKwh: Dec;
  fixedShare: Dec;
}
/** spot + margin in [spotMonths] (local calendar), rate otherwise. */
export interface SeasonalPackage extends Base {
  type: 'seasonal';
  rateCentsPerKwh: Dec;
  marginCentsPerKwh: Dec;
  spotMonths: ReadonlySet<number>;
}

export type PackageDef = FixedPackage | DayNightPackage | SpotPackage | MixedPackage | SeasonalPackage;
export type PackageType = PackageDef['type'];
export const PACKAGE_TYPES: readonly PackageType[] = ['fixed', 'day_night', 'spot', 'mixed', 'seasonal'];

/** Share clamped to 0..1: it comes from someone else's file; share 2 would make spot negative. */
export function effectiveShare(pkg: MixedPackage): Dec {
  return clamp(pkg.fixedShare, ZERO, ONE);
}

/**
 * Price of a kWh in one interval. [spot] is ignored by fixed and day/night but always passed —
 * every package is priced over the same grid and stays comparable.
 */
export function unitPriceCentsPerKwh(pkg: PackageDef, local: LocalDateTime, spot: Dec): Dec {
  switch (pkg.type) {
    case 'fixed':
      return pkg.rateCentsPerKwh;
    case 'day_night':
      return isDayTariff(local) ? pkg.dayRateCentsPerKwh : pkg.nightRateCentsPerKwh;
    case 'spot':
      return spot.plus(pkg.marginCentsPerKwh);
    case 'mixed': {
      const share = effectiveShare(pkg);
      return share.times(pkg.rateCentsPerKwh).plus(ONE.minus(share).times(spot.plus(pkg.marginCentsPerKwh)));
    }
    case 'seasonal':
      // Month by LOCAL time: the contract is written in Tallinn's calendar, not in UTC.
      return pkg.spotMonths.has(local.month) ? spot.plus(pkg.marginCentsPerKwh) : pkg.rateCentsPerKwh;
  }
}
