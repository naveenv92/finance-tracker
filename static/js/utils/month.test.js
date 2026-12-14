import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCurrency } from './helpers.js';
import { monthKey, monthLabel, recentMonths } from './month.js';

test('month ranges are ordered across the calendar year boundary', () => {
  const date = new Date(2026, 0, 2);
  assert.equal(monthKey(date), '2026-01');
  assert.deepEqual(recentMonths(3, date), ['2025-11', '2025-12', '2026-01']);
  assert.equal(monthLabel('2025-12'), 'December 2025');
});

test('currency displays separators and keeps the expense sign', () => {
  assert.equal(formatCurrency(-1234567.8), '-$1,234,567.80');
  assert.equal(formatCurrency(105.4), '$105.40');
});
