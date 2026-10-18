/// <reference lib="webworker" />
import type { Comparison } from '../engine/backtest';
import { computeResults, manualPackage } from '../engine/backtest';
import type { Catalog, RawCatalog } from '../engine/catalog';
import { isCatalogOutdated, parseCatalog } from '../engine/catalog';
import type { PriceIndex, PriceMonthFile, RawPriceIndex } from '../engine/prices';
import { priceIndexFrom } from '../engine/prices';
import { importConsumption } from '../engine/session';
import type { CatalogMeta, FromWorker, ToWorker } from './protocol';

/**
 * The calculation runs here, off the main thread (spec §4.3, §5.1). The file arrives as bytes from
 * the page, is parsed and priced in memory, and is never written anywhere. The only requests this
 * worker makes are same-origin reads of the catalogue, the price archive and the demo profiles.
 */
declare const self: DedicatedWorkerGlobalScope;

const DATA = '/data';
let catalogPromise: Promise<Catalog> | null = null;
let indexPromise: Promise<PriceIndex> | null = null;
const monthCache = new Map<string, Promise<PriceMonthFile | null>>();
let comparison: Comparison | null = null;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'omit' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return (await res.json()) as T;
}

/** The catalogue file carries every number as a string literal (scripts/fetch-catalog.ts). */
function catalog(): Promise<Catalog> {
  catalogPromise ??= getJson<RawCatalog>(`${DATA}/catalog.json`).then(parseCatalog);
  return catalogPromise;
}

function priceIndex(): Promise<PriceIndex> {
  indexPromise ??= getJson<RawPriceIndex>(`${DATA}/prices/ee/index.json`).then(priceIndexFrom);
  return indexPromise;
}

function month(ym: string): Promise<PriceMonthFile | null> {
  let p = monthCache.get(ym);
  if (!p) {
    p = getJson<PriceMonthFile>(`${DATA}/prices/ee/${ym}.json`).catch(() => null);
    monthCache.set(ym, p);
  }
  return p;
}

function catalogMeta(c: Catalog): CatalogMeta {
  return {
    generatedAt: c.generatedAt,
    outdated: isCatalogOutdated(c.generatedAt, Date.now()),
    options: c.entries.filter((e) => e.pkg).map((e) => ({ id: e.id, name: e.name, supplier: e.supplier, type: e.type })),
  };
}

function post(message: FromWorker): void {
  self.postMessage(message);
}

async function runImport(id: number, input: Uint8Array): Promise<void> {
  const started = performance.now();
  comparison = null;
  try {
    const [index, cat] = await Promise.all([priceIndex(), catalog()]);
    const outcome = await importConsumption(input, { index, month });
    if (!outcome.ok) {
      post({ type: 'imported', id, ok: false, error: outcome.error, resolution: outcome.resolution, archiveStart: index.months[0] ?? null });
      return;
    }
    comparison = outcome.comparison;
    post({ type: 'imported', id, ok: true, summary: outcome.summary, catalog: catalogMeta(cat), ms: Math.round(performance.now() - started) });
  } catch (err) {
    console.error(err);
    post({ type: 'imported', id, ok: false, error: 'generic', resolution: null, archiveStart: null });
  }
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'import':
      await runImport(msg.id, new Uint8Array(msg.bytes));
      break;
    case 'demo': {
      try {
        const res = await fetch(`${DATA}/demo/${msg.profile}.csv`);
        if (!res.ok) throw new Error(`demo ${res.status}`);
        await runImport(msg.id, new Uint8Array(await res.arrayBuffer()));
      } catch (err) {
        console.error(err);
        post({ type: 'imported', id: msg.id, ok: false, error: 'generic', resolution: null, archiveStart: null });
      }
      break;
    }
    case 'results': {
      if (!comparison) {
        post({ type: 'results', id: msg.id, ok: false, error: 'generic' });
        break;
      }
      const started = performance.now();
      const cat = await catalog();
      let current: Parameters<typeof computeResults>[2] = null;
      if (msg.current && 'manual' in msg.current) {
        const pkg = manualPackage(msg.current.manual, msg.current.name);
        if (typeof pkg === 'string') {
          post({ type: 'results', id: msg.id, ok: false, error: pkg });
          break;
        }
        current = { manual: pkg };
      } else if (msg.current) {
        current = { catalogId: msg.current.catalogId };
      }
      const view = computeResults(comparison, cat, current);
      post({ type: 'results', id: msg.id, ok: true, view, ms: Math.round(performance.now() - started) });
      break;
    }
    case 'reset':
      comparison = null;
      break;
  }
};
