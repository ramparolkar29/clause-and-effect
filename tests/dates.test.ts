import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  addMonths,
  compareDates,
  daysBetween,
  minDate,
  parseIso,
  subDays,
} from '../src/core/dates';

describe('date math', () => {
  it('clamps month-end when adding months', () => {
    assert.equal(addMonths('2025-01-31', 1), '2025-02-28');
  });

  it('handles leap years', () => {
    assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
  });

  it('adds a full year from a mid-month date', () => {
    assert.equal(addMonths('2025-12-20', 12), '2026-12-20');
  });

  it('subtracts days across a month boundary', () => {
    assert.equal(subDays('2026-11-20', 30), '2026-10-21');
  });

  it('counts whole days between dates in both directions', () => {
    assert.equal(daysBetween('2026-11-17', '2026-11-20'), 3);
    assert.equal(daysBetween('2026-11-20', '2026-11-17'), -3);
  });

  it('adds days across a year boundary', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  });

  it('rejects impossible calendar dates', () => {
    assert.throws(() => parseIso('2025-02-30'), /Impossible/);
    assert.throws(() => parseIso('17-11-2026'), /ISO date/);
  });

  it('compares and minimises ISO dates', () => {
    assert.equal(compareDates('2026-01-01', '2026-01-02'), -1);
    assert.equal(minDate(['2026-12-16', '2026-12-31']), '2026-12-16');
    assert.equal(minDate([]), null);
  });
});
