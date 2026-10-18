import type { ImportSummary, ManualPackageError, ManualPackageInput, ResultsView } from '../engine/backtest';
import type { CsvResolutionHint } from '../engine/csv';
import type { ImportError } from '../engine/session';
import type { DemoProfile } from '../demo';

/** Messages between the page and the calculation worker. */

export type CurrentSelection =
  | null
  | { catalogId: string }
  | { manual: ManualPackageInput; name: string };

export type ToWorker =
  | { type: 'import'; id: number; bytes: ArrayBuffer }
  | { type: 'demo'; id: number; profile: DemoProfile }
  | { type: 'results'; id: number; current: CurrentSelection }
  | { type: 'reset' };

export interface CatalogMeta {
  generatedAt: string;
  outdated: boolean;
  /** Comparable catalogue packages, for the current-package picker. */
  options: Array<{ id: string; name: string; supplier: string; type: string }>;
}

export type FromWorker =
  | { type: 'imported'; id: number; ok: true; summary: ImportSummary; catalog: CatalogMeta; ms: number }
  | { type: 'imported'; id: number; ok: false; error: ImportError | 'generic'; resolution: CsvResolutionHint; archiveStart: string | null }
  | { type: 'results'; id: number; ok: true; view: ResultsView; ms: number }
  | { type: 'results'; id: number; ok: false; error: ManualPackageError | 'generic' };
