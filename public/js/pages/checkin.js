import * as api from '../api.js';

const form = document.querySelector('#checkin-form');
const status = document.querySelector('#status');
const submitButton = form.querySelector('button[type="submit"]');

form.hidden = true;

try {
  const user = await api.getCurrentUser();
  if (user.role !== 'staff') {
    status.className = 'error';
    status.textContent = 'Staff accounts are required to check in tickets.';
  } else {
    status.textContent = 'Ready to check in tickets.';
    form.hidden = false;
  }
} catch (error) {
  status.className = 'error';
  status.textContent = error.code === 'UNAUTHENTICATED'
    ? 'Sign in with a staff account to check in tickets.'
    : `Could not verify staff access: ${error.message}`;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submitButton.disabled = true;
  status.className = 'status';
  status.textContent = 'Checking ticket…';
  const values = new FormData(form);
  try {
    const result = await api.checkInTicket({
      eventId: String(values.get('eventId')).trim(),
      ticketCode: String(values.get('ticketCode')).trim(),
    });
    status.className = 'success';
    status.textContent = `Admitted. Booking ${result.bookingReference} checked in at ${new Date(result.checkedInAt).toLocaleString()}.`;
    form.elements.ticketCode.value = '';
  } catch (error) {
    status.className = 'error';
    if (error.code === 'DUPLICATE') {
      const firstUsed = error.firstUsedAt ? new Date(error.firstUsedAt).toLocaleString() : 'an earlier time';
      status.textContent = `Duplicate scan. This ticket was first used at ${firstUsed}.`;
    } else if (error.code === 'INVALID') {
      status.textContent = 'This code is invalid, cancelled, refunded, or belongs to another event.';
    } else if (error.code === 'UNAUTHENTICATED') {
      status.textContent = 'Your session expired. Sign in with a staff account again.';
      form.hidden = true;
    } else {
      status.textContent = error.message;
    }
  } finally {
    submitButton.disabled = false;
  }
});
