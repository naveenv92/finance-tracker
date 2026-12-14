import { presetRange, rangeLabel, rangePresets, validRange } from '../utils/date-range.js';

export function setupDateRangePicker(container, dates, initialRange, onChange) {
  const id = container.id;
  container.innerHTML = `
    <label for="${id}-preset" class="form-label">Date range</label>
    <select class="form-select" id="${id}-preset">
      ${Object.entries(rangePresets).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
    </select>
    <form class="date-range-custom" hidden>
      <label class="form-label">Start date <input type="date" name="start" class="form-input" required></label>
      <label class="form-label">End date <input type="date" name="end" class="form-input" required></label>
      <button type="submit" class="btn btn-secondary">Apply</button>
      <p class="date-range-error text-error" role="status"></p>
    </form>
    <p class="date-range-caption" aria-live="polite"></p>
  `;
  const select = container.querySelector('select');
  const form = container.querySelector('form');
  const error = form.querySelector('.date-range-error');
  const caption = container.querySelector('.date-range-caption');
  const start = form.elements.start;
  const end = form.elements.end;
  let range = initialRange;

  function setRange(next) {
    range = next;
    select.value = next.preset;
    form.hidden = next.preset !== 'custom';
    start.value = next.start;
    end.value = next.end;
    error.textContent = '';
    caption.textContent = rangeLabel(next);
  }

  function apply(next) {
    setRange(next);
    onChange(next);
  }

  select.addEventListener('change', () => {
    if (select.value === 'custom') {
      form.hidden = false;
      start.value = range.start;
      end.value = range.end;
      start.focus();
    } else {
      apply(presetRange(select.value, dates));
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!validRange(start.value, end.value)) {
      error.textContent = 'Enter a start date on or before the end date.';
      return;
    }
    apply({ preset: 'custom', start: start.value, end: end.value });
  });
  setRange(initialRange);
  return setRange;
}
