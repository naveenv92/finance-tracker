import { AppState } from '../core/state.js';
import { TransactionAPI } from '../core/api.js';

const sidebar = document.getElementById('app-sidebar');
const icon = name => `<svg width="18" height="18" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const current = location.pathname.split('/').pop() + location.search;
const sections = {
  Workspace: [
    ['Overview', 'dashboard.html', 'dashboard'],
    ['Transactions', 'transactions.html', 'transactions'],
    ['Review inbox', 'review.html', 'review'],
    ['Analytics', 'analytics.html', 'analytics'],
    ['Split &amp; settle', 'settle.html', 'settle'],
  ],
  Manage: [
    ['Import data', 'dashboard.html?modal=import', 'import'],
    ['Categories', 'dashboard.html?modal=categories', 'categories'],
    ['CSV templates', 'dashboard.html?modal=templates', 'templates'],
    ['Merchant mappings', 'dashboard.html?modal=mappings', 'mappings'],
    ['Settings', 'settings.html', 'settings'],
  ],
};

sidebar.innerHTML = `
  <a class="sidebar-brand" href="dashboard.html" aria-label="Finance Tracker" title="Finance Tracker">
    <span class="sidebar-mark">${icon('analytics')}</span><span class="sidebar-label">Finance Tracker</span>
  </a>
  <nav class="sidebar-nav" aria-label="Main navigation">
    ${Object.entries(sections).map(([section, links]) => `
      <section aria-label="${section}" ${section === 'Manage' ? 'id="sidebar-management"' : ''}>
        <h2 class="sidebar-section-title">${section}</h2>
        ${links.map(([label, href, symbol]) => `
          <a href="${href}" title="${label}" aria-label="${label}" ${(current === href || (href === 'transactions.html' && current.startsWith('transactions.html?')) || (href === 'analytics.html' && current.startsWith('analytics.html?'))) ? 'aria-current="page"' : ''}>
            ${icon(symbol)}<span class="sidebar-label">${label}</span>
            ${symbol === 'review' ? '<span class="sidebar-count" hidden></span>' : ''}
          </a>
        `).join('')}
      </section>
    `).join('')}
  </nav>
  <button type="button" class="sidebar-more" aria-controls="sidebar-management" aria-expanded="false">Manage</button>
  <a class="sidebar-workspace" href="index.html" aria-label="Switch workspace" title="Switch workspace">
    ${icon('change-db')}<span class="sidebar-label">Switch workspace</span>
  </a>
  <button type="button" class="sidebar-toggle">
    ${icon('collapse')}<span class="sidebar-label">Collapse sidebar</span>
  </button>
`;

const more = sidebar.querySelector('.sidebar-more');
more.addEventListener('click', () => {
  const isOpen = sidebar.classList.toggle('show-management');
  more.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) sidebar.querySelector('#sidebar-management a').focus();
});
sidebar.addEventListener('keydown', event => {
  if (event.key === 'Escape' && sidebar.classList.contains('show-management')) {
    sidebar.classList.remove('show-management');
    more.setAttribute('aria-expanded', 'false');
    more.focus();
  }
});

const toggle = sidebar.querySelector('.sidebar-toggle');
function updateToggle() {
  const collapsed = document.documentElement.classList.contains('sidebar-collapsed');
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  toggle.setAttribute('aria-expanded', String(!collapsed));
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
}
updateToggle();
toggle.addEventListener('click', () => {
  const collapsed = document.documentElement.classList.toggle('sidebar-collapsed');
  localStorage.setItem('financeTracker:sidebarCollapsed', String(collapsed));
  updateToggle();
});

export function updateReviewCount(count) {
  const badge = sidebar.querySelector('.sidebar-count');
  badge.textContent = count;
  badge.hidden = count === 0;
  badge.closest('a').setAttribute('aria-label', count ? `Review inbox, ${count} remaining` : 'Review inbox');
}

const dbId = AppState.getActiveDatabaseId();
if (dbId) {
  AppState.getActiveDatabase().then(database => {
    if (database) sidebar.querySelector('.sidebar-workspace .sidebar-label').textContent = database.name;
  });
  if (!current.startsWith('dashboard.html') && current !== 'review.html') {
    TransactionAPI.getAll(dbId).then(transactions => updateReviewCount(transactions.filter(t => !t.reviewed).length)).catch(() => {});
  }
}
