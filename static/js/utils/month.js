export function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function recentMonths(count = 12, now = new Date()) {
  return Array.from({ length: count }, (_, index) =>
    monthKey(new Date(now.getFullYear(), now.getMonth() - count + index + 1, 1))
  );
}

export function monthLabel(month, options = { month: 'long', year: 'numeric' }) {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString('en-US', options);
}
