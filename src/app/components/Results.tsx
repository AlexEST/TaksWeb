import type { ComponentChildren } from 'preact';
import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Locale } from '../../config';
import { playUrl } from '../../config';
import type { DemoProfile } from '../../demo';
import type { ImportSummary, ManualPackageInput, ResultRow, ResultsView } from '../../engine/backtest';
import type { Strings } from '../../i18n/text';
import { fill, monthsLabel } from '../../i18n/text';
import { trackEvent } from '../analytics';
import { formatDate, formatDecimal, formatDeltaEuros, formatEuros, formatMonth, formatMonthShort, formatPercent } from '../format';
import type { CatalogMeta, CurrentSelection } from '../protocol';
import { SummaryGrid, capitalise } from './ImportCheck';

interface Props {
  s: Strings;
  locale: Locale;
  demo: DemoProfile | null;
  summary: ImportSummary;
  catalog: CatalogMeta;
  view: ResultsView;
  current: CurrentSelection;
  currentError: string | null;
  busy: boolean;
  onCurrentChange: (current: CurrentSelection) => void;
  onStartOver: () => void;
  headingRef: (el: HTMLElement | null) => void;
}

/** Like fill(), but placeholders become React nodes — a styled figure inside translated text. */
function fillNodes(template: string, nodes: Record<string, ComponentChildren>, textClass: string): ComponentChildren {
  return template.split(/(\{\w+\})/).filter((part) => part !== '').map((part, i) => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    if (key && key in nodes) return <Fragment key={i}>{nodes[key]}</Fragment>;
    return part.trim() ? <span key={i} className={textClass}>{part.trim()}</span> : null;
  });
}

function typeLabel(s: Strings, type: string): string {
  return (s.types as Record<string, string>)[type] ?? s.types.unknown;
}

export function Results(props: Props) {
  const { s, locale, demo, summary, catalog, view, onStartOver } = props;
  const months = monthsLabel(s, locale, view.months.length);
  return (
    <div className="stack">
      {demo && <span className="badge badge-accent demo-label">{s.results.demoLabel}</span>}
      <p className="question">{fill(s.results.question, { months })}</p>
      <Headline {...props} months={months} />
      <InfoStrip s={s} locale={locale} catalog={catalog} />
      <CurrentPackage {...props} />
      <Ranking s={s} locale={locale} view={view} />
      <Breakdown s={s} locale={locale} view={view} />
      <section className="card" aria-labelledby="summary-title">
        <h2 className="h2" id="summary-title">{s.import.title}</h2>
        <SummaryGrid s={s} locale={locale} summary={summary} />
        {summary.excludedTrailingMonth && (
          <p className="caption">{fill(s.import.excluded, { month: capitalise(formatMonth(summary.excludedTrailingMonth, locale)) })}</p>
        )}
      </section>
      <AndroidCta s={s} locale={locale} />
      <div className="actions">
        <button type="button" className="btn btn-secondary" onClick={onStartOver}>{s.results.startOver}</button>
      </div>
    </div>
  );
}

/** Cheapest package and its total; with a current package, how much less the visitor would have paid. */
function Headline({ s, locale, view, months, headingRef }: Props & { months: string }) {
  const winner = view.rows.find((r) => r.id === view.cheapestId);
  if (!winner) return null;
  const hasCurrent = view.currentId != null;
  const losing = hasCurrent && view.savingEuros != null && !/^0(\.0+)?$/.test(view.savingEuros);
  return (
    <section className="card headline" aria-labelledby="headline-title" aria-live="polite">
      <p className="overline" id="headline-title" ref={headingRef} tabIndex={-1}>{fill(s.results.cheapest, { period: months })}</p>
      <p className="h2 winner">
        {winner.name}
        <span className="caption"> · {winner.supplier ?? s.current.manualName} · {typeLabel(s, winner.type)}</span>
      </p>
      <p className="figure">
        {fillNodes(s.results.total, { amount: <span className="num number-l">{formatEuros(winner.totalEuros, locale)}</span> }, 'caption')}
        <span className="caption">· {fill(s.results.perMonthAvg, { amount: formatEuros(winner.avgPerMonthEuros, locale) })}</span>
      </p>
      {hasCurrent && losing && (
        <p className="verdict">
          <span className="badge badge-accent num">+{formatEuros(view.savingEuros!, locale)}</span>{' '}
          <span className="verdict-strong">
            {fill(s.results.saving, { amount: formatEuros(view.savingEuros!, locale), perMonth: formatEuros(view.savingPerMonthEuros!, locale) })}
          </span>
        </p>
      )}
      {hasCurrent && !losing && <p className="verdict verdict-strong">{fill(s.results.youAreCheapest, { n: view.rows.length })}</p>}
      {hasCurrent && losing && view.currentRank != null && (
        <p className="caption">{fill(s.results.rank, { rank: view.currentRank, n: view.rows.length })}</p>
      )}
      {hasCurrent && losing && view.savingNegligible && <p className="caption">{s.results.savingNegligible}</p>}
      {view.leadNegligible && <p className="caption">{s.results.leadNegligible}</p>}
      {!view.reliable && (
        <p><span className="badge badge-accent">{fill(s.results.coverageWarning, { percent: formatPercent(view.coveragePercent, locale) })}</span></p>
      )}
      <p className="caption">{fill(s.results.computedFor, { kwh: formatDecimal(view.totalKwh, locale), months })}</p>
    </section>
  );
}

/** Always visible with results (spec §6.3, §11.8). */
function InfoStrip({ s, locale, catalog }: { s: Strings; locale: Locale; catalog: CatalogMeta }) {
  return (
    <aside className="info-strip" aria-label={s.info.label}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></svg>
      <ul>
        <li>{s.info.energyOnly}</li>
        <li>{s.info.vat}</li>
        <li>
          {fill(s.info.priceDate, { date: formatDate(catalog.generatedAt, locale) })}
          {catalog.outdated && <> <span className="badge badge-accent">{s.catalog.outdated}</span></>}
        </li>
        <li>{s.info.notForecast}</li>
        <li>{s.info.verify}</li>
      </ul>
    </aside>
  );
}

const MANUAL = '__manual__';
const NONE = '';

function CurrentPackage({ s, catalog, current, currentError, busy, onCurrentChange }: Props) {
  const selected = current == null ? NONE : 'manual' in current ? MANUAL : current.catalogId;
  const [choice, setChoice] = useState<string>(selected);
  const [manual, setManual] = useState<ManualPackageInput>(
    current && 'manual' in current ? current.manual : { type: 'fixed', rate: '', nightRate: '', monthlyFeeEuros: '' },
  );
  const bySupplier = useMemo(() => {
    const groups = new Map<string, CatalogMeta['options']>();
    for (const o of catalog.options) groups.set(o.supplier, [...(groups.get(o.supplier) ?? []), o]);
    return [...groups.entries()];
  }, [catalog.options]);

  const onSelect = (value: string) => {
    setChoice(value);
    if (value === MANUAL) return;
    onCurrentChange(value === NONE ? null : { catalogId: value });
  };

  const errorText = currentError === 'number' ? s.current.errNumber
    : currentError === 'rate' ? s.current.errRate
    : currentError === 'fee' ? s.current.errFee
    : null;

  return (
    <section className="card" aria-labelledby="current-title">
      <h2 className="h2" id="current-title">{s.current.title}</h2>
      <p className="caption">{s.current.hint}</p>
      <div className="field">
        <label className="visually-hidden" htmlFor="current-select">{s.current.title}</label>
        <select id="current-select" value={choice} onChange={(e) => onSelect((e.currentTarget as HTMLSelectElement).value)} disabled={busy}>
          <option value={NONE}>{s.current.none}</option>
          {bySupplier.map(([supplier, options]) => (
            <optgroup key={supplier} label={supplier}>
              {options.map((o) => <option key={o.id} value={o.id}>{o.name} · {typeLabel(s, o.type)}</option>)}
            </optgroup>
          ))}
          <option value={MANUAL}>{s.current.manual}</option>
        </select>
      </div>
      {choice === MANUAL && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onCurrentChange({ manual, name: s.current.manualName });
          }}
        >
          <div className="form-grid">
            <div className="field">
              <label htmlFor="manual-type">{s.current.type}</label>
              <select id="manual-type" value={manual.type} onChange={(e) => setManual({ ...manual, type: (e.currentTarget as HTMLSelectElement).value as ManualPackageInput['type'] })}>
                <option value="fixed">{s.types.fixed}</option>
                <option value="spot">{s.types.spot}</option>
                <option value="day_night">{s.types.day_night}</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="manual-rate">{manual.type === 'spot' ? s.current.margin : manual.type === 'day_night' ? s.current.dayRate : s.current.rate}</label>
              <input id="manual-rate" type="text" inputMode="decimal" autoComplete="off" value={manual.rate} onInput={(e) => setManual({ ...manual, rate: (e.currentTarget as HTMLInputElement).value })} />
            </div>
            {manual.type === 'day_night' && (
              <div className="field">
                <label htmlFor="manual-night">{s.current.nightRate}</label>
                <input id="manual-night" type="text" inputMode="decimal" autoComplete="off" value={manual.nightRate ?? ''} onInput={(e) => setManual({ ...manual, nightRate: (e.currentTarget as HTMLInputElement).value })} />
              </div>
            )}
            <div className="field">
              <label htmlFor="manual-fee">{s.current.fee}</label>
              <input id="manual-fee" type="text" inputMode="decimal" autoComplete="off" value={manual.monthlyFeeEuros} onInput={(e) => setManual({ ...manual, monthlyFeeEuros: (e.currentTarget as HTMLInputElement).value })} />
            </div>
          </div>
          <p className="caption">{s.current.exclVat}</p>
          {errorText && <p className="error-text" role="alert">{errorText}</p>}
          <div className="actions">
            <button type="submit" className="btn btn-secondary" disabled={busy}>{s.current.apply}</button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Every comparable package, cheapest first, with Paber backtest bars (spec §6.3). */
function Ranking({ s, locale, view }: { s: Strings; locale: Locale; view: ResultsView }) {
  const [type, setType] = useState('');
  const [maxMonths, setMaxMonths] = useState('');
  const types = useMemo(() => [...new Set(view.rows.map((r) => r.type))], [view.rows]);
  const lengths = useMemo(
    () => [...new Set(view.rows.map((r) => r.contractMonths).filter((m): m is number => m != null))].sort((a, b) => a - b),
    [view.rows],
  );
  const rows = view.rows.filter((r) => r.isCurrent || (
    (!type || r.type === type) && (!maxMonths || r.contractMonths == null || r.contractMonths <= parseInt(maxMonths, 10))
  ));
  const cheapest = view.rows[0];
  const priciest = view.rows[view.rows.length - 1];

  return (
    <section className="card" aria-labelledby="ranking-title">
      <h2 className="h2" id="ranking-title">{s.ranking.title}</h2>
      {cheapest && priciest && (
        <p className="caption">{fill(s.ranking.barsSummary, {
          cheapest: cheapest.name, min: formatEuros(cheapest.totalEuros, locale),
          priciest: priciest.name, max: formatEuros(priciest.totalEuros, locale),
        })}</p>
      )}
      <div className="filters">
        <div className="field">
          <label htmlFor="filter-type">{s.ranking.filterType}</label>
          <select id="filter-type" value={type} onChange={(e) => setType((e.currentTarget as HTMLSelectElement).value)}>
            <option value="">{s.ranking.allTypes}</option>
            {types.map((t) => <option key={t} value={t}>{typeLabel(s, t)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="filter-contract">{s.ranking.filterContract}</label>
          <select id="filter-contract" value={maxMonths} onChange={(e) => setMaxMonths((e.currentTarget as HTMLSelectElement).value)}>
            <option value="">{s.ranking.anyLength}</option>
            {lengths.map((m) => <option key={m} value={m}>{fill(s.ranking.upTo, { months: monthsLabel(s, locale, m) })}</option>)}
          </select>
        </div>
      </div>
      {rows.length < view.rows.length && <p className="caption">{fill(s.ranking.shown, { shown: rows.length, total: view.rows.length })}</p>}
      {rows.length === 0
        ? <p>{s.ranking.empty}</p>
        : <ol className="ranking">{rows.map((r) => <RankingRow key={r.id} s={s} locale={locale} row={r} winner={r.id === view.cheapestId} />)}</ol>}
      {view.notCompared.length > 0 && (
        <div className="not-compared caption">
          <span className="overline">{s.ranking.notCompared}</span>
          <ul>
            {view.notCompared.map((n) => (
              <li key={n.id}>
                {n.supplier} · {n.name} — {(s.ranking as Record<string, string>)[n.reason] ?? s.ranking.incomplete} · <a href={n.sourceUrl} rel="noopener noreferrer" target="_blank">{s.ranking.source}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RankingRow({ s, locale, row, winner }: { s: Strings; locale: Locale; row: ResultRow; winner: boolean }) {
  const width = Math.max(0.5, row.barRatio * 100);
  const contract = row.contractMonths != null ? monthsLabel(s, locale, row.contractMonths) : row.isManual ? null : s.ranking.noTerm;
  return (
    <li>
      <div className="row-head">
        <span className="row-name">
          <span className="rank num">{row.rank}.</span>
          {row.name}
          {(winner || row.isCurrent) && (
            <span className="row-badges">
              {winner && <span className="badge badge-plain">{s.ranking.badgeCheapest}</span>}
              {row.isCurrent && <span className="badge badge-plain">{s.ranking.badgeCurrent}</span>}
            </span>
          )}
        </span>
        <span className="row-total num number-m">{formatEuros(row.totalEuros, locale)}</span>
      </div>
      <div className="row-meta caption">
        <span>{row.supplier ?? s.current.manualName}</span>
        <span>{typeLabel(s, row.type)}</span>
        {contract && <span>{s.ranking.contract}: {contract}</span>}
        {row.sourceUrl && <a href={row.sourceUrl} rel="noopener noreferrer" target="_blank">{s.ranking.source}</a>}
        {row.fetchedAt && <span>{fill(row.supplierStale ? s.ranking.stale : s.ranking.priceDate, { date: formatDate(row.fetchedAt, locale) })}</span>}
      </div>
      <svg className="bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <rect className="track" x="0" y="0" width="100" height="8" rx="4" />
        <rect className={winner ? 'fill winner' : 'fill'} x="0" y="0" width={width} height="8" rx="4" />
      </svg>
      <div className="row-numbers">
        <span>{s.ranking.colPerMonth}: <span className="num">{formatEuros(row.avgPerMonthEuros, locale)}</span></span>
        {row.deltaEuros != null && (
          <span>
            {row.deltaBase === 'current' ? s.ranking.vsCurrent : s.ranking.vsCheapest}:{' '}
            <span className="num">{formatDeltaEuros(row.deltaEuros, locale)}</span>
          </span>
        )}
      </div>
    </li>
  );
}

/** Top 3 plus the current package by month: grouped bars and the same numbers as a table. */
function Breakdown({ s, locale, view }: { s: Strings; locale: Locale; view: ResultsView }) {
  const { series, months } = view.breakdown;
  if (series.length === 0 || months.length === 0) return null;
  const group = 10 + series.length * 9;
  const height = 120;
  const width = months.length * group;
  let peak = { month: months[0], value: series[0].values[0], name: series[0].name, ratio: -1 };
  series.forEach((se) => se.ratios.forEach((r, i) => {
    if (r > peak.ratio && se.values[i] != null) peak = { month: months[i], value: se.values[i], name: se.name, ratio: r };
  }));
  return (
    <section className="card" aria-labelledby="breakdown-title">
      <h2 className="h2" id="breakdown-title">{s.breakdown.title}</h2>
      <p className="caption">{s.breakdown.subtitle}</p>
      <p className="caption">{fill(s.breakdown.summary, {
        count: series.length,
        month: formatMonth(peak.month, locale),
        value: peak.value ? formatEuros(peak.value, locale) : s.breakdown.noData,
        name: peak.name,
      })}</p>
      <svg className="breakdown-chart" viewBox={`0 0 ${width} ${height + 16}`} aria-hidden="true" focusable="false">
        <line x1="0" y1={height} x2={width} y2={height} />
        {months.map((m, i) => (
          <g key={m} transform={`translate(${i * group + 5} 0)`}>
            {series.map((se, k) => {
              const h = Math.max(se.values[i] == null ? 0 : 1, se.ratios[i] * (height - 4));
              return <rect key={se.id} className={`s${k}`} x={k * 9} y={height - h} width="7" height={h} rx="2" />;
            })}
            <text className="axis" x={(series.length * 9) / 2} y={height + 12} text-anchor="middle">{formatMonthShort(m, locale)}</text>
          </g>
        ))}
      </svg>
      <div className="legend">
        {series.map((se, k) => (
          <span key={se.id}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><rect className={`s${k}`} width="10" height="10" rx="2" /></svg>
            {se.name}{se.isCurrent ? ` (${s.ranking.badgeCurrent.toLowerCase()})` : ''}
          </span>
        ))}
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{s.breakdown.month}</th>
              {series.map((se) => <th key={se.id} scope="col">{se.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {months.map((m, i) => (
              <tr key={m}>
                <th scope="row">{capitalise(formatMonth(m, locale))}</th>
                {series.map((se) => <td key={se.id} className="num">{se.values[i] != null ? formatEuros(se.values[i]!, locale) : '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isDesktop(): boolean {
  return window.matchMedia('(min-width: 900px)').matches || navigator.maxTouchPoints === 0;
}

/** Offered only after a result, for what the web cannot do (spec §7). The one primary action here. */
function AndroidCta({ s, locale }: { s: Strings; locale: Locale }) {
  const [env] = useState(() => ({ ios: isIos(), desktop: isDesktop() }));
  const qrRef = useRef<HTMLDivElement | null>(null);
  const showQr = !env.ios && env.desktop;

  useEffect(() => {
    if (!showQr || !qrRef.current) return;
    const template = document.getElementById('qr-template') as HTMLTemplateElement | null;
    if (template && !qrRef.current.firstChild) {
      qrRef.current.appendChild(template.content.cloneNode(true));
      trackEvent({ name: 'qr_shown', locale });
    }
  }, [showQr, locale]);

  const check = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" /></svg>;
  return (
    <section className="card cta" aria-labelledby="cta-title">
      <h2 className="h2" id="cta-title">{s.cta.title}</h2>
      <p>{s.cta.body}</p>
      <ul className="features">
        <li>{check}<span>{s.cta.f1}</span></li>
        <li>{check}<span>{s.cta.f2}</span></li>
        <li>{check}<span>{s.cta.f3}</span></li>
      </ul>
      {env.ios ? (
        <p className="verdict-strong">{s.cta.ios}</p>
      ) : (
        <div className="cta-row">
          <a className="btn btn-primary" href={playUrl(locale)} rel="noopener" onClick={() => trackEvent({ name: 'play_click', locale })}>{s.cta.button}</a>
          {showQr && (
            <div className="qr">
              <div ref={qrRef} />
              <p className="caption">{s.cta.qr}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
