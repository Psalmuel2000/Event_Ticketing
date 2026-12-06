import * as api from '../api.js';
import { artworkFor, el, formatDate, formatMoney } from '../ui.js';
import { getToken } from '../session.js';

const status = document.querySelector('#status');
const statsPanel = document.querySelector('#stats-panel');
const createPanel = document.querySelector('#create-panel');
const eventsPanel = document.querySelector('#events-panel');
const recentPanel = document.querySelector('#recent-panel');
const createForm = document.querySelector('#create-event-form');
const eventList = document.querySelector('#organizer-events');
const recentList = document.querySelector('#recent-bookings');

function showError(message) {
  status.className = 'status status--error';
  status.textContent = message;
}

function setFormBusy(form, busy) {
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = busy;
}

function tierForm(event) {
  const safeId = event.id.replaceAll(/[^a-zA-Z0-9_-]/g, '');
  const nameId = `tier-name-${safeId}`;
  const priceId = `tier-price-${safeId}`;
  const capacityId = `tier-capacity-${safeId}`;
  const limitId = `tier-limit-${safeId}`;
  const message = el('p', { class: 'form-message', role: 'status', text: '' });
  const form = el('form', { class: 'tier-create-form' }, [
    el('div', { class: 'field' }, [el('label', { for: nameId, text: 'Ticket name' }), el('input', { id: nameId, name: 'name', required: true, placeholder: 'General admission' })]),
    el('div', { class: 'form-row' }, [
      el('div', { class: 'field' }, [el('label', { for: priceId, text: 'Price (₦)' }), el('input', { id: priceId, name: 'price', type: 'number', min: 0, step: '0.01', required: true })]),
      el('div', { class: 'field' }, [el('label', { for: capacityId, text: 'Capacity' }), el('input', { id: capacityId, name: 'capacity', type: 'number', min: 1, step: 1, required: true })]),
    ]),
    el('div', { class: 'field' }, [el('label', { for: limitId, text: 'Maximum tickets per booking' }), el('input', { id: limitId, name: 'maxPerBooking', type: 'number', min: 1, max: 10, value: 10, required: true })]),
    el('button', { type: 'submit', class: 'button button--secondary button--small', text: 'Add ticket tier' }),
    message,
  ]);
  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    setFormBusy(form, true);
    const data = new FormData(form);
    try {
      const naira = Number(data.get('price'));
      if (!Number.isFinite(naira) || naira < 0) throw new Error('Enter a valid ticket price.');
      await api.addTier(event.id, {
        name: data.get('name'),
        priceCents: Math.round(naira * 100),
        capacity: Number(data.get('capacity')),
        maxPerBooking: Number(data.get('maxPerBooking')),
      });
      status.className = 'status status--success';
      status.textContent = 'Ticket tier added. Publish the event when you are ready.';
      await loadEvents();
    } catch (error) {
      message.className = 'form-message form-message--error';
      message.textContent = error.message;
      setFormBusy(form, false);
    }
  });
  return form;
}

function toLocalDateTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function eventEditPanel(event) {
  const suffix = event.id.replaceAll(/[^a-zA-Z0-9_-]/g, '');
  const form = el('form', { class: 'event-edit-form', hidden: true }, [
    el('div', { class: 'field' }, [el('label', { for: `edit-title-${suffix}`, text: 'Event name' }), el('input', { id: `edit-title-${suffix}`, name: 'title', value: event.title, maxlength: 160, required: true })]),
    el('div', { class: 'form-row' }, [
      el('div', { class: 'field' }, [el('label', { for: `edit-city-${suffix}`, text: 'City' }), el('input', { id: `edit-city-${suffix}`, name: 'city', value: event.city, required: true })]),
      el('div', { class: 'field' }, [el('label', { for: `edit-category-${suffix}`, text: 'Category' }), el('input', { id: `edit-category-${suffix}`, name: 'category', value: event.category || 'Community', maxlength: 80, required: true })]),
    ]),
    el('div', { class: 'field' }, [el('label', { for: `edit-venue-${suffix}`, text: 'Venue' }), el('input', { id: `edit-venue-${suffix}`, name: 'venue', value: event.venue || '', maxlength: 200 })]),
    el('div', { class: 'field' }, [el('label', { for: `edit-start-${suffix}`, text: 'Date and time' }), el('input', { id: `edit-start-${suffix}`, name: 'startsAt', type: 'datetime-local', value: toLocalDateTime(event.startsAt), required: true })]),
    el('div', { class: 'field' }, [el('label', { for: `edit-description-${suffix}`, text: 'About this event' }), el('textarea', { id: `edit-description-${suffix}`, name: 'description', maxlength: 2000, rows: 4, text: event.description || '' })]),
    el('button', { type: 'submit', class: 'button button--primary button--small', text: 'Save event details' }),
    el('p', { class: 'form-message', role: 'status', text: '' }),
  ]);
  const toggle = el('button', { type: 'button', class: 'button button--secondary button--small', text: 'Edit event details' });
  toggle.addEventListener('click', () => {
    form.hidden = !form.hidden;
    toggle.textContent = form.hidden ? 'Edit event details' : 'Close event editor';
  });
  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    setFormBusy(form, true);
    const message = form.querySelector('.form-message');
    try {
      const fields = new FormData(form);
      const startsAt = new Date(String(fields.get('startsAt')));
      if (Number.isNaN(startsAt.getTime())) throw new Error('Choose a valid date and time.');
      const update = {
        title: fields.get('title'), city: fields.get('city'), category: fields.get('category'),
        venue: fields.get('venue'), description: fields.get('description'), startsAt: startsAt.toISOString(),
      };
      await api.updateEvent(event.id, update);
      await loadEvents();
      status.className = 'status status--success';
      status.textContent = 'Event details saved.';
    } catch (error) {
      message.className = 'form-message form-message--error';
      message.textContent = error.message;
      setFormBusy(form, false);
    }
  });
  return el('section', { class: 'organizer-event-tools' }, [toggle, form]);
}

function eventBannerPanel(event) {
  const suffix = event.id.replaceAll(/[^a-zA-Z0-9_-]/g, '');
  const fileId = `banner-file-${suffix}`;
  const message = el('p', { class: 'form-message', role: 'status', text: '' });
  const fileInput = el('input', { id: fileId, name: 'banner', type: 'file', accept: 'image/png,image/jpeg,image/webp', required: true });
  const form = el('form', { class: 'banner-upload-form' }, [
    el('div', { class: 'field' }, [el('label', { for: fileId, text: 'Event banner (PNG, JPEG or WebP; up to 2 MB)' }), fileInput]),
    el('button', { type: 'submit', class: 'button button--secondary button--small', text: event.bannerUrl ? 'Replace banner' : 'Upload banner' }),
    message,
  ]);
  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      message.className = 'form-message form-message--error';
      message.textContent = 'Choose an image no larger than 2 MB.';
      return;
    }
    setFormBusy(form, true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener('load', () => resolve(reader.result));
        reader.addEventListener('error', () => reject(new Error('The image could not be read.')));
        reader.readAsDataURL(file);
      });
      await api.uploadEventBanner(event.id, dataUrl);
      await loadEvents();
      status.className = 'status status--success';
      status.textContent = 'Event banner uploaded.';
    } catch (error) {
      message.className = 'form-message form-message--error';
      message.textContent = error.message;
      setFormBusy(form, false);
    }
  });
  const children = [form];
  if (event.bannerUrl) {
    children.push(el('button', { type: 'button', class: 'button button--text button--small', text: 'Remove banner', onclick: async (clickEvent) => {
      clickEvent.currentTarget.disabled = true;
      try {
        await api.removeEventBanner(event.id);
        await loadEvents();
        status.className = 'status status--success';
        status.textContent = 'Event banner removed.';
      } catch (error) {
        message.className = 'form-message form-message--error';
        message.textContent = error.message;
        clickEvent.currentTarget.disabled = false;
      }
    } }));
  }
  return el('section', { class: 'organizer-event-tools' }, children);
}

function tierEditForm(event, tier) {
  const suffix = tier.id.replaceAll(/[^a-zA-Z0-9_-]/g, '');
  const price = (tier.priceCents / 100).toFixed(2).replace(/\.00$/, '');
  const form = el('form', { class: 'tier-edit-form' }, [
    el('div', { class: 'field' }, [el('label', { for: `edit-tier-name-${suffix}`, text: 'Ticket category' }), el('input', { id: `edit-tier-name-${suffix}`, name: 'name', value: tier.name, required: true })]),
    el('div', { class: 'form-row' }, [
      el('div', { class: 'field' }, [el('label', { for: `edit-tier-price-${suffix}`, text: 'Price (₦)' }), el('input', { id: `edit-tier-price-${suffix}`, name: 'price', type: 'number', min: 0, step: '0.01', value: price, required: true })]),
      el('div', { class: 'field' }, [el('label', { for: `edit-tier-capacity-${suffix}`, text: 'Capacity' }), el('input', { id: `edit-tier-capacity-${suffix}`, name: 'capacity', type: 'number', min: tier.sold || 1, step: 1, value: tier.capacity, required: true })]),
    ]),
    el('div', { class: 'field' }, [el('label', { for: `edit-tier-limit-${suffix}`, text: 'Maximum tickets per booking' }), el('input', { id: `edit-tier-limit-${suffix}`, name: 'maxPerBooking', type: 'number', min: 1, max: 10, value: tier.maxPerBooking ?? 10, required: true })]),
    el('button', { type: 'submit', class: 'button button--secondary button--small', text: 'Save ticket category' }),
    el('p', { class: 'form-message', role: 'status', text: '' }),
  ]);
  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    setFormBusy(form, true);
    const message = form.querySelector('.form-message');
    try {
      const fields = new FormData(form);
      const naira = Number(fields.get('price'));
      if (!Number.isFinite(naira) || naira < 0) throw new Error('Enter a valid ticket price.');
      await api.updateTier(event.id, tier.id, {
        name: fields.get('name'),
        priceCents: Math.round(naira * 100),
        capacity: Number(fields.get('capacity')),
        maxPerBooking: Number(fields.get('maxPerBooking')),
      });
      await loadEvents();
      status.className = 'status status--success';
      status.textContent = 'Ticket category updated.';
    } catch (error) {
      message.className = 'form-message form-message--error';
      message.textContent = error.message;
      setFormBusy(form, false);
    }
  });
  return form;
}

function tierManagementPanel(event, tiers) {
  return el('details', { class: 'tier-management' }, [
    el('summary', { text: 'Manage ticket categories' }),
    tiers.length
      ? el('div', { class: 'tier-management__items' }, tiers.map((tier) => el('details', { class: 'tier-management__item' }, [
        el('summary', { text: `${tier.name} · ${formatMoney(tier.priceCents)} · ${tier.sold}/${tier.capacity} sold` }),
        tierEditForm(event, tier),
      ])))
      : el('p', { class: 'organizer-event__empty-tier', text: 'Add your first ticket category below.' }),
  ]);
}

function staffAssignmentPanel(event) {
  const tiers = Array.isArray(event.tiers) ? event.tiers : [];
  const status = el('p', { class: 'form-message', role: 'status', text: '' });
  const assignedList = el('ul', { class: 'organizer-attendee-list__items' });
  const categoryAssignmentList = el('ul', { class: 'organizer-attendee-list__items' });
  const selectId = `staff-select-${event.id.replaceAll(/[^a-zA-Z0-9_-]/g, '')}`;
  const select = el('select', { id: selectId, name: 'userId', required: true });
  const form = el('form', { class: 'staff-assignment-form', hidden: true }, [
    el('div', { class: 'field' }, [el('label', { for: selectId, text: 'Staff account' }), select]),
    el('button', { type: 'submit', class: 'button button--secondary button--small', text: 'Assign to all ticket categories' }),
  ]);
  const tierStaffId = `tier-staff-select-${event.id.replaceAll(/[^a-zA-Z0-9_-]/g, '')}`;
  const tierSelectId = `tier-select-${event.id.replaceAll(/[^a-zA-Z0-9_-]/g, '')}`;
  const tierStaffSelect = el('select', { id: tierStaffId, name: 'userId', required: true });
  const tierSelect = el('select', { id: tierSelectId, name: 'tierId', required: true });
  const tierForm = el('form', { class: 'staff-assignment-form', hidden: true }, [
    el('div', { class: 'form-row' }, [
      el('div', { class: 'field' }, [el('label', { for: tierStaffId, text: 'Staff account' }), tierStaffSelect]),
      el('div', { class: 'field' }, [el('label', { for: tierSelectId, text: 'Ticket category' }), tierSelect]),
    ]),
    el('button', { type: 'submit', class: 'button button--secondary button--small', text: 'Assign to category' }),
  ]);
  const content = el('div', { class: 'organizer-event-tools__content' }, [
    el('p', { class: 'field-hint', text: 'Assign staff to all ticket categories or select a specific category. Category assignments limit that staff member to the selected categories. Create staff accounts with npm run staff:create.' }),
    el('h4', { class: 'organizer-event__subhead', text: 'Whole-event staff' }),
    form,
    assignedList,
    el('h4', { class: 'organizer-event__subhead', text: 'Ticket-category staff' }),
    tierForm,
    categoryAssignmentList,
    status,
  ]);
  const panel = el('details', { class: 'organizer-event-tools staff-assignment-panel' }, [
    el('summary', { text: 'Manage event check-in staff' }),
    content,
  ]);
  async function refresh() {
    status.className = 'form-message';
    status.textContent = 'Loading staff assignments...';
    try {
      const response = await api.listEventStaff(event.id);
      if (!Array.isArray(response?.staff)) throw new Error('The server returned an invalid staff list.');
      const { staff } = response;
      const assigned = staff.filter((person) => person.assigned);
      const available = staff.filter((person) => !person.assigned);
      assignedList.replaceChildren(...assigned.map((person) => el('li', { class: 'organizer-attendee-row' }, [
        el('span', { text: `${person.name ? `${person.name} - ${person.email}` : person.email}${person.assignedTierIds?.length ? ` · limited to ${person.assignedTierIds.map((id) => tiers.find((tier) => tier.id === id)?.name || 'ticket category').join(', ')}` : ' · all categories'}` }),
        el('button', {
          type: 'button', class: 'button button--text button--small', text: 'Remove',
          onclick: async (clickEvent) => {
            clickEvent.currentTarget.disabled = true;
            try { await api.removeStaffFromEvent(event.id, person.id); await refresh(); }
            catch (error) { status.className = 'form-message form-message--error'; status.textContent = error.message; clickEvent.currentTarget.disabled = false; }
          },
        }),
      ])));
      select.replaceChildren(el('option', { value: '', text: available.length ? 'Choose a staff account' : 'No unassigned staff accounts' }));
      select.append(...available.map((person) => el('option', { value: person.id, text: person.name ? `${person.name} - ${person.email}` : person.email })));
      select.disabled = !available.length;
      form.hidden = !available.length;
      form.querySelector('button[type="submit"]').disabled = !available.length;

      const categoryAssigned = staff.flatMap((person) => (person.assignedTierIds ?? [])
        .map((assignedTierId) => ({ person, tier: tiers.find((item) => item.id === assignedTierId) })))
        .filter((item) => item.tier);
      categoryAssignmentList.replaceChildren(...categoryAssigned.map(({ person, tier }) => el('li', { class: 'organizer-attendee-row' }, [
        el('span', { text: `${person.name ? `${person.name} - ${person.email}` : person.email} · ${tier.name}` }),
        el('button', {
          type: 'button', class: 'button button--text button--small', text: 'Remove',
          onclick: async (clickEvent) => {
            clickEvent.currentTarget.disabled = true;
            try { await api.removeStaffFromTier(event.id, tier.id, person.id); await refresh(); }
            catch (error) { status.className = 'form-message form-message--error'; status.textContent = error.message; clickEvent.currentTarget.disabled = false; }
          },
        }),
      ])));
      tierStaffSelect.replaceChildren(el('option', { value: '', text: staff.length ? 'Choose a staff account' : 'No staff accounts available' }));
      tierStaffSelect.append(...staff.map((person) => el('option', { value: person.id, text: person.name ? `${person.name} - ${person.email}` : person.email })));
      tierSelect.replaceChildren(el('option', { value: '', text: tiers.length ? 'Choose a ticket category' : 'Create a ticket category first' }));
      tierSelect.append(...tiers.map((tier) => el('option', { value: tier.id, text: tier.name })));
      const canAssignCategories = staff.length > 0 && tiers.length > 0;
      tierStaffSelect.disabled = !canAssignCategories;
      tierSelect.disabled = !canAssignCategories;
      tierForm.hidden = !canAssignCategories;
      tierForm.querySelector('button[type="submit"]').disabled = !canAssignCategories;
      if (!staff.length) status.textContent = 'No staff accounts are provisioned yet.';
      else if (!assigned.length && !categoryAssigned.length) status.textContent = 'No staff are assigned to this event or its ticket categories yet.';
      else status.textContent = `${assigned.length} whole-event and ${categoryAssigned.length} ticket-category assignment${categoryAssigned.length === 1 ? '' : 's'} configured.`;
    } catch (error) {
      status.className = 'form-message form-message--error';
      status.textContent = `Could not load staff assignments: ${error.message}`;
    }
  }

  panel.addEventListener('toggle', () => { if (panel.open) refresh(); });
  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api.assignStaffToEvent(event.id, select.value);
      await refresh();
    } catch (error) {
      status.className = 'form-message form-message--error';
      status.textContent = error.message;
      button.disabled = false;
    }
  });
  tierForm.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const button = tierForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api.assignStaffToTier(event.id, tierSelect.value, tierStaffSelect.value);
      await refresh();
    } catch (error) {
      status.className = 'form-message form-message--error';
      status.textContent = error.message;
      button.disabled = false;
    }
  });
  return panel;
}

function eventCard(event) {
  const tiers = event.tiers ?? [];
  const anchorId = `event-${event.id.replaceAll(/[^a-zA-Z0-9_-]/g, '')}`;
  const item = el('li', { class: 'organizer-event', id: anchorId }, [
    el('div', { class: 'organizer-event__cover' }, [el('img', { src: event.bannerUrl || artworkFor(event.category), alt: '', width: 480, height: 240 })]),
    el('div', { class: 'organizer-event__body' }, [
      el('div', { class: 'organizer-event__titleline' }, [
        el('div', {}, [el('span', { class: 'event-card__category', text: event.category || 'Community' }), el('h3', { text: event.title })]),
        el('span', { class: `booking-status booking-status--${event.status}`, text: event.status === 'published' ? 'Published' : 'Draft' }),
      ]),
      el('p', { class: 'booking-row__meta', text: `${formatDate(event.startsAt)} · ${event.venue || event.city} · ${event.city}` }),
      el('p', { class: 'event-id-value', text: `Event ID: ${event.id}` }),
      event.description ? el('p', { class: 'organizer-event__description', text: event.description }) : null,
      el('h4', { class: 'organizer-event__subhead', text: 'Ticket tiers' }),
      tiers.length
        ? el('ul', { class: 'tier-summary-list' }, tiers.map((tier) => el('li', {}, [
          el('strong', { text: tier.name }),
          el('small', { text: `Maximum ${tier.maxPerBooking ?? 10} per booking` }),
          el('span', { text: `${formatMoney(tier.priceCents)} · ${tier.capacity} total${event.status === 'published' ? ` · ${tier.seatsLeft} available` : ''}` }),
        ])))
        : el('p', { class: 'organizer-event__empty-tier', text: 'Add a ticket tier before publishing.' }),
    ]),
  ]);
  if (event.status === 'draft') {
    const publish = el('button', { type: 'button', class: 'button button--primary button--small', text: 'Publish event' });
    publish.addEventListener('click', async () => {
      publish.disabled = true;
      status.className = 'status';
      status.textContent = 'Publishing event…';
      try {
        await api.publishEvent(event.id);
        status.className = 'status status--success';
        status.textContent = 'Your event is now published.';
        await loadEvents();
      } catch (error) {
        showError(error.message);
        publish.disabled = false;
      }
    });
    item.append(publish);
  } else {
    item.append(el('div', { class: 'organizer-event__actions' }, [
      el('a', { class: 'button button--secondary button--small', href: `/event.html?id=${encodeURIComponent(event.id)}`, text: 'View listing' }),
      el('button', { type: 'button', class: 'button button--text button--small', text: 'Unpublish', onclick: async (buttonEvent) => {
        const button = buttonEvent.currentTarget;
        if (!window.confirm(`Unpublish “${event.title}”? Attendees will no longer find it.`)) return;
        button.disabled = true;
        try {
          await api.unpublishEvent(event.id);
          status.className = 'status status--success';
          status.textContent = 'Event unpublished.';
          await loadEvents();
        } catch (error) {
          showError(error.message);
          button.disabled = false;
        }
      } }),
    ]));
  }
  const deleteButton = el('button', { type: 'button', class: 'button button--danger button--small', text: 'Delete event' });
  deleteButton.addEventListener('click', async () => {
    const confirmed = window.confirm(
      `Permanently delete “${event.title}”? Pending or paid bookings must be cancelled/refunded first; checked-in tickets prevent deletion. This also removes cancelled/refunded booking and ticket history, ticket tiers, waitlist entries, staff assignments and the uploaded banner.`,
    );
    if (!confirmed) return;
    deleteButton.disabled = true;
    status.className = 'status';
    status.textContent = 'Deleting event…';
    try {
      await api.deleteEvent(event.id);
      status.className = 'status status--success';
      status.textContent = 'Event deleted.';
      await loadEvents();
    } catch (error) {
      showError(error.message);
      deleteButton.disabled = false;
    }
  });
  item.append(el('div', { class: 'organizer-event__actions' }, [deleteButton]));
  item.append(eventEditPanel(event), eventBannerPanel(event), tierManagementPanel(event, tiers), tierForm(event), staffAssignmentPanel(event));
  if (event.status === 'published') item.append(attendeeBookingsPanel(event));
  return item;
}

function attendeeBookingsPanel(event) {
  const button = el('button', { type: 'button', class: 'button button--secondary button--small', text: 'View all attendees' });
  const content = el('div', { class: 'organizer-attendee-list', hidden: true });
  let loaded = false;

  button.addEventListener('click', async () => {
    content.hidden = !content.hidden;
    if (content.hidden) {
      button.textContent = 'View all attendees';
      return;
    }
    button.textContent = 'Hide attendees';
    if (loaded) return;

    content.replaceChildren(el('p', { class: 'field-hint', text: 'Loading attendee bookings…' }));
    try {
      const response = await api.listEventBookings(event.id);
      if (!Array.isArray(response?.bookings)) throw new Error('The server returned an invalid attendee booking list.');
      const { bookings } = response;
      loaded = true;
      if (!bookings.length) {
        content.replaceChildren(el('p', { class: 'organizer-list__empty', text: 'No attendee bookings for this event yet.' }));
        return;
      }
      const rows = bookings.map((booking) => el('li', { class: 'organizer-attendee-row' }, [
        el('div', { class: 'organizer-attendee-row__main' }, [
          el('strong', { text: booking.attendeeName || 'Attendee' }),
          el('span', { text: `${booking.tierName || 'Ticket'} · ${booking.quantity} ticket${booking.quantity === 1 ? '' : 's'} · ${booking.reference}` }),
          el('span', { class: 'event-id-value', text: `Event ID: ${booking.eventId}` }),
        ]),
        el('span', { class: `booking-status booking-status--${booking.status}`, text: booking.status.replaceAll('_', ' ') }),
      ]));
      content.replaceChildren(el('ul', { class: 'organizer-attendee-list__items' }, rows));
    } catch (error) {
      content.replaceChildren(el('p', { class: 'form-message form-message--error', role: 'alert', text: `Could not load attendee bookings: ${error.message}` }));
    }
  });

  return el('section', { class: 'organizer-attendees' }, [button, content]);
}

function recentBookingRow(booking) {
  return el('li', {}, [
    el('article', { class: 'recent-booking-row' }, [
      el('div', { class: 'recent-booking-row__main' }, [
        el('strong', { text: booking.eventTitle || 'Event booking' }),
        el('span', { class: 'event-id-value', text: `Event ID: ${booking.eventId}` }),
        el('span', { text: `${booking.attendeeName || 'Attendee name not provided'} · ${booking.tierName || 'Ticket'} × ${booking.quantity} · ${formatDate(booking.createdAt)}` }),
      ]),
      el('div', { class: 'recent-booking-row__side' }, [
        el('span', { class: `booking-status booking-status--${booking.status}`, text: booking.status.replace('_', ' ') }),
        el('strong', { text: formatMoney(booking.amountCents) }),
        el('small', { text: booking.reference }),
      ]),
    ]),
  ]);
}

async function loadEvents() {
  eventList.replaceChildren();
  try {
    const eventResponse = await api.listOrganizerEvents();
    if (!Array.isArray(eventResponse?.events)) throw new Error('The server returned an invalid organizer event list.');
    const { events } = eventResponse;
    let overview = null;
    let overviewError = null;
    try {
      ({ overview } = await api.getOrganizerOverview());
    } catch (error) {
      // Older API servers may not expose the optional sales overview yet.
      // Keep event creation and event management usable without that endpoint.
      overviewError = error;
    }

    const publishedEvents = events.filter((event) => event.status === 'published');
    const seatsAvailable = publishedEvents.reduce(
      (total, event) => total + (event.tiers ?? []).reduce(
        (sum, tier) => sum + (tier.seatsLeft ?? tier.capacity - tier.sold),
        0,
      ),
      0,
    );
    document.querySelector('#stat-events').textContent = String(events.length);
    document.querySelector('#stat-published').textContent = String(publishedEvents.length);
    document.querySelector('#stat-bookings').textContent = Number.isFinite(overview?.totalBookings) ? String(overview.totalBookings) : '—';
    document.querySelector('#stat-revenue').textContent = Number.isSafeInteger(overview?.revenueCents) ? formatMoney(overview.revenueCents) : '—';
    document.querySelector('#stat-seats').textContent = String(seatsAvailable);
    document.querySelector('#stat-events').parentElement.querySelector('span').textContent = 'Your events';
    document.querySelector('#stat-bookings').parentElement.querySelector('small').textContent = 'Across your own events';
    document.querySelector('#stat-seats').parentElement.querySelector('small').textContent = 'Across your published events';
    document.querySelector('#events-panel .section-heading__copy')?.remove();
    document.querySelector('#events-panel h2').textContent = 'Your events';
    const emptyMessage = 'You have not created any events. Start with a draft on the left.';
    recentList.replaceChildren();
    const recentBookings = Array.isArray(overview?.recentBookings) ? overview.recentBookings : [];
    if (recentBookings.length) {
      recentList.append(...recentBookings.map(recentBookingRow));
      recentPanel.hidden = false;
    } else if (overview) {
      recentList.append(el('li', { class: 'organizer-list__empty', text: 'No bookings for your events yet.' }));
      recentPanel.hidden = false;
    } else {
      recentPanel.hidden = true;
    }
    if (!events.length) {
      eventList.append(el('li', { class: 'organizer-list__empty', text: emptyMessage }));
    } else {
      eventList.append(...events.map(eventCard));
    }
    return { eventsLoaded: true, overviewError };
  } catch (error) {
    showError(error.message);
    return { eventsLoaded: false, overviewError: null };
  }
}

async function start() {
  if (!getToken()) {
    showError('Log in with an organizer account to manage event listings.');
    return;
  }
  try {
    const user = await api.getCurrentUser();
    if (user.role !== 'organizer') {
      showError('This workspace is available to organizer accounts.');
      return;
    }
    status.textContent = 'Your events are loading…';
    createPanel.hidden = false;
    eventsPanel.hidden = false;
    statsPanel.hidden = false;
    const { eventsLoaded, overviewError } = await loadEvents();
    if (!eventsLoaded) return;
    if (overviewError) {
      status.textContent = 'Your events are available. Sales metrics are unavailable from this API server.';
      return;
    }
    if (user.name) status.textContent = `Welcome back, ${user.name.split(/\s+/)[0]}.`;
    else status.textContent = 'Manage your event listings and ticket availability.';
  } catch (error) {
    showError(`Could not load organizer access: ${error.message}`);
  }
}

createForm.addEventListener('submit', async (submitEvent) => {
  submitEvent.preventDefault();
  setFormBusy(createForm, true);
  status.className = 'status';
  status.textContent = 'Creating your event draft…';
  try {
    const fields = new FormData(createForm);
    const startValue = String(fields.get('startsAt'));
    const startsAt = new Date(startValue);
    if (Number.isNaN(startsAt.getTime())) throw new Error('Choose a valid date and time.');
    await api.createEvent({
      title: fields.get('title'),
      city: fields.get('city'),
      venue: fields.get('venue'),
      category: fields.get('category'),
      description: fields.get('description'),
      startsAt: startsAt.toISOString(),
    });
    createForm.reset();
    status.className = 'status status--success';
    const { eventsLoaded, overviewError } = await loadEvents();
    if (!eventsLoaded) {
      status.textContent = 'Draft created, but the event list could not refresh.';
    } else if (overviewError) {
      status.textContent = 'Draft created and listed. Sales metrics are unavailable from this API server.';
    } else {
      status.textContent = 'Draft created. Add at least one ticket tier before publishing.';
    }
  } catch (error) {
    showError(error.message);
  } finally {
    setFormBusy(createForm, false);
  }
});

start();
