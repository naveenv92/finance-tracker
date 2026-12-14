import { monthKey, monthLabel } from './month.js';

export function dateKey(date = new Date()) {
  return `${monthKey(date)}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseDate(value) {
  return new Date(`${value}T12:00:00`);
}

export function validRange(start, end) {
  return [start, end].every(value => /^\d{4}-\d{2}-\d{2}$/.test(value) && dateKey(parseDate(value)) === value) && start <= end;
}

export function monthRange(month, today = dateKey()) {
  const start = `${month}-01`;
  const date = parseDate(start);
  const end = month === today.slice(0, 7)
    ? today
    : dateKey(new Date(date.getFullYear(), date.getMonth() + 1, 0));
  return { preset: 'custom', start, end };
}

export const rangePresets = {
  'this-month': 'This month',
  'last-month': 'Last month',
  'last-90-days': 'Last 90 days',
  'year-to-date': 'Year to date',
  'all-time': 'All time',
  custom: 'Custom range',
};

export function presetRange(preset, dates, now = new Date()) {
  const today = dateKey(now);
  let start = `${monthKey(now)}-01`;
  let end = today;
  if (preset === 'last-month') {
    const previous = dateKey(new Date(now.getFullYear(), now.getMonth(), 0));
    start = `${previous.slice(0, 7)}-01`;
    end = previous;
  } else if (preset === 'last-90-days') {
    start = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89));
  } else if (preset === 'year-to-date') {
    start = `${now.getFullYear()}-01-01`;
  } else if (preset === 'all-time') {
    const sorted = dates.filter(date => validRange(date, date)).sort();
    start = sorted[0] || today;
    end = sorted.at(-1) || today;
  }
  return { preset, start, end };
}

export function rangeFromQuery(query, dates) {
  const preset = query.get('range');
  const start = query.get('start');
  const end = query.get('end');
  if (Object.hasOwn(rangePresets, preset) && validRange(start, end)) return { preset, start, end };
  if (Object.hasOwn(rangePresets, preset) && preset !== 'custom') return presetRange(preset, dates);
  const month = query.get('month');
  if (validRange(`${month}-01`, `${month}-01`)) return monthRange(month);
  return presetRange('this-month', dates);
}

export function rangeContains(range, date) {
  return date >= range.start && date <= range.end;
}

export function rangeDays(range) {
  return (Date.parse(range.end) - Date.parse(range.start)) / 86400000 + 1;
}

export function rangeLabel(range) {
  const options = { month: 'short', day: 'numeric', year: 'numeric' };
  return `${parseDate(range.start).toLocaleDateString('en-US', options)} – ${parseDate(range.end).toLocaleDateString('en-US', options)}`;
}

export function priorMonthRange(range, today = dateKey()) {
  if (range.preset === 'all-time') return null;
  const month = range.start.slice(0, 7);
  const expected = monthRange(month, today);
  if (range.start !== expected.start || range.end !== expected.end || range.end > today) return null;

  const date = parseDate(range.start);
  const priorEnd = dateKey(new Date(date.getFullYear(), date.getMonth(), 0));
  const priorMonth = priorEnd.slice(0, 7);
  const partial = month === today.slice(0, 7);
  if (partial && today.slice(-2) > priorEnd.slice(-2)) return null;
  return {
    start: `${priorMonth}-01`,
    end: partial ? `${priorMonth}-${today.slice(-2)}` : priorEnd,
    label: partial ? `${monthLabel(priorMonth, { month: 'short' })} 1–${Number(today.slice(-2))}` : monthLabel(priorMonth, { month: 'short' }),
  };
}
