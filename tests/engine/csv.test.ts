import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeCsvBytes, dominantIntervalMinutes, parseDecimal, parseEleringCsv } from '../../src/engine/csv';

const iso = (s: string) => Date.parse(s) / 1000;
const fixture = (name: string) => readFileSync(join(__dirname, '..', 'fixtures', name), 'utf-8');
const lines = (...l: string[]) => l.join('\n');

describe('e-elering CSV parser (ported from Android EleringCsvParserTest)', () => {
  it('Estonian header with semicolons and comma decimals', () => {
    const r = parseEleringCsv(lines(
      'Algus;Lõpp;Tarbimine (kWh);Tootmine (kWh)',
      '01.09.2025 00:00;01.09.2025 01:00;0,235;0,000',
      '01.09.2025 01:00;01.09.2025 02:00;0,187;0,000',
    ));
    expect(r.readings).toHaveLength(2);
    expect(r.readings[0].start).toBe(iso('2025-08-31T21:00:00Z'));
    expect(r.readings[0].minutes).toBe(60);
    expect(r.readings[0].kwh.eq('0.235')).toBe(true);
  });

  it('Russian header is recognised', () => {
    const r = parseEleringCsv(lines(
      'Начало;Конец;Потребление (кВт·ч);Производство (кВт·ч)',
      '01.09.2025 00:00;01.09.2025 01:00;1,5;0,0',
    ));
    expect(r.readings).toHaveLength(1);
    expect(r.readings[0].kwh.eq('1.5')).toBe(true);
  });

  it('English header with plain commas and dot decimals', () => {
    const r = parseEleringCsv(lines(
      'Start,End,Consumption,Production',
      '2025-09-01 00:00,2025-09-01 01:00,0.235,0.0',
      '2025-09-01 01:00,2025-09-01 02:00,0.187,0.0',
    ));
    expect(r.readings).toHaveLength(2);
    expect(r.readings[1].kwh.eq('0.187')).toBe(true);
  });

  it('production column is ignored even when it comes first', () => {
    const r = parseEleringCsv(lines('Algus;Tootmine (kWh);Tarbimine (kWh)', '01.09.2025 00:00;9,999;0,250'));
    expect(r.readings).toHaveLength(1);
    expect(r.readings[0].kwh.eq('0.25')).toBe(true);
  });

  it('metadata lines before the header are skipped', () => {
    const r = parseEleringCsv(lines(
      'Mõõtepunkt: 38ZEE-12345678-A',
      'Periood: 01.09.2025 - 30.09.2025',
      'Algus;Lõpp;Tarbimine (kWh)',
      '01.09.2025 00:00;01.09.2025 01:00;0,235',
    ));
    expect(r.readings).toHaveLength(1);
  });

  it('quarter-hour rows get a 15-minute duration', () => {
    const r = parseEleringCsv(lines(
      'Algus;Lõpp;Tarbimine (kWh)',
      '01.09.2025 00:00;01.09.2025 00:15;0,05',
      '01.09.2025 00:15;01.09.2025 00:30;0,06',
      '01.09.2025 00:30;01.09.2025 00:45;0,07',
      '01.09.2025 00:45;01.09.2025 01:00;0,08',
    ));
    expect(r.readings.map((x) => x.minutes)).toEqual([15, 15, 15, 15]);
    expect(dominantIntervalMinutes(r.readings)).toBe(15);
  });

  it('duration is inferred when there is no end column', () => {
    const r = parseEleringCsv(lines('Kuupäev;Tarbimine (kWh)', '01.09.2025 00:00;0,05', '01.09.2025 00:15;0,06', '01.09.2025 00:30;0,07'));
    expect(r.readings.map((x) => x.minutes)).toEqual([15, 15, 15]);
  });

  it('thousands separators and quoted cells are tolerated', () => {
    const r = parseEleringCsv(lines('"Algus";"Tarbimine (kWh)"', '"01.09.2025 00:00";"1 234,56"'));
    expect(r.readings[0].kwh.eq('1234.56')).toBe(true);
  });

  it('missing intervals are recorded as gaps and never interpolated', () => {
    const r = parseEleringCsv(lines(
      'Algus;Lõpp;Tarbimine (kWh)',
      '01.09.2025 00:00;01.09.2025 01:00;0,1',
      '01.09.2025 03:00;01.09.2025 04:00;0,1',
    ));
    expect(r.readings).toHaveLength(2);
    expect(r.gaps).toEqual([{ start: iso('2025-08-31T22:00:00Z'), end: iso('2025-09-01T00:00:00Z') }]);
  });

  it('rows with empty consumption are skipped, not zeroed', () => {
    const r = parseEleringCsv(lines('Algus;Tarbimine (kWh)', '01.09.2025 00:00;0,1', '01.09.2025 01:00;', '01.09.2025 02:00;0,2'));
    expect(r.readings).toHaveLength(2);
    expect(r.skippedRows).toBe(1);
  });

  it('October duplicate hour maps to two distinct instants', () => {
    const r = parseEleringCsv(lines(
      'Algus;Tarbimine (kWh)',
      '26.10.2025 02:00;0,1',
      '26.10.2025 03:00;0,2',
      '26.10.2025 03:00;0,3',
      '26.10.2025 04:00;0,4',
    ));
    expect(r.readings.map((x) => x.start)).toEqual([
      iso('2025-10-25T23:00:00Z'), iso('2025-10-26T00:00:00Z'), iso('2025-10-26T01:00:00Z'), iso('2025-10-26T02:00:00Z'),
    ]);
    expect(r.readings.every((x) => x.minutes === 60)).toBe(true);
  });

  it('March missing hour is skipped, never shifted', () => {
    const r = parseEleringCsv(lines(
      'Algus;Tarbimine (kWh)',
      '30.03.2025 02:00;0,1',
      '30.03.2025 03:00;0,2',
      '30.03.2025 04:00;0,3',
    ));
    expect(r.readings).toHaveLength(2);
    expect(r.dstSkippedRows).toBe(1);
    expect(r.readings[1].start).toBe(iso('2025-03-30T01:00:00Z'));
  });

  it('decimal parsing handles both separator conventions', () => {
    expect(parseDecimal('1.234,5')!.eq('1234.5')).toBe(true);
    expect(parseDecimal('1,234.5')!.eq('1234.5')).toBe(true);
    expect(parseDecimal('0,5')!.eq('0.5')).toBe(true);
    expect(parseDecimal('1 000,25')!.eq('1000.25')).toBe(true);
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });
});

describe('error classes (spec §6.2)', () => {
  it('unknown header', () => {
    expect(parseEleringCsv('foo;bar\n1;2').error).toBe('unknown_header');
  });

  it('empty or unreadable', () => {
    expect(parseEleringCsv('').error).toBe('empty');
    expect(parseEleringCsv('Algus;Tarbimine (kWh)\nxx;yy').error).toBe('empty');
  });

  it('no consumption column — the only kWh column is production', () => {
    expect(parseEleringCsv('Kuupäev;Tootmine (kWh)\n01.09.2025 00:00;0,1').error).toBe('no_consumption_column');
  });

  it('not a CSV: a spreadsheet or other binary', () => {
    expect(decodeCsvBytes(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toBeNull();
    expect(decodeCsvBytes(new Uint8Array([0x41, 0, 0x42, 0]))).toBeNull();
    expect(decodeCsvBytes(new TextEncoder().encode('﻿Algus;Tarbimine'))).toContain('Algus');
  });
});

describe('real portal exports (anonymised fixtures from the Android repo)', () => {
  it('hourly export parses', () => {
    const r = parseEleringCsv(fixture('hourly.csv'));
    expect(r.error).toBeNull();
    expect(r.readings.length).toBeGreaterThan(20);
    expect(r.readings[0].start).toBe(iso('2025-12-31T22:00:00Z'));
    expect(dominantIntervalMinutes(r.readings)).toBe(60);
  });

  it('weekly export is recognised as weekly', () => {
    const r = parseEleringCsv(fixture('weekly.csv'));
    expect(r.error).toBe('empty');
    expect(r.resolution).toBe('weekly');
  });

  it('monthly export is recognised as monthly', () => {
    const r = parseEleringCsv(fixture('monthly.csv'));
    expect(r.error).toBe('empty');
    expect(r.resolution).toBe('monthly');
  });
});
