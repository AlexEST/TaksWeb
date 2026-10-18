import type { Locale } from '../../config';
import { CONTACT_EMAIL } from '../../config';
import type { ImportSummary } from '../../engine/backtest';
import type { Strings } from '../../i18n/text';
import { fill, monthsLabel } from '../../i18n/text';
import { formatKwh, formatMonth, formatPercent, formatPeriod } from '../format';

type HeadingRef = (el: HTMLElement | null) => void;

/** Summary before results (spec §6.2): period, total kWh, interval length, coverage. */
export function ImportCheck({ s, locale, summary, onShow, onAnother, headingRef }: {
  s: Strings;
  locale: Locale;
  summary: ImportSummary;
  onShow: () => void;
  onAnother: () => void;
  headingRef: HeadingRef;
}) {
  return (
    <section className="card" aria-labelledby="import-title">
      <h2 className="h2" id="import-title" ref={headingRef} tabIndex={-1}>{s.import.title}</h2>
      <SummaryGrid s={s} locale={locale} summary={summary} />
      <ul className="notes caption">
        {summary.excludedTrailingMonth && (
          <li>{fill(s.import.excluded, { month: capitalise(formatMonth(summary.excludedTrailingMonth, locale)) })}</li>
        )}
        {summary.partialDays && <li>{s.import.partialDays}</li>}
        {summary.gapCount > 0 && <li>{fill(s.import.gaps, { n: summary.gapCount })} · {s.import.noInterpolation}</li>}
      </ul>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={onShow}>{s.import.show}</button>
        <button type="button" className="btn btn-secondary" onClick={onAnother}>{s.import.another}</button>
      </div>
    </section>
  );
}

export function SummaryGrid({ s, locale, summary }: { s: Strings; locale: Locale; summary: ImportSummary }) {
  return (
    <dl className="summary-grid">
      <div>
        <dt>{s.import.period}</dt>
        <dd>
          <span className="num">{formatPeriod(summary.periodStart, summary.periodEndExclusive, locale)}</span>
          <br />
          <span className="caption">{monthsLabel(s, locale, summary.months.length)}</span>
        </dd>
      </div>
      <div>
        <dt>{s.import.consumption}</dt>
        <dd className="num number-m">{formatKwh(summary.totalKwh, locale, s.common.kwh)}</dd>
      </div>
      <div>
        <dt>{s.import.interval}</dt>
        <dd className="num number-m">{summary.intervalMinutes != null ? fill(s.import.intervalValue, { n: summary.intervalMinutes }) : '—'}</dd>
      </div>
      <div>
        <dt>{s.import.coverage}</dt>
        <dd>
          {summary.reliable
            ? <span className="num number-m">{formatPercent(summary.coveragePercent, locale)}</span>
            : <span className="badge badge-accent num">{formatPercent(summary.coveragePercent, locale)}</span>}
        </dd>
      </div>
    </dl>
  );
}

const ERROR_KEYS = ['not_csv', 'no_consumption_column', 'unknown_header', 'empty', 'too_large', 'too_short', 'too_old', 'prices_unavailable', 'generic'] as const;

/** One plain message per error class (spec §6.2). */
export function ImportError({ s, locale, error, resolution, archiveStart, onRetry, headingRef }: {
  s: Strings;
  locale: Locale;
  error: string;
  resolution: string | null;
  archiveStart: string | null;
  onRetry: () => void;
  headingRef: HeadingRef;
}) {
  const key = (ERROR_KEYS as readonly string[]).includes(error) ? (error as (typeof ERROR_KEYS)[number]) : 'generic';
  let message: string = s.error[key];
  if (error === 'empty' && resolution === 'weekly') message = s.error.weekly;
  if (error === 'empty' && resolution === 'monthly') message = s.error.monthly;
  if (error === 'too_old') message = fill(message, { month: archiveStart ? formatMonth(archiveStart, locale) : '' });
  const mailto = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Taks CSV header')}`;
  return (
    <section className="card" aria-labelledby="error-title" role="alert">
      <h2 className="h2" id="error-title" ref={headingRef} tabIndex={-1}>{s.error.title}</h2>
      <p>{message}</p>
      {error === 'unknown_header' && (
        <p>
          <a href={mailto}>{s.error.unknownHeaderAction}</a>
          <br />
          <span className="caption">{s.error.unknownHeaderNote}</span>
        </p>
      )}
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={onRetry}>{s.import.another}</button>
      </div>
    </section>
  );
}

export function capitalise(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}
