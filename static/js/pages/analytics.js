/**
 * Analytics Page - Spending insights with charts
 */

import { AppState } from '../core/state.js';
import { TransactionAPI, CategoryAPI } from '../core/api.js';
import { formatCurrency, escapeHTML } from '../utils/helpers.js';
import { Notification } from '../components/notification.js';

import { categoryColor } from '../components/category.js';
import { monthKey, monthLabel, recentMonths } from '../utils/month.js';

// Check for active database
if (!AppState.requireActiveDatabase()) {
  // Will redirect to landing page
} else {
  document.addEventListener('DOMContentLoaded', init);
}

// Validated 8-hue categorical palette (fixed order — never cycled/regenerated)
const CATEGORICAL_COLORS = [
  '#2a78d6', // blue
  '#1baf7a', // aqua
  '#eda100', // yellow
  '#008300', // green
  '#4a3aa7', // violet
  '#e34948', // red
  '#e87ba4', // magenta
  '#eb6834'  // orange
];
const OTHER_COLOR = '#9CA3AF'; // fixed neutral gray — never a hue slot

// Chart chrome (grid lines, axis text, "selected month" emphasis, pie borders) follows
// the active theme's CSS variables instead of being hardcoded for a light background.
// Read once at load — theme.js sets data-theme before this module runs, and the theme
// picker only lives on the Settings page, so it can't change without a full reload here.
const axisCurrency = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
});
let ACCENT_COLOR = '#4A90E2';
let DEEMPHASIS_COLOR = '#D1D5DB';
let CHART_GRID_COLOR = '#E5E7EB';
let CHART_CARD_BG = '#ffffff';

function applyChartTheme() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;

  ACCENT_COLOR = read('--color-primary', ACCENT_COLOR);
  DEEMPHASIS_COLOR = read('--gray-300', DEEMPHASIS_COLOR);
  CHART_GRID_COLOR = read('--gray-200', CHART_GRID_COLOR);
  CHART_CARD_BG = read('--white', CHART_CARD_BG);

  if (typeof Chart !== 'undefined') {
    Chart.defaults.color = read('--gray-600', '#6B7280');
    Chart.defaults.font.family = read('--font-family-base', 'system-ui');
    Chart.defaults.animation = matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 220 };
  }
}

const CATEGORY_CAP = 5; // top N real slices; rest fold into "Other" (max 6 wedges total)
const SOURCE_CAP = 5;

// Module-level state
let allTransactions = [];
let allCategories = [];
let chartInstances = {};
let currentDisplayTransactions = [];
let disabledCategories = new Set();
let disabledSources = new Set();
let selectedMonth = monthKey();
let categoryColorMap = {};
let sourceColorMap = {};
let historicalMonths = [];

async function init() {
  applyChartTheme();

  const dbId = AppState.getActiveDatabaseId();

  try {
    const [txns, cats] = await Promise.all([
      TransactionAPI.getAll(dbId),
      CategoryAPI.getAll(dbId)
    ]);
    allTransactions = txns.filter(t => t.reviewed);
    allCategories = cats;
  } catch (err) {
    console.error('Failed to load analytics data:', err);
    Notification.error('Failed to load analytics data');
    return;
  }

  const requested = new URLSearchParams(location.search).get('month');
  if (availableMonths().includes(requested)) selectedMonth = requested;
  categoryColorMap = buildCategoryColorMap(allCategories);
  sourceColorMap = buildSourceColorMap(allTransactions);

  renderFilters();
  applyFilters();
  new MutationObserver(() => {
    applyChartTheme();
    applyFilters();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

/**
 * Parse splits from a transaction (handles JSON string or array)
 */
function parseSplits(splits) {
  if (!splits) return [];
  if (Array.isArray(splits)) return splits;
  if (typeof splits === 'string' && splits) {
    try { return JSON.parse(splits); } catch { return []; }
  }
  return [];
}

/**
 * Current calendar month as a YYYY-MM string
 */
/**
 * Get display label for a transaction's category
 */
function getCategoryLabel(t, catMap) {
  return t.categoryId && catMap[t.categoryId]
    ? `${catMap[t.categoryId].emoji || ''} ${catMap[t.categoryId].name}`.trim()
    : 'Uncategorized';
}

function buildCatMap(categories) {
  const catMap = {};
  for (const c of categories) catMap[c.id] = c;
  return catMap;
}

/**
 * Build a stable label -> color map from the FULL lifetime dataset, so a given
 * category/source always renders in the same color regardless of which month
 * or person filter is currently active (colors must follow the entity, not
 * whatever happens to be in the current view).
 */
function buildCategoryColorMap(categories) {
  return Object.fromEntries([
    ['Uncategorized', OTHER_COLOR],
    ...categories.map(category => [`${category.emoji || ''} ${category.name}`.trim(), categoryColor(category)]),
    ['Other', OTHER_COLOR],
  ]);
}

function buildSourceColorMap(transactions) {
  const totals = Object.create(null);
  for (const t of transactions) {
    const label = t.source || 'Unknown';
    totals[label] = (totals[label] || 0) + t.amount;
  }
  const ranked = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
  const colorMap = Object.create(null);
  ranked.forEach((label, i) => {
    colorMap[label] = i < CATEGORICAL_COLORS.length ? CATEGORICAL_COLORS[i] : OTHER_COLOR;
  });
  colorMap['Unknown'] = OTHER_COLOR;
  colorMap['Other'] = OTHER_COLOR;
  return colorMap;
}

/**
 * Aggregate transactions by label, sort desc, and fold anything past `cap`
 * real entries into a single "Other" bucket. The "Other" entry carries a
 * `breakdown` array of the folded-in {label, amount} entries (still sorted
 * desc) so tooltips can show what it's made of. Returns [{label, amount, color}].
 */
function capAndAggregate(transactions, labelFn, colorMap, cap) {
  const totals = Object.create(null);
  for (const t of transactions) {
    const label = labelFn(t);
    totals[label] = (totals[label] || 0) + t.amount;
  }
  let entries = Object.entries(totals).map(([label, amount]) => ({
    label,
    amount: parseFloat(amount.toFixed(2))
  }));
  entries.sort((a, b) => b.amount - a.amount);

  if (entries.length > cap + 1) {
    const top = entries.slice(0, cap);
    const rest = entries.slice(cap);
    const restSum = rest.reduce((sum, e) => sum + e.amount, 0);
    entries = [...top, { label: 'Other', amount: parseFloat(restSum.toFixed(2)), breakdown: rest }];
  }

  return entries.map(e => ({ ...e, color: colorMap[e.label] || OTHER_COLOR }));
}

/**
 * Tooltip afterLabel callback: for the "Other" bucket, render its folded-in
 * entries as extra tooltip lines. Returns [] for every other label.
 */
function otherBreakdownLines(entries, label) {
  const entry = entries.find(e => e.label === label);
  if (!entry || !entry.breakdown) return [];
  return entry.breakdown.map(b => `${b.label}: ${formatCurrency(b.amount)}`);
}

/**
 * Render the person filter bar
 */
function renderFilters() {
  const personNames = [...new Set(
    allTransactions.flatMap(t => parseSplits(t.splits).map(s => s.personName))
  )].sort();

  document.getElementById('analytics-filters').innerHTML = `
    <div class="analytics-filter-row">
      <div class="analytics-filter">
        <label for="filter-month" class="form-label">Month</label>
        <select id="filter-month" class="form-select">
          ${availableMonths().map(month => `<option value="${escapeHTML(month)}" ${month === selectedMonth ? 'selected' : ''}>${monthLabel(month)}${month === monthKey() ? ' (in progress)' : ''}</option>`).join('')}
        </select>
      </div>
      <div class="analytics-filter">
        <label for="filter-person" class="form-label">Person</label>
        <select id="filter-person" class="form-select">
          <option value="">All People</option>
          ${personNames.map(n => `<option value="${escapeHTML(n).replaceAll('"', '&quot;')}">${escapeHTML(n)}</option>`).join('')}
        </select>
      </div>
    </div>
  `;

  document.getElementById('filter-month').addEventListener('change', event => selectMonth(event.target.value));
  document.getElementById('filter-person').addEventListener('change', applyFilters);
}

/**
 * Read filters, filter transactions, destroy old charts, re-render everything
 */
function applyFilters() {
  const person = document.getElementById('filter-person')?.value || '';

  let filtered = allTransactions.filter(t => {
    if (person) {
      const split = parseSplits(t.splits).find(s => s.personName === person);
      return !!split;
    }
    return true;
  });

  // When filtering by person, use their individual split amount
  currentDisplayTransactions = filtered.map(t => {
    if (!person) return t;
    const split = parseSplits(t.splits).find(s => s.personName === person);
    return { ...t, amount: split ? split.amount : t.amount };
  });

  // Reset toggles when person filter changes (data context changes)
  disabledCategories = new Set();
  disabledSources = new Set();

  destroyCharts();
  renderLifetimeStats(currentDisplayTransactions);
  if (typeof Chart !== 'undefined') renderSpendingOverTime(currentDisplayTransactions);
  renderMonthScoped(currentDisplayTransactions);
}

/**
 * Change the selected month (called from the historical chart's click handler)
 * and re-render only the month-scoped views, plus the historical chart's
 * bar emphasis (lightweight update, no destroy/recreate).
 */
function selectMonth(month) {
  if (month === selectedMonth) return;
  selectedMonth = month;
  document.getElementById('filter-month').value = month;
  disabledCategories = new Set();
  disabledSources = new Set();
  if (typeof Chart !== 'undefined') {
    if (!chartInstances.bar || !historicalMonths.includes(month)) {
      renderSpendingOverTime(currentDisplayTransactions);
    } else {
      updateHistoricalChartEmphasis();
    }
  }
  renderMonthScoped(currentDisplayTransactions);
}

/**
 * Destroy all existing Chart.js instances
 */
function destroyCharts() {
  Object.values(chartInstances).forEach(c => c.destroy());
  chartInstances = {};
}

function monthTransactions(transactions) {
  return transactions.filter(t => t.date.slice(0, 7) === selectedMonth);
}

/**
 * Selected month's transactions, scoped to spending only (refunds/credits
 * excluded — tracked separately via the Refunds/Credits stat) and with
 * amount flipped to a positive magnitude for display/aggregation.
 */
function monthSpendTransactions(transactions) {
  return monthTransactions(transactions)
    .filter(t => t.amount < 0)
    .map(t => ({ ...t, amount: -t.amount }));
}

/**
 * Lifetime-only stats (unaffected by the selected month)
 */
function renderLifetimeStats(transactions) {
  const totalSpentLifetime = -transactions.filter(t => t.amount < 0).reduce((sum, t) => sum + t.amount, 0);
  const totalRefundsLifetime = transactions.filter(t => t.amount >= 0).reduce((sum, t) => sum + t.amount, 0);
  document.getElementById('stat-total-lifetime').textContent = formatCurrency(totalSpentLifetime);
  document.getElementById('stat-refunds-lifetime').textContent = formatCurrency(totalRefundsLifetime);

  if (transactions.length === 0) {
    document.getElementById('stat-avg-day-lifetime').textContent = formatCurrency(0);
    return;
  }

  const allDates = transactions.map(t => t.date).sort();
  const lifetimeDays = Math.max(1, Math.round(
    (new Date(allDates[allDates.length - 1]) - new Date(allDates[0])) / (1000 * 60 * 60 * 24)
  ) + 1);
  document.getElementById('stat-avg-day-lifetime').textContent = formatCurrency(totalSpentLifetime / lifetimeDays);
}

/**
 * Stats scoped to the selected month
 */
function renderMonthStats(transactions) {
  const monthTxns = monthTransactions(transactions);

  document.getElementById('stat-label-total-month').textContent = `Total spending`;
  document.getElementById('stat-label-avg-day-month').textContent = `Average per day`;
  document.getElementById('stat-label-refunds-month').textContent = `Refunds & credits`;

  const totalSpentMonth = -monthTxns.filter(t => t.amount < 0).reduce((sum, t) => sum + t.amount, 0);
  const totalRefundsMonth = monthTxns.filter(t => t.amount >= 0).reduce((sum, t) => sum + t.amount, 0);
  document.getElementById('stat-total-month').textContent = formatCurrency(totalSpentMonth);
  document.getElementById('stat-refunds-month').textContent = formatCurrency(totalRefundsMonth);

  if (monthTxns.length === 0) {
    document.getElementById('stat-avg-day-month').textContent = formatCurrency(0);
    return;
  }

  const monthDates = monthTxns.map(t => t.date).sort();
  const monthDays = Math.max(1, Math.round(
    (new Date(monthDates[monthDates.length - 1]) - new Date(monthDates[0])) / (1000 * 60 * 60 * 24)
  ) + 1);
  document.getElementById('stat-avg-day-month').textContent = formatCurrency(totalSpentMonth / monthDays);
}

/**
 * Everything scoped to the selected month: stat tiles, scope label, pie, sankey, source chart
 */
function renderMonthScoped(transactions) {
  renderMonthStats(transactions);
  document.getElementById('analytics-scope-label').textContent =
    `${monthLabel(selectedMonth)}${selectedMonth === monthKey() ? ' · Month in progress' : ''}`;
  const categoryMap = buildCatMap(allCategories);
  const entries = capAndAggregate(monthSpendTransactions(transactions),
    t => getCategoryLabel(t, categoryMap), categoryColorMap, CATEGORY_CAP);
  const top = entries.find(entry => entry.label !== 'Other');
  document.getElementById('analytics-insight').hidden = !top;
  if (top) document.getElementById('analytics-insight-text').textContent =
    `${top.label} had the most spending this month at ${formatCurrency(top.amount)}.`;

  if (typeof Chart === 'undefined') {
    showEmptyState('chart-spending-over-time', null, 'Chart library could not load.');
    showEmptyState('chart-category-pie', 'legend-category-pie', 'Chart library could not load.');
    showEmptyState('chart-sankey', null, 'Chart library could not load.');
    showEmptyState('chart-by-source', 'legend-by-source', 'Chart library could not load.');
    return;
  }
  renderCategoryPie(transactions, allCategories);
  renderSankey(transactions, allCategories);
  renderBySource(transactions);
}

function availableMonths() {
  return [...new Set([...recentMonths(), ...allTransactions.map(t => t.date.slice(0, 7))])].sort().reverse();
}

function formatMonthLabel(month) {
  return monthLabel(month, { month: 'short', year: 'numeric' });
}

/**
 * Single-axis bar chart: last 12 months, Total Spent. Clicking a bar selects
 * that month, which re-scopes the pie/sankey/source chart/month stats below.
 * The selected month's bar is emphasized (accent color); all others are a
 * de-emphasized gray — this avoids both a dual-axis chart and a recolored
 * legend, keeping the "which month is selected" signal purely visual.
 */
function renderSpendingOverTime(transactions) {
  if (chartInstances.bar) {
    chartInstances.bar.destroy();
    delete chartInstances.bar;
  }

  historicalMonths = recentMonths();
  if (!historicalMonths.includes(selectedMonth)) {
    historicalMonths = recentMonths(12, new Date(`${selectedMonth}-01T00:00:00`));
  }

  const byMonth = {};
  for (const t of transactions) {
    if (t.amount >= 0) continue; // spend only — refunds/credits are tracked separately
    const m = t.date.slice(0, 7);
    if (historicalMonths.includes(m)) byMonth[m] = (byMonth[m] || 0) - t.amount;
  }

  const totals = historicalMonths.map(m => parseFloat((byMonth[m] || 0).toFixed(2)));
  const formattedLabels = historicalMonths.map(formatMonthLabel);
  const barColors = historicalMonths.map(m => m === selectedMonth ? ACCENT_COLOR + 'cc' : DEEMPHASIS_COLOR);

  const canvas = document.getElementById('chart-spending-over-time');
  if (!totals.some(total => total > 0)) {
    showEmptyState('chart-spending-over-time', null, 'No reviewed spending in these months.');
    return;
  }
  const ctx = chartContext('chart-spending-over-time');
  chartInstances['bar'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: formattedLabels,
      datasets: [{
        label: 'Total Spent',
        data: totals,
        backgroundColor: barColors,
        borderSkipped: false,
        borderRadius: 6,
        maxBarThickness: 36
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, elements) => {
        if (!elements.length) return;
        selectMonth(historicalMonths[elements[0].index]);
      },
      onHover: (evt, elements) => {
        canvas.style.cursor = elements.length ? 'pointer' : 'default';
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `${formatCurrency(ctx.parsed.y)}`
          }
        }
      },
      scales: {
        y: {
          type: 'linear',
          beginAtZero: true,
          ticks: { callback: value => axisCurrency.format(value), maxTicksLimit: 5, padding: 8 },
          border: { display: false },
          grid: { color: CHART_GRID_COLOR, drawTicks: false }
        },
        x: {
          border: { display: false },
          grid: { display: false },
          ticks: { maxRotation: 0, autoSkip: false, callback: function (value, index, ticks) {
            const last = ticks.length - 1;
            if (this.chart.width < 480 && index !== last && (index % 2 !== 0 || index === last - 1)) return '';
            return this.getLabelForValue(value).split(' ')[0];
          } },
        }
      }
    }
  });
}

/**
 * Re-color the historical chart's bars to reflect the newly selected month,
 * without destroying/recreating the chart (its underlying data is unchanged).
 */
function updateHistoricalChartEmphasis() {
  const chart = chartInstances['bar'];
  if (!chart) return;
  chart.data.datasets[0].backgroundColor = historicalMonths.map(
    m => m === selectedMonth ? ACCENT_COLOR + 'cc' : DEEMPHASIS_COLOR
  );
  chart.update();
}

function showEmptyState(canvasId, legendId, message) {
  const canvas = document.getElementById(canvasId);
  const container = canvas.parentElement;
  let empty = container.querySelector('.chart-empty');
  if (!empty) {
    empty = document.createElement('p');
    empty.className = 'chart-empty';
    empty.setAttribute('role', 'status');
    container.append(empty);
  }
  empty.textContent = message;
  container.classList.add('is-empty');
  canvas.hidden = true;
  if (legendId) document.getElementById(legendId).replaceChildren();
}

function chartContext(id) {
  const canvas = document.getElementById(id);
  canvas.parentElement.classList.remove('is-empty');
  canvas.parentElement.querySelector('.chart-empty')?.remove();
  canvas.hidden = false;
  return canvas.getContext('2d');
}

/**
 * Pie chart: spending by category for the selected month
 */
function renderCategoryPie(transactions, categories) {
  const catMap = buildCatMap(categories);
  const monthTx = monthSpendTransactions(transactions);
  const center = document.getElementById('category-total');
  center.hidden = monthTx.length === 0;

  if (chartInstances['pie']) { chartInstances['pie'].destroy(); delete chartInstances['pie']; }

  if (monthTx.length === 0) {
    showEmptyState('chart-category-pie', 'legend-category-pie', 'No spending this month');
    return;
  }

  const entries = capAndAggregate(monthTx, t => getCategoryLabel(t, catMap), categoryColorMap, CATEGORY_CAP);
  const visible = entries.filter(e => !disabledCategories.has(e.label));

  const total = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const visibleTotal = visible.reduce((sum, entry) => sum + entry.amount, 0);
  const useBars = entries.length >= CATEGORY_CAP + 1;
  center.hidden = useBars;
  center.innerHTML = `<span>${visible.length === entries.length ? 'Total spending' : 'Visible spending'}</span><strong>${formatCurrency(visibleTotal)}</strong>`;
  const ctx = chartContext('chart-category-pie');
  chartInstances['pie'] = new Chart(ctx, {
    type: useBars ? 'bar' : 'doughnut',
    data: {
      labels: visible.map(e => e.label),
      datasets: [{
        data: visible.map(e => e.amount),
        backgroundColor: visible.map(e => e.color + 'cc'),
        borderColor: CHART_CARD_BG,
        borderWidth: useBars ? 0 : 2,
        borderRadius: useBars ? 5 : 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      ...(useBars ? {
        indexAxis: 'y',
        scales: {
          x: { grid: { color: CHART_GRID_COLOR }, ticks: { callback: value => formatCurrency(value) } },
          y: { grid: { display: false }, ticks: { callback: function (value) {
            const label = this.getLabelForValue(value);
            return label.length > 20 ? `${label.slice(0, 18)}…` : label;
          } } },
        },
      } : { cutout: '72%' }),
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `${ctx.label}: ${formatCurrency(useBars ? ctx.parsed.x : ctx.parsed)}`,
            afterLabel: ctx => otherBreakdownLines(visible, ctx.label)
          }
        }
      }
    }
  });

  const colorMap = Object.fromEntries(entries.map(e => [e.label, e.color]));
  renderLegend('legend-category-pie', entries.map(e => e.label), colorMap, disabledCategories, (label, disabled) => {
    if (disabled) disabledCategories.add(label);
    else disabledCategories.delete(label);
    renderCategoryPie(currentDisplayTransactions, allCategories);
    renderSankey(currentDisplayTransactions, allCategories);
  }, Object.fromEntries(entries.map(entry => [entry.label,
    `${formatCurrency(entry.amount)} · ${Math.round(total ? entry.amount / total * 100 : 0)}%`
  ])));
}

/**
 * Sankey diagram: Total Spending -> Category, for the selected month.
 * Uses the same capped category set + stable colors as the pie chart so the
 * two visuals always agree.
 */
function renderSankey(transactions, categories) {
  const catMap = buildCatMap(categories);
  const monthTx = monthSpendTransactions(transactions);

  if (chartInstances['sankey']) { chartInstances['sankey'].destroy(); delete chartInstances['sankey']; }

  if (monthTx.length === 0) {
    showEmptyState('chart-sankey', null, 'No spending this month');
    return;
  }

  const entries = capAndAggregate(monthTx, t => getCategoryLabel(t, catMap), categoryColorMap, CATEGORY_CAP);
  const visible = entries.filter(e => !disabledCategories.has(e.label));

  if (visible.length === 0) {
    showEmptyState('chart-sankey', null, 'No visible categories');
    return;
  }
  const totalFlow = visible.reduce((sum, entry) => sum + entry.amount, 0);
  const TOTAL_NODE = 'Total Spending';
  const sankeyData = visible.map(e => ({ from: TOTAL_NODE, to: e.label, flow: e.amount }));
  const colorByLabel = Object.fromEntries(visible.map(e => [e.label, e.color]));

  const ctx = chartContext('chart-sankey');
  chartInstances['sankey'] = new Chart(ctx, {
    type: 'sankey',
    data: {
      datasets: [{
        label: 'Spending Flow',
        data: sankeyData,
        colorFrom: () => ACCENT_COLOR,
        colorTo: (c) => colorByLabel[c.dataset.data[c.dataIndex].to] || OTHER_COLOR,
        colorMode: 'gradient',
        alpha: 0.46,
        color: Chart.defaults.color,
        nodePadding: 14
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: {
          callbacks: {
            label: ctx => `${ctx.raw.to}: ${formatCurrency(ctx.raw.flow)} · ${Math.round(totalFlow ? ctx.raw.flow / totalFlow * 100 : 0)}%`,
            afterLabel: ctx => otherBreakdownLines(visible, ctx.raw.to)
          }
        }
      }
    }
  });
}

/**
 * Bar chart: spending by source for the selected month (one bar per source)
 */
function renderBySource(transactions) {
  const monthTx = monthSpendTransactions(transactions);

  if (chartInstances['source']) { chartInstances['source'].destroy(); delete chartInstances['source']; }

  if (monthTx.length === 0) {
    showEmptyState('chart-by-source', 'legend-by-source', 'No spending this month');
    return;
  }

  const entries = capAndAggregate(monthTx, t => t.source || 'Unknown', sourceColorMap, SOURCE_CAP);
  const visible = entries.filter(e => !disabledSources.has(e.label));

  const ctx = chartContext('chart-by-source');
  chartInstances['source'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: visible.map(e => e.label),
      datasets: [{
        label: 'Amount',
        data: visible.map(e => e.amount),
        backgroundColor: visible.map(e => e.color + 'cc'),
        borderRadius: 6,
        borderSkipped: false,
        maxBarThickness: 24
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: 'y',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `${formatCurrency(ctx.parsed.x)}`,
            afterLabel: ctx => otherBreakdownLines(visible, ctx.label)
          }
        }
      },
      scales: {
        x: {
          beginAtZero: true,
          ticks: { callback: value => axisCurrency.format(value), maxTicksLimit: 5 },
          border: { display: false },
          grid: { color: CHART_GRID_COLOR },
        },
        y: {
          border: { display: false },
          grid: { display: false },
          ticks: { callback: function (value) {
            const label = this.getLabelForValue(value);
            return label.length > 19 ? `${label.slice(0, 17)}…` : label;
          } },
        },
      }
    }
  });

  const colorMap = Object.fromEntries(entries.map(e => [e.label, e.color]));
  renderLegend('legend-by-source', entries.map(e => e.label), colorMap, disabledSources, (label, disabled) => {
    if (disabled) disabledSources.add(label);
    else disabledSources.delete(label);
    renderBySource(currentDisplayTransactions);
  });
}

/**
 * Render interactive checkbox legend below a chart
 */
function renderLegend(containerId, allLabels, colorMap, disabledSet, onToggle, details = {}) {
  const container = document.getElementById(containerId);
  container.innerHTML = allLabels.map(label => {
    const isDisabled = disabledSet.has(label);
    const color = colorMap[label];
    const safeLabel = encodeURIComponent(label);
    return `
      <label class="legend-item${isDisabled ? ' legend-item--disabled' : ''}">
        <input type="checkbox" ${isDisabled ? '' : 'checked'} data-label="${safeLabel}">
        <span class="legend-color" style="background:${color}"></span>
        <span>${escapeHTML(label)}</span>
        ${details[label] ? `<span class="legend-amount">${details[label]}</span>` : ''}
      </label>
    `;
  }).join('');

  container.querySelectorAll('input[type="checkbox"]').forEach(cb => {
    cb.addEventListener('change', e => {
      const label = e.target.dataset.label;
      const restoreFocus = e.target === document.activeElement;
      onToggle(decodeURIComponent(label), !e.target.checked);
      if (restoreFocus) [...container.querySelectorAll('input')].find(input => input.dataset.label === label)?.focus();
    });
  });
}
