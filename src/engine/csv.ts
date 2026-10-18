import type { Dec } from './decimal';
import { dec } from './decimal';
import type { MeterReading } from './intervals';
import { endOf } from './intervals';
import { daysInMonth, localToUtcCandidates } from './time';

/**
 * Parser for the e-elering consumption export (spec §4.3). A port of Android EleringCsvParser
 * with the same tolerance rules on both platforms:
 *  - delimiters `;`, `,` and tab; quoted cells;
 *  - decimal comma, spaces (also non-breaking) as thousands separators;
 *  - ET/RU/EN headers in any case, metadata lines before the header;
 *  - 60- and 15-minute rows, also mixed;
 *  - a production column is read and ignored;
 *  - missing intervals are recorded as gaps, never interpolated;
 *  - local Europe/Tallinn time → UTC with both DST cases resolved explicitly.
 */

/** Why the file gave no readings — the four classes of spec §6.2. */
export type CsvErrorClass = 'not_csv' | 'no_consumption_column' | 'unknown_header' | 'empty';

/** The portal exports hourly, weekly and monthly files under the same name and header. */
export type CsvResolutionHint = 'weekly' | 'monthly' | null;

export interface DataGap {
  start: number;
  end: number;
}

export interface CsvParseResult {
  readings: MeterReading[];
  gaps: DataGap[];
  skippedRows: number;
  /** Rows dropped because their local time does not exist (the March DST gap). */
  dstSkippedRows: number;
  error: CsvErrorClass | null;
  resolution: CsvResolutionHint;
}

const MAX_INTERVAL_MINUTES = 60;
const DEFAULT_MINUTES = 60;

const WEEKLY_ROW = /^\d{1,2}\.\d{1,2}\s*[-–—]\s*\d{1,2}\.\d{1,2}\.\d{4}$/;
const MONTHLY_ROW = /^\p{L}{3,}\s*[-–—]\s*\d{2,4}$/u;

/** Order matters: production columns are excluded before consumption is searched. */
const PRODUCTION_KEYS = ['tootmine', 'производство', 'production', 'toodetud'];
const CONSUMPTION_KEYS = ['tarbimine', 'потребление', 'consumption', 'tarbitud', 'kwh', 'квт'];
const START_KEYS = ['algus', 'начало', 'start', 'kuupäev', 'kuupaev', 'дата', 'date', 'periood', 'период', 'time', 'aeg'];
const END_KEYS = ['lõpp', 'lopp', 'конец', 'end'];
const TIME_KEYS = START_KEYS;

interface LocalStamp {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

interface RawRow {
  start: number;
  end: number | null;
  kwh: Dec;
}

interface Columns {
  start: number;
  end: number | null;
  consumption: number;
}

/**
 * Bytes → text. A spreadsheet, archive or any other binary file is "not a CSV" (spec §6.2);
 * everything else is decoded as UTF-8, the encoding the portal exports in.
 */
export function decodeCsvBytes(bytes: Uint8Array): string | null {
  const head = bytes.subarray(0, Math.min(bytes.length, 4096));
  if (head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b) return null; // PK: xlsx/zip
  for (const b of head) if (b === 0) return null; // NUL: binary or UTF-16
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not valid UTF-8: an old Excel "CSV (Windows)" save. Estonian letters fit windows-1257.
    try {
      return new TextDecoder('windows-1257').decode(bytes);
    } catch {
      return null;
    }
  }
}

export function parseEleringCsv(text: string): CsvParseResult {
  const lines = text.split(/\r\n|\n|\r/)
    .map((l) => l.trim().replace(/^﻿/, ''))
    .filter((l) => l.length > 0);

  const empty = (error: CsvErrorClass): CsvParseResult => ({
    readings: [], gaps: [], skippedRows: 0, dstSkippedRows: 0, error, resolution: null,
  });

  if (lines.length === 0) return empty('empty');

  const headerIndex = lines.findIndex(looksLikeHeader);
  if (headerIndex < 0) return empty('unknown_header');

  const delimiter = detectDelimiter(lines[headerIndex]);
  const header = splitRow(lines[headerIndex], delimiter).map((h) => h.replace(/^"+|"+$/g, '').trim().toLowerCase());
  const columns = mapColumns(header);
  if (!columns) return empty('no_consumption_column');

  let skipped = 0;
  let dstSkipped = 0;
  let weeklyRows = 0;
  let monthlyRows = 0;
  const parsed: RawRow[] = [];
  let previous: number | null = null;

  for (const line of lines.slice(headerIndex + 1)) {
    const cells = splitRow(line, delimiter);
    if (cells.length <= columns.consumption) {
      skipped++;
      continue;
    }

    const localStart = parseLocalDateTime(cells[columns.start]);
    if (!localStart) {
      // An unreadable timestamp is the only clue to the export resolution: the header is the
      // same in all three portal variants.
      const cell = (cells[columns.start] ?? '').trim();
      if (WEEKLY_ROW.test(cell)) weeklyRows++;
      else if (MONTHLY_ROW.test(cell)) monthlyRows++;
      skipped++;
      continue;
    }

    const start = toInstant(localStart, previous);
    if (start == null) {
      // The March missing hour: this local time does not exist.
      dstSkipped++;
      skipped++;
      continue;
    }

    const kwh = parseDecimal(cells[columns.consumption]);
    if (kwh == null) {
      skipped++;
      previous = start;
      continue;
    }

    let end: number | null = null;
    if (columns.end != null) {
      const localEnd = parseLocalDateTime(cells[columns.end]);
      if (localEnd) end = toInstant(localEnd, start);
    }

    parsed.push({ start, end, kwh });
    previous = start;
  }

  const readings = buildReadings(parsed);
  // Resolution is diagnosed only for an empty result: single unreadable rows (a total, a note)
  // happen in hourly files too, and calling the file weekly because of them would be a lie.
  let resolution: CsvResolutionHint = null;
  if (readings.length === 0) {
    if (weeklyRows > monthlyRows && weeklyRows > 0) resolution = 'weekly';
    else if (monthlyRows > 0) resolution = 'monthly';
  }
  return {
    readings,
    gaps: findGaps(readings),
    skippedRows: skipped,
    dstSkippedRows: dstSkipped,
    error: readings.length === 0 ? 'empty' : null,
    resolution,
  };
}

/**
 * Duration from the "end" column, otherwise the distance to the next row, capped at 60 minutes:
 * a hole in the export must not pretend to be one long interval and hide the gap.
 */
function buildReadings(rows: RawRow[]): MeterReading[] {
  const sorted = [...rows].sort((a, b) => a.start - b.start);
  const out: MeterReading[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i];
    const explicit = row.end != null ? Math.trunc((row.end - row.start) / 60) : null;
    let inferred: number;
    if (explicit != null && explicit > 0) inferred = explicit;
    else if (i + 1 < sorted.length) inferred = Math.trunc((sorted[i + 1].start - row.start) / 60);
    else inferred = out.length > 0 ? out[out.length - 1].minutes : DEFAULT_MINUTES;
    const minutes = Math.min(Math.max(inferred, 1), MAX_INTERVAL_MINUTES);
    out.push({ start: row.start, minutes, kwh: row.kwh });
  }
  return out;
}

function findGaps(readings: MeterReading[]): DataGap[] {
  const gaps: DataGap[] = [];
  for (let i = 0; i < readings.length - 1; i++) {
    const end = endOf(readings[i]);
    const next = readings[i + 1].start;
    if (end < next) gaps.push({ start: end, end: next });
  }
  return gaps;
}

/**
 * Local time → UTC with explicit DST handling:
 *  - October, duplicated hour: two valid offsets. The first occurrence takes the EARLIER instant
 *    (EEST, +3), the second the LATER (EET, +2) — told apart by row order.
 *  - March, missing hour: no valid offset at all. Returns null: skip the row, never "fix" it.
 */
export function toInstant(local: LocalStamp, previous: number | null): number | null {
  const candidates = localToUtcCandidates(local.year, local.month, local.day, local.hour, local.minute, local.second);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const earlier = candidates[0];
  return previous == null || earlier > previous ? earlier : candidates[1];
}

function looksLikeHeader(line: string): boolean {
  const normalized = line.toLowerCase();
  return CONSUMPTION_KEYS.some((k) => normalized.includes(k)) && TIME_KEYS.some((k) => normalized.includes(k));
}

function mapColumns(header: string[]): Columns | null {
  // Production columns are excluded WHOLE: "Tootmine (kWh)" matches "kwh" as well as
  // "Tarbimine (kWh)" does and may come first.
  const excluded = new Set<number>();
  header.forEach((h, i) => {
    if (PRODUCTION_KEYS.some((k) => h.includes(k))) excluded.add(i);
  });

  let start = header.findIndex((h, i) => !excluded.has(i) && START_KEYS.some((k) => h.includes(k)));
  if (start < 0) start = 0;
  excluded.add(start);

  const endIndex = header.findIndex((h, i) => !excluded.has(i) && END_KEYS.some((k) => h.includes(k)));
  const end = endIndex < 0 ? null : endIndex;
  if (end != null) excluded.add(end);

  const consumption = header.findIndex((h, i) => !excluded.has(i) && CONSUMPTION_KEYS.some((k) => h.includes(k)));
  if (consumption < 0) return null;
  return { start, end, consumption };
}

function detectDelimiter(header: string): string {
  if (header.includes(';')) return ';';
  if (header.includes('\t')) return '\t';
  return ',';
}

/** Splits a row honouring quotes — Excel wraps cells that contain the delimiter. */
function splitRow(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else current += ch;
  }
  cells.push(current.trim());
  return cells;
}

const DATE_TIME_PATTERNS: Array<{ re: RegExp; order: 'dmy' | 'ymd' }> = [
  { re: /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})$/, order: 'dmy' },
  { re: /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})()$/, order: 'dmy' },
  { re: /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/, order: 'ymd' },
  { re: /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})()$/, order: 'ymd' },
  { re: /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})()$/, order: 'dmy' },
];
const DATE_PATTERNS: Array<{ re: RegExp; order: 'dmy' | 'ymd' }> = [
  { re: /^(\d{2})\.(\d{2})\.(\d{4})$/, order: 'dmy' },
  { re: /^(\d{4})-(\d{2})-(\d{2})$/, order: 'ymd' },
];

/**
 * Same formats as Android, resolved like java.time's SMART resolver: a day of 29–31 beyond the
 * month end is moved to the last valid day, and 24:00 is midnight of the next day.
 */
function parseLocalDateTime(raw: string | undefined): LocalStamp | null {
  const text = raw?.trim().replace(/^"+|"+$/g, '');
  if (!text) return null;
  const normalized = text.replace(/T/g, ' ').replace(/\s+/g, ' ');
  for (const { re, order } of DATE_TIME_PATTERNS) {
    const m = re.exec(normalized);
    if (m) return resolve(m, order, true);
  }
  for (const { re, order } of DATE_PATTERNS) {
    const m = re.exec(normalized);
    if (m) return resolve(m, order, false);
  }
  return null;
}

function resolve(m: RegExpExecArray, order: 'dmy' | 'ymd', withTime: boolean): LocalStamp | null {
  const a = parseInt(m[1], 10);
  const b = parseInt(m[2], 10);
  const c = parseInt(m[3], 10);
  const [year, month, rawDay] = order === 'dmy' ? [c, b, a] : [a, b, c];
  let hour = withTime ? parseInt(m[4], 10) : 0;
  const minute = withTime ? parseInt(m[5], 10) : 0;
  const second = withTime && m[6] ? parseInt(m[6], 10) : 0;
  if (month < 1 || month > 12 || rawDay < 1 || rawDay > 31) return null;
  if (minute > 59 || second > 59) return null;
  let day = Math.min(rawDay, daysInMonth(year, month));
  let y = year;
  let mo = month;
  if (hour === 24 && minute === 0 && second === 0) {
    hour = 0;
    const next = new Date(Date.UTC(y, mo - 1, day + 1));
    y = next.getUTCFullYear();
    mo = next.getUTCMonth() + 1;
    day = next.getUTCDate();
  } else if (hour > 23) {
    return null;
  }
  return { year: y, month: mo, day, hour, minute, second };
}

/**
 * Numbers: comma as decimal separator, spaces (also non-breaking) as thousands separators. When
 * both a dot and a comma appear, the LAST of them is the decimal separator.
 */
export function parseDecimal(raw: string | undefined): Dec | null {
  let text = raw?.trim().replace(/^"+|"+$/g, '');
  if (!text) return null;
  text = text.replace(/[   ]/g, '');
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    text = lastComma > lastDot ? text.replace(/\./g, '').replace(/,/g, '.') : text.replace(/,/g, '');
  } else if (lastComma >= 0) {
    text = text.replace(/,/g, '.');
  }
  return dec(text);
}

/** The interval length most rows use — 60 or 15 for the import summary. */
export function dominantIntervalMinutes(readings: readonly MeterReading[]): number | null {
  const counts = new Map<number, number>();
  for (const r of readings) counts.set(r.minutes, (counts.get(r.minutes) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = -1;
  for (const [minutes, count] of counts) {
    if (count > bestCount) {
      best = minutes;
      bestCount = count;
    }
  }
  return best;
}
