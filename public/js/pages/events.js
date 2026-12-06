import * as api from '../api.js';
import { el, emptyState, eventCard } from '../ui.js';

const form = document.querySelector('#filters');
const list = document.querySelector('#events');
const status = document.querySelector('#status');
const categorySelect = document.querySelector('#category');
const citySelect = document.querySelector('#city');

function readFilters() {
  const data = new FormData(form);
  const maxNaira = data.get('maxPrice');
  return {
    q: String(data.get('q') ?? '').trim(),
    category: data.get('category'),
    city: data.get('city'),
    from: data.get('from'),
    to: data.get('to'),
    sort: data.get('sort'),
    maxPriceCents: maxNaira === '' ? undefined : Math.round(Number(maxNaira) * 100),
  };
}

function addOptions(select, values) {
  select.append(...values.map((value) => el('option', { value, text: value })));
}

async function populateFilters() {
  try {
    const { events } = await api.listEvents();
    addOptions(categorySelect, [...new Set(events.map((event) => event.category || 'Community'))].sort());
    addOptions(citySelect, [...new Set(events.map((event) => event.city))].sort());
  } catch (error) {
    status.textContent = `Filters could not load: ${error.message}`;
  }
}

async function loadEvents() {
  status.className = 'status';
  status.textContent = 'Searching published events…';
  list.replaceChildren();
  try {
    const { events } = await api.listEvents(readFilters());
    if (!events.length) {
      status.textContent = 'No events match those filters. Try a different search.';
      list.append(el('li', { class: 'event-grid__empty' }, [emptyState({
        title: 'Nothing on the calendar yet',
        message: 'Try broadening the search, or check back as new events are published.',
        href: '/events.html',
        action: 'Clear and browse',
      })]));
      return;
    }
    status.textContent = `${events.length} ${events.length === 1 ? 'event' : 'events'} found`;
    list.append(...events.map((event) => eventCard(event)));
  } catch (error) {
    status.className = 'status status--error';
    status.textContent = `Could not load events: ${error.message}`;
  }
}

const params = new URLSearchParams(location.search);
for (const key of ['q', 'category', 'city', 'from', 'to', 'maxPrice', 'sort']) {
  const input = form.elements.namedItem(key);
  const value = params.get(key);
  if (input && value !== null) input.value = value;
}
form.addEventListener('submit', (event) => {
  event.preventDefault();
  loadEvents();
});
for (const name of ['category', 'city', 'from', 'to', 'sort']) {
  form.elements.namedItem(name).addEventListener('change', loadEvents);
}

await populateFilters();
if (params.has('category')) categorySelect.value = params.get('category');
if (params.has('city')) citySelect.value = params.get('city');
await loadEvents();
