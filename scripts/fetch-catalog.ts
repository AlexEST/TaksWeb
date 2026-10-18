// Step 1 of the daily build (spec §3): copy catalog.json from AlexEST/taks-catalog into the site's
// data folder, with every number rewritten as its literal string (no floats in the browser).
// Validates it with the same parser the page uses; a broken or newer-schema catalogue fails the
// build, so the previous site stays live.
//
//   tsx scripts/fetch-catalog.ts [local-path-or-url]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseCatalog, type RawCatalog } from '../src/engine/catalog';
import { USER_AGENT, parseLiteralJson } from './lib/literal-json';

const DEFAULT_SOURCE = 'https://raw.githubusercontent.com/AlexEST/taks-catalog/main/catalog.json';
const OUT = resolve('public/data/catalog.json');

async function load(source: string): Promise<string> {
  if (!/^https?:\/\//.test(source)) return readFileSync(source, 'utf-8');
  const res = await fetch(source, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`catalog responded ${res.status}`);
  return res.text();
}

const source = process.argv[2] ?? DEFAULT_SOURCE;
const raw = parseLiteralJson<RawCatalog>(await load(source));
const catalog = parseCatalog(raw);
const comparable = catalog.entries.filter((e) => e.pkg).length;
if (comparable === 0) throw new Error('catalog has no comparable package');

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(raw) + '\n');
console.log(`catalog ${catalog.generatedAt}: ${catalog.entries.length} packages, ${comparable} comparable, ${catalog.skipped} skipped → ${OUT}`);
for (const e of catalog.entries.filter((x) => !x.pkg)) console.log(`  not compared: ${e.supplier} / ${e.name} (${e.type}, ${e.notComparedReason})`);
