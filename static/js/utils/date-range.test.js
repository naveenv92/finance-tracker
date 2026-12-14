import assert from 'node:assert/strict';
import test from 'node:test';
import { monthRange, presetRange, priorMonthRange, rangeContains, rangeDays, rangeFromQuery, validRange } from './date-range.js';

test('presets use inclusive calendar dates and roll across the year boundary', () => {
  const now = new Date(2026, 0, 12);
  assert.deepEqual(presetRange('last-month', [], now), {
    preset: 'last-month', start: '2025-12-01', end: '2025-12-31',
  });
  assert.equal(rangeDays(presetRange('last-90-days', [], now)), 90);
  assert.deepEqual(presetRange('all-time', ['2026-01-10', '2021-02-03'], now), {
    preset: 'all-time', start: '2021-02-03', end: '2026-01-10',
  });
});

test('custom dates validate and carry across pages without changing boundaries', () => {
  assert.equal(validRange('2025-02-29', '2025-03-01'), false);
  assert.equal(validRange('2024-02-29', '2024-02-28'), false);
  const range = rangeFromQuery(new URLSearchParams('range=custom&start=2024-02-29&end=2024-03-02'), []);
  assert.equal(rangeDays(range), 3);
  assert.equal(rangeContains(range, '2024-02-29'), true);
  assert.equal(rangeContains(range, '2024-03-02'), true);
  assert.equal(rangeContains(range, '2024-03-03'), false);
  assert.equal(rangeFromQuery(new URLSearchParams('month=2024-02'), []).end, '2024-02-29');
});

test('monthly comparisons use a full prior month or matching elapsed days', () => {
  assert.equal(priorMonthRange(monthRange('2025-01', '2025-02-15'), '2025-02-15').end, '2024-12-31');
  assert.equal(priorMonthRange(monthRange('2025-02', '2025-02-15'), '2025-02-15').end, '2025-01-15');
  assert.equal(priorMonthRange(monthRange('2025-03', '2025-03-30'), '2025-03-30'), null);
  assert.equal(priorMonthRange({ preset: 'custom', start: '2025-02-02', end: '2025-02-15' }, '2025-02-15'), null);
});
