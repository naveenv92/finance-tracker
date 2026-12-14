import { escapeHTML } from '../utils/helpers.js';
import { isValidHexColor } from '../utils/validators.js';

export function categoryColor(category) {
  return isValidHexColor(category?.color) ? category.color : '#9293A3';
}

export function categoryAppearance(category, iconOnly = false) {
  const name = escapeHTML(category?.name || 'Uncategorized');
  const icon = category?.emoji
    ? `<span aria-hidden="true">${escapeHTML(category.emoji)}</span>`
    : '<svg width="14" height="14" aria-hidden="true"><use href="#icon-categories"/></svg>';
  return `<span class="${iconOnly ? 'category-icon' : 'category-chip'}" style="--category-color:${categoryColor(category)}">${icon}${iconOnly ? '' : name}</span>`;
}
