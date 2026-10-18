// Milestone M1 exit (spec §13): a command-line run on a CSV prints the ranking, through exactly
// the code path the page uses — parser, period choice, archive months, grid, monthly sums, engine.
//
//   npm run rank -- <file.csv> [--current <catalogue id>]
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { computeResults } from '../src/engine/backtest';
import { parseCatalog, type RawCatalog } from '../src/engine/catalog';
import { priceIndexFrom, type PriceMonthFile, type RawPriceIndex } from '../src/engine/prices';
import { importConsumption } from '../src/engine/session';
import { parseLiteralJson } from './lib/literal-json';

const file = process.argv[2];
if (!file) {
  console.error('usage: npm run rank -- <file.csv> [--current <catalogue id>]');
  process.exit(2);
}
const currentArg = process.argv.indexOf('--current');
const DATA = resolve('public/data');

const catalog = parseCatalog(parseLiteralJson<RawCatalog>(readFileSync(join(DATA, 'catalog.json'), 'utf-8')));
const index = priceIndexFrom(JSON.parse(readFileSync(join(DATA, 'prices/ee/index.json'), 'utf-8')) as RawPriceIndex);

const started = performance.now();
const outcome = await importConsumption(new Uint8Array(readFileSync(file)), {
  index,
  month: async (ym) => {
    const f = JSON.parse(readFileSync(join(DATA, 'prices/ee', `${ym}.json`), 'utf-8')) as PriceMonthFile;
    return f;
  },
});
if (!outcome.ok) {
  console.error(`import failed: ${outcome.error}${outcome.resolution ? ` (${outcome.resolution} export)` : ''}`);
  process.exit(1);
}
const imported = performance.now();
const current = currentArg > 0 ? { catalogId: process.argv[currentArg + 1] } : null;
const view = computeResults(outcome.comparison, catalog, current);
const ranked = performance.now();

const s = outcome.summary;
console.log(`Period ${s.periodStart} … ${s.periodEndExclusive} (exclusive), ${s.months.length} months, ${s.totalKwh} kWh, ` +
  `${s.intervalMinutes}-min data, coverage ${s.coveragePercent}%${s.excludedTrailingMonth ? `, partial ${s.excludedTrailingMonth} excluded` : ''}`);
console.log(`Energy component only, VAT included, catalogue ${catalog.generatedAt}\n`);
const pad = (v: string, n: number) => v.padEnd(n).slice(0, n);
console.log(`${pad('#', 3)} ${pad('Package', 34)} ${pad('Supplier', 20)} ${pad('Type', 10)} ${'Total €'.padStart(10)} ${'€/month'.padStart(9)} ${'Δ €'.padStart(9)}`);
for (const r of view.rows) {
  console.log(`${pad(String(r.rank), 3)} ${pad(r.name + (r.isCurrent ? ' *' : ''), 34)} ${pad(r.supplier ?? '—', 20)} ${pad(r.type, 10)} ` +
    `${r.totalEuros.padStart(10)} ${r.avgPerMonthEuros.padStart(9)} ${(r.deltaEuros ?? '').padStart(9)}`);
}
for (const n of view.notCompared) console.log(`    not compared: ${n.supplier} / ${n.name} (${n.type})`);
if (view.savingEuros) console.log(`\nSwitching to the cheapest would have saved ${view.savingEuros} € (${view.savingPerMonthEuros} €/month).`);
console.log(`\nimport ${(imported - started).toFixed(0)} ms, ranking ${(ranked - imported).toFixed(0)} ms`);
