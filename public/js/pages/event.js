import * as api from '../api.js';
import { artworkFor, clear, el, formatCountdown, formatDate, formatMoney } from '../ui.js';
import { getToken } from '../session.js';

const page = document.querySelector('#page');
const eventId = new URLSearchParams(location.search).get('id');
let countdownTimer;

function showError(message) {
  clear(page);
  page.append(
    el('p', { class: 'eyebrow', text: 'Event details' }),
    el('h1', { text: 'We could not open this event' }),
    el('p', { role: 'alert', class: 'status status--error', text: message }),
    el('a', { class: 'button button--primary', href: '/events.html', text: 'Back to events' }),
  );
}

function showConfirmation(event, tier, booking) {
  clearInterval(countdownTimer);
  clear(page);
  page.append(el('section', { class: 'confirmation-card' }, [
    el('span', { class: 'confirmation-card__mark', text: '✓', 'aria-hidden': 'true' }),
    el('p', { class: 'eyebrow', text: 'You’re on the list' }),
    el('h1', { text: 'Your plans are official.' }),
    el('p', { class: 'confirmation-card__copy', text: `${booking.quantity} ${tier.name} ticket${booking.quantity === 1 ? '' : 's'} for ${event.title}.` }),
    el('p', { class: 'confirmation-card__reference', text: `Booking reference · ${booking.reference}` }),
    el('p', { class: 'price-large', text: `Paid ${formatMoney(booking.amountCents)}` }),
    el('div', { class: 'hero__actions' }, [
      el('a', { class: 'button button--primary', href: `/tickets.html?reference=${encodeURIComponent(booking.reference)}`, text: 'Open your ticket' }),
      el('a', { class: 'button button--secondary', href: '/events.html', text: 'Explore more events' }),
    ]),
  ]));
}

function showCheckout(event, tier, booking) {
  const checkout = document.querySelector('#checkout');
  clear(checkout);
  const timer = el('p', { class: 'hold-countdown', role: 'timer', 'aria-live': 'polite', text: '' });
  const errorBox = el('p', { role: 'alert', class: 'form-message', text: '' });
  const paymentId = 'payment-method';
  const select = el('select', { id: paymentId, name: 'paymentToken' }, [
    el('option', { value: 'tok_success', text: 'Demo card · approved' }),
    el('option', { value: 'tok_declined', text: 'Demo card · declined' }),
  ]);
  const payButton = el('button', { type: 'submit', class: 'button button--primary button--wide', text: `Pay ${formatMoney(booking.amountCents)}` });
  const form = el('form', { class: 'checkout-form' }, [
    el('div', { class: 'checkout-summary' }, [
      el('span', { text: `${booking.quantity} × ${tier.name}` }),
      el('strong', { text: formatMoney(booking.amountCents) }),
    ]),
    el('p', { class: 'checkout-event-name', text: event.title }),
    el('label', { for: paymentId, text: 'Payment method (demo only)' }),
    select,
    payButton,
  ]);
  const holdUntil = booking.holdUntil ? Date.parse(booking.holdUntil) : Date.now() + 10 * 60 * 1000;
  let expired = false;
  const tick = () => {
    const seconds = Math.ceil((holdUntil - Date.now()) / 1000);
    if (seconds <= 0) {
      expired = true;
      clearInterval(countdownTimer);
      timer.textContent = 'Your ticket hold has ended.';
      timer.classList.add('hold-countdown--expired');
      payButton.disabled = true;
      errorBox.textContent = 'The seats are no longer held. Choose a ticket again to restart.';
      return;
    }
    timer.textContent = `Your seats are held for ${formatCountdown(seconds)}`;
  };
  tick();
  countdownTimer = setInterval(tick, 1000);

  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    if (expired) return;
    errorBox.textContent = '';
    payButton.disabled = true;
    try {
      const paid = await api.pay(booking.reference, select.value);
      showConfirmation(event, tier, paid);
    } catch (error) {
      errorBox.classList.add('form-message--error');
      errorBox.textContent = error.code === 'PAYMENT_DECLINED'
        ? 'The demo card was declined. Choose another method and try again.'
        : error.code === 'BOOKING_EXPIRED'
          ? 'Your hold ended before payment completed. Please select your tickets again.'
          : `Payment could not be completed: ${error.message}`;
      payButton.disabled = false;
    }
  });
  checkout.append(
    el('p', { class: 'eyebrow', text: 'Secure checkout' }),
    el('h2', { text: 'Almost there.' }),
    el('p', { class: 'checkout-copy', text: 'Your seats are held while you complete this demo payment.' }),
    timer,
    form,
    errorBox,
  );
  checkout.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function tierCard(event, tier, { canBook }) {
  const soldOut = tier.seatsLeft <= 0;
  const bookingLimit = Math.min(10, tier.maxPerBooking ?? 10);
  const max = soldOut ? bookingLimit : Math.min(bookingLimit, tier.seatsLeft);
  const quantityId = `quantity-${tier.id}`;
  const quantity = el('input', { id: quantityId, name: 'quantity', type: 'number', min: 1, max, value: 1, inputmode: 'numeric', required: true });
  const total = el('output', { class: 'tier-card__total', for: quantityId, text: formatMoney(tier.priceCents) });
  const message = el('p', { class: 'form-message', role: 'status', 'aria-live': 'polite', text: '' });
  const button = el('button', {
    type: 'submit',
    class: soldOut ? 'button button--secondary button--wide' : 'button button--primary button--wide',
    text: soldOut ? 'Join waitlist' : 'Continue to payment',
  });
  const updateTotal = () => {
    const qty = Number(quantity.value);
    total.textContent = Number.isInteger(qty) && qty > 0 ? formatMoney(tier.priceCents * qty) : 'Choose quantity';
  };
  quantity.addEventListener('input', updateTotal);

  const form = el('form', { class: 'tier-card__form' }, [
    el('div', { class: 'quantity-control' }, [
      el('label', { for: quantityId, text: `Quantity · up to ${max}` }),
      quantity,
    ]),
    el('div', { class: 'tier-card__checkout-total' }, [el('span', { text: 'Total' }), total]),
    button,
  ]);
  if (canBook) form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const count = Number(quantity.value);
    if (!Number.isInteger(count) || count < 1 || count > max) {
      message.classList.add('form-message--error');
      message.textContent = `Choose from 1 to ${max} tickets.`;
      return;
    }
    message.className = 'form-message';
    message.textContent = '';
    button.disabled = true;
    try {
      if (soldOut) {
        await api.joinWaitlist({ tierId: tier.id, quantity: count });
        message.classList.add('form-message--success');
        message.textContent = 'You joined the waitlist. Any seat offer will appear in My bookings.';
        button.textContent = 'You’re on the list';
        return;
      }
      const booking = await api.createBooking({ tierId: tier.id, quantity: count });
      showCheckout(event, tier, booking);
      button.disabled = false;
    } catch (error) {
      if (error.code === 'UNAUTHENTICATED') {
        message.replaceChildren('Sign in with an attendee account to continue. ', el('a', {
          href: `/login.html?next=${encodeURIComponent(`/event.html?id=${event.id}`)}`,
          text: 'Log in',
        }));
      } else if (error.code === 'FORBIDDEN') {
        message.textContent = 'Only attendee accounts can book tickets or join the waitlist.';
      } else if (error.code === 'SOLD_OUT' || error.code === 'NOT_SOLD_OUT') {
        message.textContent = `${error.message} Refresh the page to see the latest availability.`;
      } else {
        message.textContent = error.message;
      }
      message.classList.add('form-message--error');
      button.disabled = false;
    }
  });

  const bookingActions = canBook
    ? [form, message]
    : [el('p', { class: 'field-hint', text: 'Only attendee accounts can book tickets or join the waitlist.' })];

  return el('article', { class: `tier-card${soldOut ? ' tier-card--sold-out' : ''}` }, [
    el('div', { class: 'tier-card__top' }, [
      el('div', {}, [el('p', { class: 'eyebrow', text: soldOut ? 'No seats remaining' : 'Ticket type' }), el('h3', { text: tier.name })]),
      el('strong', { class: 'tier-card__price', text: formatMoney(tier.priceCents) }),
    ]),
    el('p', { class: soldOut ? 'tier-card__availability tier-card__availability--sold' : 'tier-card__availability', text: soldOut ? 'Sold out · Join the waitlist for a seat offer.' : `${tier.seatsLeft} seat${tier.seatsLeft === 1 ? '' : 's'} left` }),
    ...bookingActions,
  ]);
}

function renderEvent(event, { canBook = true } = {}) {
  document.title = `${event.title} | Group 47`;
  clear(page);
  page.append(
    el('nav', { class: 'breadcrumbs', 'aria-label': 'Breadcrumb' }, [
      el('a', { href: '/events.html', text: 'Events' }),
      el('span', { text: ' / ' }),
      el('span', { 'aria-current': 'page', text: event.title }),
    ]),
    el('section', { class: 'event-detail-hero' }, [
      el('img', { class: 'event-detail-hero__image', src: event.bannerUrl || artworkFor(event.category), alt: `${event.category || 'Community'} event artwork`, width: 1200, height: 600 }),
      el('div', { class: 'event-detail-hero__shade' }),
      el('div', { class: 'event-detail-hero__content' }, [
        el('span', { class: 'event-card__category', text: event.category || 'Community' }),
        el('h1', { text: event.title }),
        el('p', { text: `${formatDate(event.startsAt)} · ${event.city}` }),
      ]),
    ]),
    el('div', { class: 'event-detail-layout' }, [
      el('section', { class: 'event-description panel' }, [
        el('p', { class: 'eyebrow', text: 'The experience' }),
        el('h2', { text: 'A day worth looking forward to.' }),
        el('p', { class: 'event-description__copy', text: event.description || `Join us at ${event.venue || event.city} for ${event.title}. Choose a ticket type and book your place.` }),
        el('div', { class: 'event-facts' }, [
          el('div', {}, [el('span', { text: 'Date & time' }), el('strong', { text: formatDate(event.startsAt) })]),
          el('div', {}, [el('span', { text: 'Event ID' }), el('strong', { class: 'event-id-value', text: event.id })]),
          el('div', {}, [el('span', { text: 'Location' }), el('strong', { text: `${event.venue || 'Venue details to be announced'} · ${event.city}` })]),
        ]),
      ]),
      el('aside', { class: 'ticket-selection panel', 'aria-labelledby': 'ticket-selection-heading' }, [
        el('div', { class: 'ticket-selection__heading' }, [el('div', {}, [el('p', { class: 'eyebrow', text: 'Choose your place' }), el('h2', { id: 'ticket-selection-heading', text: 'Tickets' })]), el('span', { class: 'ticket-selection__count', text: `${event.seatsLeft} left` })]),
        el('div', { class: 'tier-list' }, event.tiers.map((tier) => tierCard(event, tier, { canBook }))),
      ]),
    ]),
    el('section', { id: 'checkout', class: 'checkout-panel panel', 'aria-live': 'polite' }),
  );
}

async function loadEvent() {
  if (!eventId) {
    showError('Choose an event from the events list to view its details.');
    return;
  }
  try {
    let canBook = true;
    if (getToken()) {
      try {
        const user = await api.getCurrentUser();
        canBook = user.role === 'attendee';
      } catch (error) {
        if (error.code !== 'UNAUTHENTICATED') throw error;
      }
    }
    const event = await api.getEvent(eventId);
    renderEvent(event, { canBook });
  } catch (error) {
    showError(error.code === 'NOT_FOUND' ? 'This event is not available or may have been unpublished.' : error.message);
  }
}

loadEvent();
