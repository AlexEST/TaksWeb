import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Locale } from '../config';
import type { DemoProfile } from '../demo';
import type { ImportSummary, ResultsView } from '../engine/backtest';
import { MAX_FILE_BYTES } from '../limits';
import type { Strings } from '../i18n/text';
import type { AnalyticsEvent } from './analytics';
import { trackEvent } from './analytics';
import { ImportCheck, ImportError } from './components/ImportCheck';
import { Results } from './components/Results';
import type { LandingController, LandingRequest } from './landing';
import type { CatalogMeta, CurrentSelection, FromWorker, ToWorker } from './protocol';

type State =
  | { kind: 'landing' }
  | { kind: 'reading' }
  | { kind: 'import'; summary: ImportSummary; catalog: CatalogMeta }
  | { kind: 'error'; error: string; resolution: string | null; archiveStart: string | null }
  | {
    kind: 'results';
    demo: DemoProfile | null;
    summary: ImportSummary;
    catalog: CatalogMeta;
    view: ResultsView;
    current: CurrentSelection;
    currentError: string | null;
    busy: boolean;
  };

type FailClass = Extract<AnalyticsEvent, { name: 'csv_fail' }>['errorClass'];

/** The four analytics error classes of spec §6.2; problems that are not the file's are not counted. */
function failClass(error: string): FailClass | null {
  switch (error) {
    case 'not_csv':
    case 'no_consumption_column':
    case 'unknown_header':
    case 'empty':
      return error;
    case 'too_large':
    case 'too_short':
    case 'too_old':
      return 'empty';
    default:
      return null;
  }
}

function monthsBucket(n: number): '1-3' | '4-6' | '7-12' {
  return n <= 3 ? '1-3' : n <= 6 ? '4-6' : '7-12';
}

export function App({ locale, s, landing }: { locale: Locale; s: Strings; landing: LandingController }) {
  const [state, setState] = useState<State>({ kind: 'landing' });
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const sourceRef = useRef<{ demo: DemoProfile | null }>({ demo: null });
  const counted = useRef({ csvOk: false, currentSet: false });
  const focusRef = useRef<HTMLElement | null>(null);
  /** Import summary waiting for its first results (demo path, or after "Show the comparison"). */
  const pending = useRef<{ summary: ImportSummary; catalog: CatalogMeta } | null>(null);

  const worker = useCallback((): Worker => {
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    }
    return workerRef.current;
  }, []);

  const send = useCallback((msg: ToWorker) => worker().postMessage(msg), [worker]);

  const requestResults = useCallback((current: CurrentSelection) => {
    const id = ++requestId.current;
    send({ type: 'results', id, current });
    return id;
  }, [send]);

  // Worker responses. Stale replies (an older request id) are dropped.
  useEffect(() => {
    const w = worker();
    const onMessage = (event: MessageEvent<FromWorker>) => {
      const msg = event.data;
      if (msg.id !== requestId.current) return;
      if (msg.type === 'imported') {
        if (!msg.ok) {
          const cls = failClass(msg.error);
          if (cls && !sourceRef.current.demo) trackEvent({ name: 'csv_fail', errorClass: cls });
          setState({ kind: 'error', error: msg.error, resolution: msg.resolution, archiveStart: msg.archiveStart });
          return;
        }
        if (sourceRef.current.demo) {
          // The demo path goes straight to results (spec §6: under 3 s).
          setState({ kind: 'reading' });
          pending.current = { summary: msg.summary, catalog: msg.catalog };
          requestResults(null);
        } else {
          setState({ kind: 'import', summary: msg.summary, catalog: msg.catalog });
        }
        return;
      }
      // results
      setState((prev) => {
        if (msg.ok) {
          const base = prev.kind === 'results' ? prev : null;
          const meta = base ? { summary: base.summary, catalog: base.catalog } : pending.current;
          if (!meta) return prev;
          return {
            kind: 'results',
            demo: sourceRef.current.demo,
            summary: meta.summary,
            catalog: meta.catalog,
            view: msg.view,
            current: base?.current ?? null,
            currentError: null,
            busy: false,
          };
        }
        if (prev.kind === 'results') return { ...prev, busy: false, currentError: msg.error };
        return { kind: 'error', error: 'generic', resolution: null, archiveStart: null };
      });
    };
    w.addEventListener('message', onMessage);
    return () => w.removeEventListener('message', onMessage);
  }, [worker, requestResults]);

  // Requests from the static landing.
  useEffect(() => landing.subscribe(async (request: LandingRequest) => {
    const id = ++requestId.current;
    counted.current = { csvOk: false, currentSet: false };
    if (request.kind === 'demo') {
      sourceRef.current = { demo: request.profile };
      setState({ kind: 'reading' });
      send({ type: 'demo', id, profile: request.profile });
      return;
    }
    sourceRef.current = { demo: null };
    if (request.file.size > MAX_FILE_BYTES) {
      trackEvent({ name: 'csv_fail', errorClass: 'empty' });
      setState({ kind: 'error', error: 'too_large', resolution: null, archiveStart: null });
      return;
    }
    setState({ kind: 'reading' });
    const bytes = await request.file.arrayBuffer();
    if (id !== requestId.current) return;
    // Transferred, not copied: the page keeps no reference to the file contents.
    worker().postMessage({ type: 'import', id, bytes } satisfies ToWorker, [bytes]);
  }), [landing, send, worker]);

  // Analytics for completed comparisons (spec §9): csv_ok only for real files, demo_run apart.
  useEffect(() => {
    if (state.kind !== 'results' || counted.current.csvOk) return;
    counted.current.csvOk = true;
    if (state.demo) trackEvent({ name: 'demo_run', profile: state.demo });
    else {
      const minutes = state.summary.intervalMinutes;
      trackEvent({
        name: 'csv_ok',
        interval: minutes === 60 || minutes === 15 ? minutes : 'other',
        months: monthsBucket(state.summary.months.length),
      });
    }
  }, [state]);

  useEffect(() => {
    document.body.dataset.state = state.kind === 'landing' ? 'landing' : state.kind === 'results' ? 'results' : 'import';
    if (state.kind !== 'landing') focusRef.current?.focus({ preventScroll: true });
    if (state.kind === 'import' || state.kind === 'error' || state.kind === 'reading') window.scrollTo({ top: 0 });
  }, [state.kind]);

  const startOver = useCallback(() => {
    ++requestId.current;
    send({ type: 'reset' });
    pending.current = null;
    landing.reset();
    setState({ kind: 'landing' });
    window.scrollTo({ top: 0 });
    document.getElementById('choose-file')?.focus({ preventScroll: true });
  }, [landing, send]);

  const showResults = useCallback(() => {
    if (state.kind !== 'import') return;
    pending.current = { summary: state.summary, catalog: state.catalog };
    requestResults(null);
  }, [state, requestResults]);

  const changeCurrent = useCallback((current: CurrentSelection) => {
    setState((prev) => (prev.kind === 'results' ? { ...prev, current, busy: true, currentError: null } : prev));
    if (current && !counted.current.currentSet) {
      counted.current.currentSet = true;
      trackEvent({ name: 'current_set' });
    }
    requestResults(current);
  }, [requestResults]);

  const headingRef = (el: HTMLElement | null) => { focusRef.current = el; };

  switch (state.kind) {
    case 'landing':
      return null;
    case 'reading':
      return <section className="card" aria-busy="true"><p className="h2" ref={headingRef} tabIndex={-1}>{s.import.reading}</p></section>;
    case 'error':
      return <ImportError s={s} locale={locale} error={state.error} resolution={state.resolution} archiveStart={state.archiveStart} onRetry={startOver} headingRef={headingRef} />;
    case 'import':
      return <ImportCheck s={s} locale={locale} summary={state.summary} onShow={showResults} onAnother={startOver} headingRef={headingRef} />;
    case 'results':
      return (
        <Results
          s={s}
          locale={locale}
          demo={state.demo}
          summary={state.summary}
          catalog={state.catalog}
          view={state.view}
          current={state.current}
          currentError={state.currentError}
          busy={state.busy}
          onCurrentChange={changeCurrent}
          onStartOver={startOver}
          headingRef={headingRef}
        />
      );
  }
}
