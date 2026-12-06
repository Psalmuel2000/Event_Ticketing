import * as api from '../api.js';
import { artworkFor, el, emptyState, formatDate, formatMoney } from '../ui.js';
import { getToken } from '../session.js';

const status = document.querySelector('#status');
const ticketList = document.querySelector('#ticket-list');
const pendingList = document.querySelector('#pending-list');
const wantedReference = new URLSearchParams(location.search).get('reference');

function signInPrompt(message) {
  status.className = 'status status--error';
  status.replaceChildren(message, ' ', el('a', {
    href: `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`,
    text: 'Log in',
  }));
}

function paymentForm(booking, { canPay }) {
  const error = el('p', { class: 'form-message', role: 'alert', text: '' });
  const methodId = `pay-method-${booking.reference}`;
  const select = el('select', { id: methodId, name: 'paymentToken' }, [
    el('option', { value: 'tok_success', text: 'Demo card - approved' }),
    el('option', { value: 'tok_declined', text: 'Demo card - declined' }),
  ]);
  const button = el('button', { type: 'submit', class: 'button button--primary button--small', text: `Pay ${formatMoney(booking.amountCents)}` });
  const form = el('form', { class: 'pending-payment-form' }, [
    el('label', { for: methodId, text: 'Payment method (demo only)' }), select, button,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    error.className = 'form-message';
    error.textContent = '';
    try {
      await api.pay(booking.reference, select.value);
      await loadTickets('Payment confirmed. Your individual digital tickets are ready.');
    } catch (problem) {
      error.classList.add('form-message--error');
      error.textContent = problem.code === 'PAYMENT_DECLINED'
        ? 'The demo card was declined. Pick another option and try again.'
        : problem.code === 'BOOKING_EXPIRED'
          ? 'This seat hold expired. Find the event again to restart your booking.'
          : problem.message;
      button.disabled = false;
    }
  });
  const paymentControls = canPay
    ? [form, error]
    : [el('p', { class: 'field-hint', text: 'Only attendee accounts can pay for ticket bookings.' })];
  return el('div', { class: 'pending-payment' }, [
    el('div', {}, [
      el('span', { class: 'booking-status booking-status--pending', text: 'Payment pending' }),
      el('h3', { text: booking.event?.title || `Event ${booking.eventId}` }),
      el('p', { text: `${booking.quantity} x ${booking.tier?.name || 'Ticket'} - ${formatMoney(booking.amountCents)}` }),
      booking.holdUntil ? el('p', { class: 'ticket-note', text: `Seat hold ends ${formatDate(booking.holdUntil)}` }) : null,
    ]),
    ...paymentControls,
  ]);
}

function createQr(ticket, container) {
  if (!ticket.ticketCode || typeof globalThis.qrcode !== 'function') return;
  const qr = globalThis.qrcode(0, 'M');
  qr.addData(ticket.ticketCode);
  qr.make();
  const src = qr.createDataURL(5, 4);
  container.append(
    el('h3', { text: 'Individual ticket QR' }),
    el('img', {
      class: 'ticket-qr-image',
      src,
      width: 208,
      height: 208,
      alt: `Signed QR code for ticket ${ticket.ticketId}`,
    }),
    el('p', { class: 'qr-message', text: 'Show this code to event staff. Each ticket has its own code.' }),
    el('a', {
      class: 'button button--secondary button--small qr-download',
      href: src,
      download: `group47-ticket-${ticket.ticketId}.gif`,
      text: 'Download QR image',
    }),
  );
}

function ticketStatus(ticket) {
  return ({
    valid: 'Valid ticket',
    checked_in: 'Checked in',
    cancelled: 'Cancelled',
    refunded: 'Refunded',
  })[ticket.status] ?? ticket.status;
}

function digitalTicket(ticket) {
  const event = ticket.event ?? {};
  const category = ticket.tier?.name || 'General admission';
  const statusLabel = ticketStatus(ticket);
  const hasCode = Boolean(ticket.ticketCode);
  const pass = el('article', { class: 'digital-ticket', 'data-ticket-id': ticket.ticketId }, [
    el('div', { class: 'digital-ticket__cover' }, [
      el('img', { src: event.bannerUrl || artworkFor(event.category), alt: '', width: 1200, height: 460 }),
      el('div', { class: 'digital-ticket__cover-shade' }),
      el('div', { class: 'digital-ticket__cover-content' }, [
        el('img', { src: '/images/group47-logo.svg', width: 176, height: 46, alt: 'DSA 2.0 Group 47' }),
        el('span', { class: `booking-status booking-status--${ticket.status}`, text: statusLabel }),
        el('p', { class: 'eyebrow', text: event.category || 'Event ticket' }),
        el('h2', { text: event.title || `Event ${ticket.eventId}` }),
      ]),
    ]),
    el('div', { class: 'digital-ticket__main' }, [
      el('div', { class: 'digital-ticket__details' }, [
        el('div', { class: 'ticket-detail-grid' }, [
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Attendee' }), el('strong', { text: ticket.attendeeName || 'Attendee' })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Event ID' }), el('strong', { class: 'ticket-reference', text: ticket.eventId })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Ticket ID' }), el('strong', { class: 'ticket-reference', text: ticket.ticketId })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Booking reference' }), el('strong', { class: 'ticket-reference', text: ticket.bookingReference })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Event date and time' }), el('strong', { text: event.startsAt ? formatDate(event.startsAt) : 'To be announced' })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Venue' }), el('strong', { text: `${event.venue || 'Details to be announced'}${event.city ? ` - ${event.city}` : ''}` })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Ticket category' }), el('strong', { text: category })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Ticket status' }), el('strong', { text: statusLabel })]),
          el('div', { class: 'ticket-detail' }, [el('span', { text: 'Issued at' }), el('strong', { text: formatDate(ticket.issuedAt) })]),
          ticket.checkedInAt ? el('div', { class: 'ticket-detail' }, [el('span', { text: 'Checked in at' }), el('strong', { text: formatDate(ticket.checkedInAt) })]) : null,
        ]),
        el('div', { class: 'ticket-total' }, [el('span', { text: 'Ticket price' }), el('strong', { text: formatMoney(ticket.tier?.priceCents ?? 0) })]),
      ]),
      el('aside', { class: 'digital-ticket__qr', 'aria-label': 'Individual digital ticket QR code' }, hasCode ? [] : [
        el('div', { class: 'ticket-used-icon', text: ticket.status === 'checked_in' ? '✓' : '×', 'aria-hidden': 'true' }),
        el('h3', { text: ticket.status === 'cancelled' || ticket.status === 'refunded' ? 'Admission rejected' : 'Ticket unavailable' }),
        el('p', { text: 'This ticket has no valid admission code.' }),
      ]),
    ]),
    el('div', { class: 'digital-ticket__footer' }, [
      el('p', { class: 'ticket-note', text: 'Keep this QR code private. Each ticket for the booking has a different Ticket ID and code.' }),
      el('div', { class: 'ticket-actions no-print' }, [
        el('button', { type: 'button', class: 'button button--primary button--small', text: 'Print ticket', onclick: () => window.print() }),
        el('a', { class: 'button button--text button--small', href: '/my-bookings.html', text: 'Back to bookings' }),
      ]),
    ]),
  ]);
  if (hasCode) createQr(ticket, pass.querySelector('.digital-ticket__qr'));
  return pass;
}

async function loadTickets(notice = '') {
  status.className = 'status';
  status.textContent = notice || 'Loading your tickets...';
  ticketList.replaceChildren();
  pendingList.replaceChildren();
  if (!getToken()) {
    signInPrompt('Log in as an attendee to view your digital tickets.');
    return;
  }
  try {
    const user = await api.getCurrentUser();
    if (!['attendee', 'organizer'].includes(user.role)) {
      status.className = 'status status--error';
      status.textContent = 'Digital tickets are available to attendee and organizer accounts.';
      return;
    }
    const [{ bookings }, { tickets }] = await Promise.all([api.listMyBookings(), api.listMyTickets()]);
    const wanted = wantedReference?.toUpperCase();
    const visibleTickets = wanted ? tickets.filter((ticket) => ticket.bookingReference === wanted) : tickets;
    const pendingBookings = wanted ? bookings.filter((booking) => booking.reference === wanted && booking.status === 'pending') : bookings.filter((booking) => booking.status === 'pending');
    const pending = pendingBookings;
    if (visibleTickets.length) ticketList.append(...visibleTickets.map(digitalTicket));
    else if (!pending.length) {
      const message = wanted
        ? 'No tickets for this booking are available to this account.'
        : 'Individual tickets appear here after a successful payment. Find an event and make a plan.';
      ticketList.append(emptyState({ title: 'No digital tickets to show', message, href: '/events.html', action: 'Browse events' }));
    }
    if (pending.length) pendingList.append(...pending.map((booking) => paymentForm(booking, { canPay: user.role === 'attendee' })));
    else document.querySelector('#pending-heading').textContent = 'No pending payments';
    const validCount = visibleTickets.filter((ticket) => ticket.status === 'valid').length;
    status.textContent = notice || `${visibleTickets.length} individual ticket${visibleTickets.length === 1 ? '' : 's'} shown - ${validCount} ready for admission`;
  } catch (error) {
    status.className = 'status status--error';
    status.textContent = error.code === 'UNAUTHENTICATED' ? 'Your session has expired. Please log in again.' : `Could not load your tickets: ${error.message}`;
  }
}

loadTickets();
