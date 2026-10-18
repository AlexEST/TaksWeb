import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { D, decStrict } from '../../src/engine/decimal';
import type { MeterReading, PriceInterval } from '../../src/engine/intervals';
import type { PackageDef } from '../../src/engine/packages';

const GOLDEN = join(__dirname, '..', 'golden');

function rows(name: string): string[][] {
  return readFileSync(join(GOLDEN, name), 'utf-8').split('\n').slice(1)
    .filter((l) => l.trim() !== '').map((l) => l.trim().split(','));
}

export function goldenPrices(): PriceInterval[] {
  return rows('prices.csv').map(([t, m, c]) => ({ start: parseInt(t, 10), minutes: parseInt(m, 10), centsPerKwh: decStrict(c) }));
}

export function goldenConsumption(): MeterReading[] {
  return rows('consumption.csv').map(([t, m, k]) => ({ start: parseInt(t, 10), minutes: parseInt(m, 10), kwh: decStrict(k) }));
}

export interface GoldenMonth {
  month: string;
  energy_ex_vat_cents: string;
  energy_incl_vat_cents: string;
  fee_ex_vat_cents: string;
  fee_incl_vat_cents: string;
  kwh: string;
}

export interface GoldenExpected {
  period_start: string;
  period_end_exclusive: string;
  coverage_percent: string;
  total_covered_kwh: string;
  total_uncovered_kwh: string;
  packages: Array<{
    id: string;
    name: string;
    months: GoldenMonth[];
    total_ex_vat_cents: string;
    total_incl_vat_cents: string;
    total_ex_vat_euros: string;
    total_incl_vat_euros: string;
  }>;
}

export function goldenExpected(): GoldenExpected {
  return JSON.parse(readFileSync(join(GOLDEN, 'expected.json'), 'utf-8'));
}

/** Must match PACKAGES in build_golden.py and GoldenFixtures.kt in the Android repo. */
export function goldenPackages(): PackageDef[] {
  return [
    { id: 'spot-margin', name: 'Spot +0.80', type: 'spot', monthlyFeeCents: D(199), marginCentsPerKwh: D('0.80') },
    { id: 'spot-bare', name: 'Spot bare', type: 'spot', monthlyFeeCents: D(0), marginCentsPerKwh: D('0.00') },
    { id: 'fixed', name: 'Fixed 12.50', type: 'fixed', monthlyFeeCents: D(149), rateCentsPerKwh: D('12.50') },
    { id: 'daynight', name: 'Day/Night', type: 'day_night', monthlyFeeCents: D(179), dayRateCentsPerKwh: D('13.20'), nightRateCentsPerKwh: D('8.90') },
    { id: 'mixed', name: 'Mixed 50%', type: 'mixed', monthlyFeeCents: D(154), rateCentsPerKwh: D('13.367'), marginCentsPerKwh: D('0.446'), fixedShare: D('0.5') },
    { id: 'seasonal', name: 'Seasonal Apr-Sep', type: 'seasonal', monthlyFeeCents: D(165), rateCentsPerKwh: D('12.000'), marginCentsPerKwh: D('0.900'), spotMonths: new Set([4, 5, 6, 7, 8, 9]) },
  ];
}
