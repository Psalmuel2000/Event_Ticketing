import * as api from '../api.js';
import { clear, el, emptyState, formatCountdown, formatDate, formatMoney } from '../ui.js';
import { getToken } from '../session.js';

const status = document.querySelector('#status');
const list = document.querySelector('#booking-list');
const waitlistList = document.querySelector('#waitlist-list');
const waitlistStatus = document.querySelector('#waitlist-status');
const tabButtons = [...document.querySelectorAll('[data-booking-filter]')];
let bookings = [];
let waitlist = [];
let activeFilter = 'upcoming';
let timers = [];

function clearTimers() {
  timers.forEach(clearInterval);
  timers = [];
}

function signInPrompt(message) {
  status.className = 'status status--error';
  status.replaceChildren(message, ' ', el('a', { href: `/login.html?next=${encodeURIComponent('/my-bookings.html')}`, text: 'Log in' }));
}

function getBookingFilter(booking) {
  if (['cancelled', 'refunded'].includes(booking.status)) return 'cancelled';
  return booking.event?.startsAt && Date.parse(booking.event.startsAt) < Date.now() ? 'past' : 'upcoming';
}

function statusTitle(value) {
  return ({ pending: 'Payment pending', paid: 'Confirmed', checked_in: 'Checked in', cancelled: 'Cancelled', refunded: 'Refunded' })[value] ?? value;
}

function bookingCard(booking) {
  const ticketHref = `/tickets.html?reference=${encodeURIComponent(booking.reference)}`;
  const card = el('article', { class: 'booking-row' }, [
    el('div', { class: 'booking-row__date', 'aria-hidden': 'true' }, [
      el('span', { text: booking.event?.startsAt ? new Date(booking.event.startsAt).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', month: 'short' }) : 'G47' }),
      el('strong', { text: booking.event?.startsAt ? new Date(booking.event.startsAt).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', day: '2-digit' }) : '—' }),
    ]),
    el('div', { class: 'booking-row__main' }, [
      el('div', { class: 'booking-row__titleline' }, [
        el('div', {}, [
          el('span', { class: 'event-card__category', text: booking.event?.category || 'Event' }),
          el('h3', { text: booking.event?.title || `Event ${booking.eventId}` }),
          el('span', { class: 'event-id-value', text: `Event ID: ${booking.event?.id || booking.eventId}` }),
        ]),
        el('span', { class: `booking-status booking-status--${booking.status}`, text: statusTitle(booking.status) }),
      ]),
      el('p', { class: 'booking-row__meta', text: `${booking.event ? formatDate(booking.event.startsAt) : formatDate(booking.createdAt)} · ${booking.event?.venue || booking.event?.city || 'Venue details unavailable'}` }),
      el('p', { class: 'booking-row__ticket', text: `${booking.quantity} × ${booking.tier?.name || `Ticket tier ${booking.tierId}`} · ${formatMoney(booking.amountCents)} · Ref ${booking.reference}` }),
    ]),
    el('div', { class: 'booking-row__actions' }, [
      booking.status === 'pending'
        ? el('a', { class: 'button button--primary button--small', href: ticketHref, text: 'Complete payment' })
        : ['paid', 'checked_in'].includes(booking.status)
          ? el('a', { class: 'button button--primary button--small', href: ticketHref, text: 'View ticket' })
          : null,
      ['pending', 'paid'].includes(booking.status)
        ? el('button', { type: 'button', class: 'button button--text button--small', text: 'Cancel booking', onclick: () => cancelBooking(booking) })
        : null,
    ]),
  ]);
  return el('li', {}, [card]);
}

async function cancelBooking(booking) {
  try {
    const quote = await api.getCancellationQuote(booking.reference);
    const refund = quote.refundCents > 0 ? `The estimated refund is ${formatMoney(quote.refundCents)}.` : 'The estimated refund is ₦0.';
    if (!window.confirm(`Cancel ${booking.event?.title || `booking ${booking.reference}`}? ${refund} This cannot be undone.`)) return;
    await api.cancelBooking(booking.reference);
    await loadDashboard('Your booking was cancelled.');
  } catch (error) {
    status.className = 'status status--error';
    status.textContent = error.code === 'EVENT_STARTED' ? 'This event has started, so the booking cannot be cancelled.' : `Could not cancel this booking: ${error.message}`;
  }
}

function renderBookings() {
  clear(list);
  const visible = bookings.filter((booking) => getBookingFilter(booking) === activeFilter);
  const label = activeFilter === 'cancelled' ? 'cancelled or refunded' : activeFilter;
  if (!visible.length) {
    const empty = activeFilter === 'upcoming'
      ? emptyState({ title: 'Nothing booked just yet', message: 'Find a concert, meetup or new experience to look forward to.', href: '/events.html', action: 'Browse events' })
      : emptyState({ title: `No ${label} bookings`, message: 'Your booking history will show here when you have one.', href: '/events.html', action: 'Explore events' });
    list.append(el('li', { class: 'booking-list__empty' }, [empty]));
  } else {
    list.append(...visible.map(bookingCard));
  }
  tabButtons.forEach((button) => {
    const selected = button.dataset.bookingFilter === activeFilter;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  list.setAttribute('aria-labelledby', `tab-${activeFilter}`);
}

function waitlistCard(entry, { canAccept }) {
  const card = el('article', { class: 'waitlist-row' }, [
    el('div', { class: 'waitlist-row__icon', 'aria-hidden': 'true', text: '↗' }),
    el('div', { class: 'waitlist-row__main' }, [
      el('h3', { text: entry.eventTitle || 'Event waitlist' }),
      el('p', { text: `${entry.quantity} × ${entry.tierName || 'Ticket'} · ${entry.status}` }),
    ]),
  ]);
  if (entry.status === 'offered' && entry.offerExpiresAt) {
    const timer = el('p', { class: 'hold-countdown', role: 'timer', text: '' });
    const accept = canAccept ? el('button', { class: 'button button--primary button--small', type: 'button', text: 'Accept offer' }) : null;
    let refreshed = false;
    const tick = () => {
      const seconds = Math.ceil((Date.parse(entry.offerExpiresAt) - Date.now()) / 1000);
      if (seconds <= 0) {
        timer.textContent = 'Offer expired';
        if (accept) accept.disabled = true;
        if (!refreshed) {
          refreshed = true;
          setTimeout(() => loadDashboard('An expired seat offer has moved to the next person.'), 500);
        }
        return false;
      }
      timer.textContent = `Offer ends in ${formatCountdown(seconds)}`;
      return true;
    };
    tick();
    timers.push(setInterval(() => { if (!tick()) clearTimers(); }, 1000));
    if (accept) {
      accept.addEventListener('click', async () => {
        accept.disabled = true;
        try {
          await api.acceptWaitlistOffer(entry.id);
          await loadDashboard('You accepted the seat offer. Complete payment from your upcoming bookings.');
        } catch (error) {
          timer.textContent = error.code === 'OFFER_EXPIRED' ? 'Offer expired' : error.message;
          accept.disabled = error.code === 'OFFER_EXPIRED';
        }
      });
      card.append(timer, accept);
    } else {
      card.append(timer, el('small', { text: 'Only attendee accounts can accept a ticket offer.' }));
    }
  } else if (entry.status === 'waiting') {
    card.append(el('small', { text: `Joined ${formatDate(entry.joinedAt)}` }));
  } else if (entry.status === 'accepted') {
    card.append(el('a', { class: 'button button--secondary button--small', href: `/tickets.html?reference=${encodeURIComponent(entry.bookingReference ?? '')}`, text: 'Open booking' }));
  }
  return el('li', {}, [card]);
}

async function loadDashboard(notice = '') {
  clearTimers();
  if (!getToken()) {
    signInPrompt('Log in with an attendee account to see your bookings.');
    return;
  }
  status.className = 'status';
  status.textContent = notice || 'Loading your bookings…';
  try {
    const user = await api.getCurrentUser();
    if (!['attendee', 'organizer'].includes(user.role)) {
      status.className = 'status status--error';
      status.textContent = 'My bookings is available to attendee and organizer accounts.';
      return;
    }
    const [{ bookings: loadedBookings }, { entries }] = await Promise.all([api.listMyBookings(), api.listMyWaitlist()]);
    bookings = loadedBookings;
    waitlist = entries;
    const firstName = user.name?.trim().split(/\s+/)[0];
    document.querySelector('#welcome-heading').textContent = firstName ? `Welcome, ${firstName}.` : 'My bookings';
    document.querySelector('#stat-total').textContent = String(bookings.length);
    document.querySelector('#stat-upcoming').textContent = String(bookings.filter((booking) => getBookingFilter(booking) === 'upcoming').length);
    document.querySelector('#stat-confirmed').textContent = String(bookings.filter((booking) => ['paid', 'checked_in'].includes(booking.status)).reduce((sum, booking) => sum + booking.quantity, 0));
    status.className = 'status';
    status.textContent = notice || `${bookings.length} booking${bookings.length === 1 ? '' : 's'} in your account`;
    renderBookings();
    clear(waitlistList);
    waitlistStatus.textContent = entries.length ? `${entries.length} waitlist ${entries.length === 1 ? 'place' : 'places'}` : 'You are not waiting for any tickets.';
    if (entries.length) waitlistList.append(...entries.map((entry) => waitlistCard(entry, { canAccept: user.role === 'attendee' })));
  } catch (error) {
    status.className = 'status status--error';
    status.textContent = error.code === 'UNAUTHENTICATED' ? 'Your session has expired. Please log in again.' : `Could not load your bookings: ${error.message}`;
  }
}

tabButtons.forEach((button, index) => {
  button.addEventListener('click', () => {
    activeFilter = button.dataset.bookingFilter;
    renderBookings();
  });
  button.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const next = tabButtons[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length];
    next.focus();
    next.click();
  });
});

loadDashboard();
