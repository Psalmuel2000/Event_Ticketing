import * as api from '../api.js';
import { clear, el, formatCountdown, formatDate, formatMoney } from '../ui.js';
import { clearToken, getToken } from '../session.js';

const status = document.querySelector('#status');
const list = document.querySelector('#bookings');
const waitlist = document.querySelector('#waitlist');
let countdownTimers = [];

function clearCountdowns() {
  for (const timer of countdownTimers) clearInterval(timer);
  countdownTimers = [];
}

function signInPrompt(message) {
  status.className = 'error';
  status.replaceChildren(
    `${message} `,
    el('a', { href: `/login?next=${encodeURIComponent('/tickets')}`, text: 'Sign in' }),
  );
}

function makePaymentForm(booking) {
  const errorBox = el('p', { class: 'error', role: 'alert', text: '' });
  const selectId = `payment-${booking.reference}`;
  const select = el('select', { id: selectId, name: 'paymentToken' }, [
    el('option', { value: 'tok_success', text: 'Test card that works' }),
    el('option', { value: 'tok_declined', text: 'Test card that is declined' }),
  ]);
  const button = el('button', { type: 'submit', class: 'primary', text: `Pay ${formatMoney(booking.amountCents)}` });
  const form = el('form', { class: 'pay-form' }, [
    el('label', { for: selectId, text: 'Payment method (test only)' }),
    select,
    button,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    errorBox.textContent = '';
    try {
      await api.pay(booking.reference, select.value);
      await loadTickets('Payment succeeded. Your ticket is confirmed.');
    } catch (error) {
      errorBox.textContent = error.code === 'PAYMENT_DECLINED'
        ? 'Your card was declined. You can choose another test card and try again.'
        : error.message;
      button.disabled = false;
    }
  });
  return el('div', {}, [form, errorBox]);
}

function ticketQrCard(booking) {
  const status = el('p', { class: 'status', role: 'status', text: 'Creating your signed ticket code…' });
  const imageBox = el('div', { class: 'ticket-qr-image-box' });
  const retry = el('button', { type: 'button', text: 'Try QR again', hidden: true });
  const section = el('section', { class: 'ticket-qr', 'aria-label': `Entry code for booking ${booking.reference}` }, [
    el('h3', { text: 'Entry QR code' }),
    status,
    imageBox,
    retry,
  ]);

  async function loadQr() {
    retry.disabled = true;
    retry.hidden = true;
    status.className = 'status';
    status.textContent = 'Creating your signed ticket code…';
    imageBox.replaceChildren();
    try {
      const { ticketCode } = await api.getTicketToken(booking.reference);
      if (typeof globalThis.qrcode !== 'function') throw new Error('The QR encoder did not load');
      const qr = globalThis.qrcode(0, 'M');
      qr.addData(ticketCode);
      qr.make();
      const image = el('img', {
        class: 'ticket-qr-image',
        src: qr.createDataURL(5, 4),
        alt: `Entry QR code for booking ${booking.reference}`,
        width: 192,
        height: 192,
      });
      imageBox.append(image);
      status.textContent = 'Show this code to event staff at the entrance.';
    } catch (error) {
      status.className = 'error';
      status.textContent = `Could not create this ticket QR code: ${error.message}`;
      retry.hidden = false;
    } finally {
      retry.disabled = false;
    }
  }

  retry.addEventListener('click', loadQr);
  loadQr();
  return section;
}

function bookingCard(booking) {
  const card = el('li', { class: 'booking-card' }, [
    el('h2', { text: `Booking ${booking.reference}` }),
    el('p', { class: 'meta', text: `Event ${booking.eventId} · ${formatDate(booking.createdAt)}` }),
    el('p', { text: `${booking.quantity} ticket(s) · ${formatMoney(booking.amountCents)} · ${booking.status}` }),
    el('a', { href: `/event?id=${encodeURIComponent(booking.eventId)}`, text: 'View event' }),
  ]);

  if (booking.status === 'pending') card.append(makePaymentForm(booking));
  if (booking.status === 'paid') card.append(ticketQrCard(booking));
  if (booking.status === 'pending' || booking.status === 'paid') {
    const message = el('p', { class: 'error', role: 'alert', text: '' });
    const cancel = el('button', { type: 'button', text: 'Cancel booking' });
    cancel.addEventListener('click', async () => {
      cancel.disabled = true;
      message.textContent = '';
      try {
        const quote = await api.getCancellationQuote(booking.reference);
        const refundText = quote.refundCents > 0
          ? `Refund: ${formatMoney(quote.refundCents)}.`
          : 'Refund: ₦0.';
        if (!window.confirm(`Cancel booking ${booking.reference}? ${refundText} This action cannot be undone.`)) {
          cancel.disabled = false;
          return;
        }
        const result = await api.cancelBooking(booking.reference);
        await loadTickets(`Booking cancelled. Refund issued: ${formatMoney(result.refundCents ?? 0)}.`);
      } catch (error) {
        message.textContent = error.code === 'EVENT_STARTED'
          ? 'This event has started, so the booking cannot be cancelled.'
          : `Could not cancel booking: ${error.message}`;
        cancel.disabled = false;
      }
    });
    card.append(cancel, message);
  }
  return card;
}

function waitlistCard(entry) {
  const card = el('li', { class: 'booking-card' }, [
    el('h2', { text: `Ticket tier ${entry.tierId}` }),
    el('p', { text: `${entry.quantity} ticket(s) · ${entry.status}` }),
  ]);
  if (entry.status === 'offered' && entry.offerExpiresAt) {
    const timer = el('p', { class: 'countdown', role: 'timer', text: '' });
    const accept = el('button', { type: 'button', class: 'primary', text: 'Accept offer' });
    let refreshQueued = false;
    const tick = () => {
      const seconds = Math.ceil((Date.parse(entry.offerExpiresAt) - Date.now()) / 1000);
      if (seconds <= 0) {
        timer.textContent = 'Offer expired';
        accept.disabled = true;
        if (!refreshQueued) {
          refreshQueued = true;
          setTimeout(() => loadTickets('An expired offer has passed to the next attendee.'), 500);
        }
        return false;
      }
      timer.textContent = `Offer expires in ${formatCountdown(seconds)}`;
      return true;
    };
    tick();
    countdownTimers.push(setInterval(() => { if (!tick()) clearCountdowns(); }, 1000));
    accept.addEventListener('click', async () => {
      accept.disabled = true;
      try {
        await api.acceptWaitlistOffer(entry.id);
        await loadTickets('Offer accepted. Complete payment for your booking below.');
      } catch (error) {
        timer.textContent = error.code === 'OFFER_EXPIRED' ? 'Offer expired' : error.message;
        accept.disabled = error.code === 'OFFER_EXPIRED';
        if (!accept.disabled) accept.disabled = false;
      }
    });
    card.append(timer, accept);
  } else if (entry.status === 'waiting') {
    card.append(el('p', { class: 'meta', text: `Joined ${formatDate(entry.joinedAt)}` }));
  } else if (entry.status === 'accepted') {
    card.append(el('p', { class: 'meta', text: `Booking ${entry.bookingReference ?? ''}` }));
  }
  return card;
}

async function loadTickets(notice = '') {
  clearCountdowns();
  if (!getToken()) {
    signInPrompt('Sign in as an attendee to view your tickets.');
    return;
  }
  status.className = 'status';
  status.textContent = notice || 'Loading your tickets…';
  clear(list);
  clear(waitlist);
  try {
    const user = await api.getCurrentUser();
    if (user.role !== 'attendee') {
      status.className = 'error';
      status.textContent = 'This page is for attendee accounts.';
      return;
    }
    const [{ bookings }, { entries }] = await Promise.all([api.listMyBookings(), api.listMyWaitlist()]);
    status.className = 'status';
    status.textContent = notice || `${bookings.length} booking(s) · ${entries.length} waitlist entry(s)`;
    if (bookings.length) list.append(...bookings.map(bookingCard));
    if (entries.length) waitlist.append(...entries.map(waitlistCard));
    if (!bookings.length && !entries.length) status.textContent = 'You have no bookings or waitlist entries yet.';
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      clearToken();
      signInPrompt('Your session has expired. Sign in again to view your tickets.');
    } else if (error.code === 'FORBIDDEN') {
      status.className = 'error';
      status.textContent = 'Only attendees can view tickets.';
    } else {
      status.className = 'error';
      status.textContent = `Could not load tickets: ${error.message}`;
    }
  }
}

loadTickets();
