/**
 * Review Page - One-by-one transaction review workflow
 */

import { AppState } from '../core/state.js';
import { TransactionAPI, CategoryAPI, SettingsAPI, TemplateAPI, MerchantMappingAPI } from '../core/api.js';
import { Notification } from '../components/notification.js';
import { DateFormatter } from '../utils/date-formatter.js';
import { escapeHTML, formatCurrency, resolveMerchantMapping } from '../utils/helpers.js';
import { isValidHexColor, isValidMerchantName, isValidAmount, isValidPersonName } from '../utils/validators.js';

import { updateReviewCount } from '../components/sidebar.js';

// Check for active database
if (!AppState.requireActiveDatabase()) {
  // Will redirect to landing page
} else {
  document.addEventListener('DOMContentLoaded', init);
}

let transactions = [];
let unreviewedTransactions = [];
let currentIndex = 0;
let categories = [];
let templates = [];
let merchantMappings = [];
let savingReview = false;
let ownerName = '';
let defaultSplitPerson = '';

/**
 * Initialize page
 */
async function init() {
  await Promise.all([loadCategories(), loadSettings(), loadTemplates(), loadMerchantMappings()]);

  if (!ownerName) {
    Notification.error('Please set your name in Database Settings before reviewing transactions.');
    setTimeout(() => { window.location.href = 'settings.html'; }, 1500);
    return;
  }

  await loadUnreviewedTransactions();
  renderReviewContent();
}

/**
 * Load settings to get owner name for pre-filling splits
 */
async function loadSettings() {
  const dbId = AppState.getActiveDatabaseId();
  try {
    const settings = await SettingsAPI.get(dbId);
    ownerName = settings.ownerName || '';
    defaultSplitPerson = settings.defaultSplitPerson || '';
  } catch (error) {
    console.error('Error loading settings:', error);
  }
}

/**
 * Load categories from backend
 */
async function loadCategories() {
  const dbId = AppState.getActiveDatabaseId();
  try {
    categories = await CategoryAPI.getAll(dbId);
  } catch (error) {
    console.error('Error loading categories:', error);
    Notification.error('Failed to load categories');
    categories = [];
  }
}

/**
 * Load CSV templates from backend, used to resolve each transaction's owner name
 */
async function loadTemplates() {
  const dbId = AppState.getActiveDatabaseId();
  try {
    templates = await TemplateAPI.getAll(dbId);
  } catch (error) {
    console.error('Error loading templates:', error);
    templates = [];
  }
}

/**
 * Determine the owner (100% auto split) for a transaction: the template it
 * was imported with (matched by source name) if it set an owner name,
 * otherwise the database-wide owner name.
 */
function getOwnerNameFor(transaction) {
  const template = templates.find(t => t.name === transaction.source);
  return (template && template.ownerName) || ownerName;
}

/**
 * Load saved merchant name mappings from backend
 */
async function loadMerchantMappings() {
  const dbId = AppState.getActiveDatabaseId();
  try {
    merchantMappings = await MerchantMappingAPI.getAll(dbId);
  } catch (error) {
    console.error('Error loading merchant mappings:', error);
    merchantMappings = [];
  }
}

/**
 * Look up a saved mapping for a merchant name (exact or wildcard), if any
 */
function findMappedMerchant(merchant) {
  const mapping = resolveMerchantMapping(merchant, merchantMappings);
  return mapping ? mapping.mappedMerchant : null;
}

/**
 * Load unreviewed transactions from backend
 */
async function loadUnreviewedTransactions() {
  const dbId = AppState.getActiveDatabaseId();
  try {
    transactions = await TransactionAPI.getAll(dbId);
    unreviewedTransactions = transactions.filter(t => !t.reviewed);
  } catch (error) {
    console.error('Error loading transactions:', error);
    Notification.error('Failed to load transactions');
    transactions = [];
    unreviewedTransactions = [];
  }
}

/**
 * Render review content (either review form or complete message)
 */
function renderReviewContent() {
  const contentEl = document.getElementById('review-content');
  updateReviewCount(unreviewedTransactions.filter(t => !t.reviewed).length);

  if (unreviewedTransactions.length === 0) {
    contentEl.innerHTML = renderCompleteMessage();
    return;
  }

  contentEl.innerHTML = renderReviewForm();
  setupFormEventListeners();
}

/**
 * Render complete message
 */
function renderCompleteMessage() {
  return `
    <div class="review-complete">
      <div class="review-complete-icon"><svg width="30" height="30" aria-hidden="true"><use href="#icon-check"/></svg></div>
      <h2 class="review-complete-title">Inbox zero!</h2>
      <p class="review-complete-text">
        Every transaction has a home.
      </p>
      <a href="dashboard.html" class="btn btn-primary btn-large">Back to Dashboard</a>
    </div>
  `;
}

function getReviewCategory(transaction, merchant) {
  const validCategoryIds = new Set(categories.map(category => category.id));
  if (validCategoryIds.has(transaction.categoryId)) return transaction.categoryId;
  if (transaction.reviewed) return '';

  // Transactions arrive newest first.
  const merchantKey = merchant.trim().toLowerCase();
  const match = transactions.find(previous =>
    validCategoryIds.has(previous.categoryId) &&
    previous.merchant.trim().toLowerCase() === merchantKey
  );
  return match?.categoryId || '';
}

function categoryPillStyle(color) {
  if (!isValidHexColor(color)) return '';

  const [red, green, blue] = color.slice(1).match(/../g).map(hex => {
    const channel = parseInt(hex, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const textColor = luminance > 0.179 ? '#000' : '#fff';
  return `style="--category-color: ${color}; --category-text: ${textColor}"`;
}

/**
 * Render review form for current transaction
 */
function renderReviewForm() {
  const transaction = unreviewedTransactions[currentIndex];
  const transactionOwnerName = getOwnerNameFor(transaction);
  // Parse splits if stored as JSON string; default to owner's 100% split for new transactions
  const saved = parseSplits(transaction.splits);
  const isDefaultOwnerSplit = saved.length === 0 && !!transactionOwnerName;
  const splits = isDefaultOwnerSplit
    ? [{ personName: transactionOwnerName, amount: transaction.amount }]
    : saved;

  const amountClass = transaction.amount >= 0 ? 'positive' : 'negative';
  const mappedMerchant = findMappedMerchant(transaction.merchant);
  const merchantValue = mappedMerchant || transaction.merchant;
  const categoryId = getReviewCategory(transaction, merchantValue);
  const remaining = unreviewedTransactions.filter(t => !t.reviewed).length;
  const categoryChoices = [{ id: '', name: 'Uncategorized' }, ...categories];

  return `
    <div class="review-card">
      <div class="review-header">
        <div class="review-progress-label">
          <span>Transaction ${currentIndex + 1} of ${unreviewedTransactions.length}</span>
          <span>${remaining} remaining</span>
        </div>
        <progress class="review-progress" aria-label="Transactions reviewed" value="${unreviewedTransactions.length - remaining}" max="${unreviewedTransactions.length}"></progress>
        <div class="review-merchant-summary">
          <span class="category-icon" style="--category-color:#9293A3"><svg width="18" height="18" aria-hidden="true"><use href="#icon-receipt"/></svg></span>
          <div class="review-merchant-title"><h2>${escapeHTML(merchantValue)}</h2><small>${DateFormatter.toDisplay(transaction.date)}</small></div>
          <strong class="transaction-amount-display ${amountClass}">${formatCurrency(transaction.amount)}</strong>
        </div>
      </div>

      ${transaction.possibleDuplicate ? `
      <div class="duplicate-warning">
        ⚠ Possible Duplicate — a transaction with the same date, merchant, and amount already exists.
      </div>` : ''}

      <form id="review-form" class="review-form">
        <div class="form-group">
          ${transaction.originalMerchant && transaction.originalMerchant !== merchantValue
            ? `<div class="original-merchant">Original: ${escapeHTML(transaction.originalMerchant)}</div>`
            : ''}
          ${mappedMerchant ? '<div class="mapping-hint">Auto-filled from a saved merchant mapping</div>' : ''}
          <label for="merchant" class="form-label required">Merchant Name</label>
          <input
            type="text"
            id="merchant"
            name="merchant"
            class="form-input"
            value="${escapeHTML(merchantValue).replaceAll('"', '&quot;')}"
            required
          >
        </div>

        <fieldset id="category" class="form-group pill-fieldset">
          <legend class="form-label">Category</legend>
          <div class="radio-pills">
            ${categoryChoices.map(c => `
              <label class="radio-pill" ${categoryPillStyle(c.color)}>
                <input type="radio" name="categoryId" value="${escapeHTML(c.id).replaceAll('"', '&quot;')}" ${c.id === categoryId ? 'checked' : ''}>
                <span>${escapeHTML([c.emoji, c.name].filter(Boolean).join(' '))}</span>
              </label>
            `).join('')}
          </div>
        </fieldset>

        <div class="splits-section">
          <div class="splits-header">
            <h4>Split Transaction</h4>
            <button type="button" class="btn btn-secondary btn-small" id="add-split-btn">Add Person</button>
          </div>
          <div class="splits-list" id="splits-list">
            ${renderSplitsList(splits, transaction.amount, isDefaultOwnerSplit)}
          </div>
          <div id="split-total" class="split-total"></div>
        </div>

        <div class="form-group">
          <label for="notes" class="form-label">Notes (optional)</label>
          <textarea id="notes" name="notes" class="form-textarea">${transaction.notes || ''}</textarea>
        </div>
      </form>

      <div class="review-actions">
        <div class="review-actions-left">
          <button class="btn btn-secondary" id="prev-btn" ${currentIndex === 0 ? 'disabled' : ''}>
            Previous
          </button>
          <button class="btn btn-quiet-danger" id="delete-btn">Delete</button>
        </div>
        <div class="review-actions-right">
          <button class="btn btn-secondary" id="skip-btn">Skip</button>
          <button class="btn btn-primary" id="save-next-btn" aria-keyshortcuts="Control+Enter Meta+Enter">Save &amp; next</button>
        </div>
      </div>
    </div>
  `;
}

/**
 * Parse splits from transaction (may be JSON string or array)
 */
function parseSplits(splits) {
  if (!splits) return [];
  if (Array.isArray(splits)) return splits;
  if (typeof splits === 'string' && splits) {
    try {
      return JSON.parse(splits);
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Render splits list
 */
function renderSplitsList(splits, transactionAmount, firstIsAuto = false) {
  if (!splits || splits.length === 0) {
    return '<p class="text-muted" id="no-splits-msg">No splits added. The full amount goes to one person.</p>';
  }

  return splits.map((split, index) => {
    const isAuto = firstIsAuto && index === 0;
    // Calculate percentage from amount
    const percentage = transactionAmount !== 0 ? (Math.abs(split.amount) / Math.abs(transactionAmount)) * 100 : 0;

    return `
      <div class="split-item" data-index="${index}" ${isAuto ? 'data-auto="true"' : ''}>
        <div class="form-group">
          <label class="form-label">Person Name</label>
          <input type="text" class="split-name form-input" value="${split.personName}" placeholder="Name" required>
        </div>
        ${isAuto ? '' : `
        <div class="form-group">
          <label class="form-label">Amount Type</label>
          <select class="split-type form-select" data-index="${index}">
            <option value="amount">Dollar Amount</option>
            <option value="percentage" selected>Percentage</option>
          </select>
        </div>
        `}
        <div class="form-group">
          <label class="form-label split-amount-label">${isAuto ? 'Amount ($) <span class="split-auto-label">(auto)</span>' : 'Percentage (%)'}</label>
          <input type="number" step="0.01" class="split-amount form-input" data-index="${index}" value="${Math.abs(split.amount)}" placeholder="0.00" ${isAuto ? 'readonly' : 'style="display: none;" required'}>
          ${isAuto ? '' : `<input type="number" step="0.01" class="split-percentage form-input" data-index="${index}" value="${percentage.toFixed(2)}" placeholder="0.00" min="0" max="100" required>`}
        </div>
        <button type="button" class="btn btn-quiet-danger btn-small remove-split-btn" data-index="${index}">Remove</button>
      </div>
    `;
  }).join('');
}

/**
 * Setup form event listeners
 */
function setupFormEventListeners() {
  const transaction = unreviewedTransactions[currentIndex];

  const card = document.querySelector('.review-card');
  card.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      saveTransaction(true);
    }
  });
  document.getElementById('review-form').addEventListener('submit', event => {
    event.preventDefault();
    saveTransaction(true);
  });

  // Save & Next
  document.getElementById('save-next-btn').addEventListener('click', () => {
    saveTransaction(true);
  });

  // Skip
  document.getElementById('skip-btn').addEventListener('click', () => {
    goToNext();
  });

  // Previous
  const prevBtn = document.getElementById('prev-btn');
  if (prevBtn && !prevBtn.disabled) {
    prevBtn.addEventListener('click', () => {
      goToPrevious();
    });
  }

  // Delete transaction
  document.getElementById('delete-btn').addEventListener('click', () => {
    deleteTransaction();
  });

  // Add split
  document.getElementById('add-split-btn').addEventListener('click', () => {
    addSplit(transaction.amount, getOwnerNameFor(transaction));
  });

  // Remove split buttons
  document.querySelectorAll('.remove-split-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const index = e.target.dataset.index;
      removeSplit(index, transaction.amount);
    });
  });

  // Update split total
  updateSplitTotal(transaction.amount);

  // Listen for split amount/percentage changes
  document.querySelectorAll('.split-amount, .split-percentage').forEach(input => {
    input.addEventListener('input', () => updateSplitTotal(transaction.amount));
  });

  // Listen for split type changes
  document.querySelectorAll('.split-type').forEach(select => {
    select.addEventListener('change', (e) => handleSplitTypeChange(e.target, transaction.amount));
  });
}

/**
 * Add a split
 */
function addSplit(transactionAmount, transactionOwnerName) {
  const splitsList = document.getElementById('splits-list');
  const noSplitsMsg = document.getElementById('no-splits-msg');

  if (noSplitsMsg) {
    noSplitsMsg.remove();
  }

  const currentSplits = splitsList.querySelectorAll('.split-item');
  const index = currentSplits.length;
  const totalPeople = index + 1; // including the new split
  const defaultPct = (100 / totalPeople).toFixed(2);

  // Redistribute the percentage evenly across existing percentage-type splits
  // so they stay in sync with the new person being added
  currentSplits.forEach(item => {
    if (item.dataset.auto === 'true') return;
    const typeSelect = item.querySelector('.split-type');
    const percentageInput = item.querySelector('.split-percentage');
    if (percentageInput && (!typeSelect || typeSelect.value === 'percentage')) {
      percentageInput.value = defaultPct;
    }
  });

  const splitHTML = `
    <div class="split-item" data-index="${index}">
      <div class="form-group">
        <label class="form-label">Person Name</label>
        <input type="text" class="split-name form-input" value="${index === 0 ? transactionOwnerName : defaultSplitPerson}" placeholder="Name" required>
      </div>
      <div class="form-group">
        <label class="form-label">Amount Type</label>
        <select class="split-type form-select" data-index="${index}">
          <option value="amount">Dollar Amount</option>
          <option value="percentage" selected>Percentage</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label split-amount-label">Percentage (%)</label>
        <input type="number" step="0.01" class="split-amount form-input" data-index="${index}" placeholder="0.00" style="display: none;" required>
        <input type="number" step="0.01" class="split-percentage form-input" data-index="${index}" value="${defaultPct}" placeholder="0.00" min="0" max="100" required>
      </div>
      <button type="button" class="btn btn-quiet-danger btn-small remove-split-btn" data-index="${index}">Remove</button>
    </div>
  `;

  splitsList.insertAdjacentHTML('beforeend', splitHTML);

  // Setup event listener for new remove button
  const newRemoveBtn = splitsList.querySelector(`.remove-split-btn[data-index="${index}"]`);
  newRemoveBtn.addEventListener('click', () => removeSplit(index, transactionAmount));

  // Setup event listeners for new inputs
  const newAmountInput = splitsList.querySelector(`.split-item[data-index="${index}"] .split-amount`);
  const newPercentageInput = splitsList.querySelector(`.split-item[data-index="${index}"] .split-percentage`);
  const newTypeSelect = splitsList.querySelector(`.split-item[data-index="${index}"] .split-type`);

  newAmountInput.addEventListener('input', () => updateSplitTotal(transactionAmount));
  newPercentageInput.addEventListener('input', () => updateSplitTotal(transactionAmount));
  newTypeSelect.addEventListener('change', (e) => handleSplitTypeChange(e.target, transactionAmount));

  updateSplitTotal(transactionAmount);
}

/**
 * Handle split type change (amount <-> percentage)
 */
function handleSplitTypeChange(selectElement, transactionAmount) {
  const index = selectElement.dataset.index;
  const splitItem = document.querySelector(`.split-item[data-index="${index}"]`);
  const amountInput = splitItem.querySelector('.split-amount');
  const percentageInput = splitItem.querySelector('.split-percentage');
  const label = splitItem.querySelector('.split-amount-label');
  const type = selectElement.value;

  if (type === 'percentage') {
    // Switch to percentage
    const currentAmount = parseFloat(amountInput.value) || 0;
    const percentage = transactionAmount !== 0 ? (currentAmount / Math.abs(transactionAmount)) * 100 : 0;
    percentageInput.value = percentage.toFixed(2);

    amountInput.style.display = 'none';
    percentageInput.style.display = 'block';
    label.textContent = 'Percentage (%)';
  } else {
    // Switch to amount
    const currentPercentage = parseFloat(percentageInput.value) || 0;
    const amount = (currentPercentage / 100) * Math.abs(transactionAmount);
    amountInput.value = amount.toFixed(2);

    percentageInput.style.display = 'none';
    amountInput.style.display = 'block';
    label.textContent = 'Amount ($)';
  }

  updateSplitTotal(transactionAmount);
}

/**
 * Remove a split
 */
function removeSplit(index, transactionAmount) {
  const splitItem = document.querySelector(`.split-item[data-index="${index}"]`);
  if (splitItem) {
    splitItem.remove();

    // Check if no splits remain
    const remaining = document.querySelectorAll('.split-item');
    if (remaining.length === 0) {
      document.getElementById('splits-list').innerHTML = '<p class="text-muted" id="no-splits-msg">No splits added. The full amount goes to one person.</p>';
    } else {
      // Redistribute the percentage evenly across remaining percentage-type splits
      const nonAuto = Array.from(remaining).filter(item => item.dataset.auto !== 'true');
      const defaultPct = (100 / remaining.length).toFixed(2);
      nonAuto.forEach(item => {
        const typeSelect = item.querySelector('.split-type');
        const percentageInput = item.querySelector('.split-percentage');
        if (percentageInput && (!typeSelect || typeSelect.value === 'percentage')) {
          percentageInput.value = defaultPct;
        }
      });
    }

    updateSplitTotal(transactionAmount);
  }
}

/**
 * Get splits from form
 */
function getSplitsFromForm() {
  const splitItems = document.querySelectorAll('.split-item');
  const splits = [];
  const transaction = unreviewedTransactions[currentIndex];

  for (let item of splitItems) {
    const nameInput = item.querySelector('.split-name');
    const amountInput = item.querySelector('.split-amount');
    const percentageInput = item.querySelector('.split-percentage');
    const typeSelect = item.querySelector('.split-type');

    if (!nameInput || !amountInput) continue;

    const name = nameInput.value.trim();
    let amount = 0;

    // Auto splits have no typeSelect — read dollar amount directly
    if (!typeSelect) {
      amount = parseFloat(amountInput.value);
    } else if (typeSelect.value === 'percentage') {
      const percentage = parseFloat(percentageInput.value);
      if (isNaN(percentage) || percentage < 0 || percentage > 100) {
        return false;
      }
      amount = (percentage / 100) * Math.abs(transaction.amount);
    } else {
      amount = parseFloat(amountInput.value);
    }

    if (name && !isNaN(amount)) {
      if (!isValidPersonName(name) || !isValidAmount(amount)) {
        return false;
      }

      // Use negative amount for expenses
      const signedAmount = transaction.amount < 0 ? -Math.abs(amount) : Math.abs(amount);

      splits.push({ personName: name, amount: signedAmount });
    }
  }

  return splits;
}

/**
 * Recalculate the auto split's amount to be the remainder after all other splits
 */
function recalculateAutoSplit(transactionAmount) {
  const autoItem = document.querySelector('.split-item[data-auto="true"]');
  if (!autoItem) return;

  let otherTotal = 0;
  document.querySelectorAll('.split-item:not([data-auto="true"])').forEach(item => {
    const typeSelect = item.querySelector('.split-type');
    const amountInput = item.querySelector('.split-amount');
    const percentageInput = item.querySelector('.split-percentage');
    if (typeSelect && typeSelect.value === 'percentage') {
      const pct = parseFloat(percentageInput?.value) || 0;
      otherTotal += (pct / 100) * Math.abs(transactionAmount);
    } else {
      otherTotal += parseFloat(amountInput?.value) || 0;
    }
  });

  const remainder = Math.max(0, Math.abs(transactionAmount) - otherTotal);
  autoItem.querySelector('.split-amount').value = remainder.toFixed(2);
}

/**
 * Update split total display
 */
function updateSplitTotal(transactionAmount) {
  recalculateAutoSplit(transactionAmount);
  const splits = getSplitsFromForm();
  const totalEl = document.getElementById('split-total');

  if (!splits || splits === false || splits.length === 0) {
    totalEl.innerHTML = '';
    return;
  }

  const total = splits.reduce((sum, s) => sum + Math.abs(s.amount), 0);
  const difference = Math.abs(Math.abs(total) - Math.abs(transactionAmount));
  const isMatching = difference < 0.01;

  totalEl.innerHTML = `
    Split Total: <span class="split-total-value ${isMatching ? '' : 'split-total-warning'}">${formatCurrency(transactionAmount < 0 ? -total : total)}</span>
    ${!isMatching ? `<br><span class="split-total-warning">⚠ Difference: ${formatCurrency(difference)}</span>` : ''}
  `;
}

/**
 * Save current transaction
 */
async function saveTransaction(andMoveNext) {
  if (savingReview) return;
  const transaction = unreviewedTransactions[currentIndex];
  const originalMerchant = transaction.merchant;
  const dbId = AppState.getActiveDatabaseId();

  // Get form values
  const merchant = document.getElementById('merchant').value.trim();
  const categoryId = document.querySelector('#category input:checked')?.value || null;
  const notes = document.getElementById('notes').value.trim();

  // Validate
  if (!isValidMerchantName(merchant)) {
    Notification.error('Please enter a valid merchant name');
    return;
  }

  // Get splits
  const splits = getSplitsFromForm();
  if (splits === false) {
    Notification.error('Invalid split data');
    return;
  }

  // Update transaction
  const updated = {
    ...transaction,
    merchant,
    categoryId,
    notes,
    splits: JSON.stringify(splits),
    reviewed: true
  };

  savingReview = true;
  const buttons = [...document.querySelectorAll('.review-actions button:not(:disabled)')];
  buttons.forEach(button => { button.disabled = true; });
  try {
    await TransactionAPI.update(dbId, updated);
    // Update local copy so Previous navigation works correctly
    Object.assign(transaction, updated, { splits });

    let successMessage = 'Transaction saved';
    if (merchant !== originalMerchant) {
      successMessage = await captureMerchantMapping(dbId, originalMerchant, merchant);
    }
    Notification.success(successMessage);

    if (andMoveNext) {
      await goToNext();
      document.getElementById('merchant')?.focus();
    }
  } catch (error) {
    console.error('Error saving transaction:', error);
    Notification.error('Failed to save transaction');
  } finally {
    savingReview = false;
    buttons.forEach(button => { button.disabled = false; });
  }
}

/**
 * Remember a merchant rename as a mapping so it auto-applies to future and
 * existing transactions with the same original merchant. Never blocks the
 * transaction save that already succeeded — failures are only logged.
 */
async function captureMerchantMapping(dbId, originalMerchant, mappedMerchant) {
  try {
    const result = await MerchantMappingAPI.create(dbId, { originalMerchant, mappedMerchant });
    // Case-insensitive find, matching the backend's COLLATE NOCASE upsert lookup
    const existing = merchantMappings.find(m => m.originalMerchant.toLowerCase() === originalMerchant.toLowerCase());
    if (existing) {
      existing.originalMerchant = result.originalMerchant;
      existing.mappedMerchant = result.mappedMerchant;
    } else {
      merchantMappings.push({ originalMerchant: result.originalMerchant, mappedMerchant: result.mappedMerchant });
    }
    return result.appliedCount > 0
      ? `Transaction saved. Also updated ${result.appliedCount} other transaction${result.appliedCount !== 1 ? 's' : ''} with this merchant.`
      : 'Transaction saved';
  } catch (error) {
    console.error('Error saving merchant mapping:', error);
    return 'Transaction saved';
  }
}

/**
 * Delete current transaction from the database
 */
async function deleteTransaction() {
  const transaction = unreviewedTransactions[currentIndex];
  const dbId = AppState.getActiveDatabaseId();

  if (!confirm(`Delete "${transaction.merchant}"? This cannot be undone.`)) {
    return;
  }

  try {
    await TransactionAPI.delete(dbId, transaction.id);
    transactions = transactions.filter(t => t.id !== transaction.id);
    unreviewedTransactions.splice(currentIndex, 1);
    Notification.success('Transaction deleted');

    // Keep index in bounds
    if (currentIndex >= unreviewedTransactions.length) {
      currentIndex = Math.max(0, unreviewedTransactions.length - 1);
    }

    renderReviewContent();
  } catch (error) {
    console.error('Error deleting transaction:', error);
    Notification.error('Failed to delete transaction');
  }
}

/**
 * Go to next transaction
 */
async function goToNext() {
  if (currentIndex < unreviewedTransactions.length - 1) {
    currentIndex++;
    renderReviewContent();
  } else {
    // Reload to check for any remaining unreviewed
    await loadUnreviewedTransactions();
    currentIndex = 0;
    renderReviewContent();
  }
}

/**
 * Go to previous transaction
 */
function goToPrevious() {
  if (currentIndex > 0) {
    currentIndex--;
    renderReviewContent();
  }
}
