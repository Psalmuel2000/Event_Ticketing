import * as api from '../api.js';
import { clear, el, formatDate, formatMoney } from '../ui.js';
import { clearToken, getToken } from '../session.js';

const status = document.querySelector('#status');
const createPanel = document.querySelector('#create-panel');
const eventsPanel = document.querySelector('#events-panel');
const createForm = document.querySelector('#create-event-form');
const eventList = document.querySelector('#organizer-events');

function showError(message) {
  status.className = 'error';
  status.textContent = message;
}

function setBusy(form, busy) {
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = busy;
}

function tierForm(event) {
  const idSuffix = event.id.replaceAll('-', '');
  const nameId = `tier-name-${idSuffix}`;
  const priceId = `tier-price-${idSuffix}`;
  const capacityId = `tier-capacity-${idSuffix}`;
  const form = el('form', { class: 'tier-create-form' }, [
    el('div', { class: 'field' }, [el('label', { for: nameId, text: 'Tier name' }), el('input', { id: nameId, name: 'name', required: true })]),
    el('div', { class: 'field' }, [el('label', { for: priceId, text: 'Price in naira' }), el('input', { id: priceId, name: 'price', type: 'number', min: 0, step: '0.01', required: true })]),
    el('div', { class: 'field' }, [el('label', { for: capacityId, text: 'Capacity' }), el('input', { id: capacityId, name: 'capacity', type: 'number', min: 1, step: 1, required: true })]),
    el('button', { type: 'submit', text: 'Add tier' }),
  ]);
  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const fields = new FormData(form);
    setBusy(form, true);
    status.className = 'status';
    status.textContent = 'Adding ticket tier…';
    try {
      await api.addTier(event.id, {
        name: fields.get('name'),
        priceCents: Math.round(Number(fields.get('price')) * 100),
        capacity: Number(fields.get('capacity')),
      });
      status.textContent = 'Ticket tier added.';
      await loadEvents();
    } catch (error) {
      showError(error.message);
      setBusy(form, false);
    }
  });
  return form;
}

function eventCard(event) {
  const item = el('li', { class: 'organizer-event' }, [
    el('h3', { text: event.title }),
    el('p', { class: 'meta', text: `${event.city} · ${event.venue} · ${formatDate(event.startsAt)}` }),
    el('p', { class: 'meta', text: `Status: ${event.status}` }),
  ]);
  const tiers = el('ul', { class: 'compact-list' }, event.tiers.map((tier) => el('li', {
    text: `${tier.name} · ${formatMoney(tier.priceCents)} · ${tier.capacity} seats${event.status === 'published' ? ` · ${tier.seatsLeft} left` : ''}`,
  })));
  item.append(el('h4', { text: 'Ticket tiers' }), tiers);

  if (event.status === 'draft') {
    item.append(tierForm(event));
    const publish = el('button', { type: 'button', class: 'primary', text: 'Publish event' });
    publish.addEventListener('click', async () => {
      publish.disabled = true;
      status.className = 'status';
      status.textContent = 'Publishing event…';
      try {
        await api.publishEvent(event.id);
        status.textContent = 'Event published.';
        await loadEvents();
      } catch (error) {
        showError(error.message);
        publish.disabled = false;
      }
    });
    item.append(publish);
  } else {
    const unpublish = el('button', { type: 'button', text: 'Unpublish event' });
    unpublish.addEventListener('click', async () => {
      unpublish.disabled = true;
      status.className = 'status';
      status.textContent = 'Unpublishing event…';
      try {
        await api.unpublishEvent(event.id);
        status.textContent = 'Event unpublished.';
        await loadEvents();
      } catch (error) {
        showError(error.message);
        unpublish.disabled = false;
      }
    });
    item.append(unpublish);
  }
  return item;
}

async function loadEvents() {
  eventList.replaceChildren();
  try {
    const { events } = await api.listOrganizerEvents();
    if (events.length === 0) {
      eventList.append(el('li', { class: 'meta', text: 'You have not created any events yet.' }));
    } else {
      eventList.append(...events.map(eventCard));
    }
    eventsPanel.hidden = false;
  } catch (error) {
    showError(error.message);
  }
}

async function start() {
  if (!getToken()) {
    showError('Sign in with an organizer account to manage events.');
    return;
  }
  try {
    const user = await api.getCurrentUser();
    if (user.role !== 'organizer') {
      showError('This page is for organizer accounts.');
      return;
    }
    createPanel.hidden = false;
    eventsPanel.hidden = false;
    await loadEvents();
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') clearToken();
    showError(error.message);
  }
}

createForm.addEventListener('submit', async (submitEvent) => {
  submitEvent.preventDefault();
  setBusy(createForm, true);
  status.className = 'status';
  status.textContent = 'Creating event…';
  try {
    const fields = new FormData(createForm);
    const startsAt = new Date(fields.get('startsAt'));
    await api.createEvent({
      title: fields.get('title'),
      city: fields.get('city'),
      venue: fields.get('venue'),
      startsAt: startsAt.toISOString(),
    });
    createForm.reset();
    status.textContent = 'Draft event created. Add a ticket tier, then publish it.';
    await loadEvents();
  } catch (error) {
    showError(error.message);
  } finally {
    setBusy(createForm, false);
  }
});

start();
