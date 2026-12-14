import assert from 'node:assert/strict';
import test from 'node:test';
import { CSVParser } from './csv-parser.js';

test('shared amount column uses the template debit sign', () => {
  const row = { Amount: '-12.50' };
  assert.equal(CSVParser.getAmount(row, { amountColumn: 'Amount', debitSign: 'negative' }), -12.5);
  assert.equal(CSVParser.getAmount(row, { amountColumn: 'Amount', debitSign: 'positive' }), 12.5);
});

test('separate columns determine the sign and reject ambiguous or invalid rows', () => {
  const template = { dateColumn: 'Date', merchantColumn: 'Merchant', debitColumn: 'Debit', creditColumn: 'Credit' };
  const { headers, rows } = CSVParser.parse('Date,Merchant,Debit,Credit\n2026-12-01,Cafe,"$1,234.50",0\n2026-12-02,Cafe,,-12.50');
  assert.equal(CSVParser.validateColumns(headers, template).isValid, true);
  assert.deepEqual(CSVParser.validateColumns(headers.slice(0, 3), template).missing, ['Credit']);
  assert.deepEqual(rows.map(row => CSVParser.getAmount(row, template)), [-1234.5, 12.5]);
  assert.throws(() => CSVParser.getAmount({ Debit: '1', Credit: '2' }, template), /exactly one/);
  assert.throws(() => CSVParser.getAmount({ Debit: '0', Credit: '' }, template), /exactly one/);
  assert.throws(() => CSVParser.getAmount({ Debit: '1x' }, template), /Invalid amount in Debit/);
});
