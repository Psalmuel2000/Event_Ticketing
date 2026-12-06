import * as api from '../api.js';
import { el, formatDate } from '../ui.js';

const form = document.querySelector('#checkin-form');
const status = document.querySelector('#status');
const resultPanel = document.querySelector('#checkin-result');
const eventSelect = document.querySelector('#event-id');
const selectedEventId = document.querySelector('#selected-event-id');
const refreshEventsButton = document.querySelector('#refresh-events');
const codeInput = document.querySelector('#ticket-code');
const cameraToggle = document.querySelector('#camera-toggle');
const cameraStatus = document.querySelector('#camera-status');
const video = document.querySelector('#scan-video');
const submitButton = form.querySelector('button[type="submit"]');
let stream;
let scanning = false;
let detector;
let userRole;
let assignedEventsAvailable = false;

function safeErrorMessage(error, fallback) {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  return !message || message.toLowerCase() === 'null' || message.toLowerCase() === 'undefined'
    ? fallback
    : message;
}

function showResult(kind, title, message, details = [], eyebrow = 'Admission result') {
  resultPanel.className = `checkin-result checkin-result--${kind}`;
  const icon = kind === 'success' ? '✓' : kind === 'warning' ? '!' : '×';
  resultPanel.replaceChildren(
    el('span', { class: 'checkin-result__placeholder', text: icon, 'aria-hidden': 'true' }),
    el('p', { class: 'eyebrow', text: eyebrow }),
    el('h2', { text: title }),
    el('p', { class: 'checkin-result__message', text: message }),
    details.length ? el('dl', { class: 'checkin-result__details' }, details.flatMap(([label, value]) => [
      el('dt', { text: label }), el('dd', { text: value }),
    ])) : null,
  );
}

async function loadAssignedEvents() {
  const previousEventId = eventSelect.value;
  refreshEventsButton.disabled = true;
  eventSelect.disabled = true;
  submitButton.disabled = true;
  status.className = 'status';
  status.textContent = 'Loading events assigned to your account…';
  try {
    const response = await api.listCheckinEvents();
    if (!Array.isArray(response?.events) || response.events.some((event) => typeof event?.id !== 'string' || !event.id.trim())) {
      throw new Error('The server returned an invalid event list.');
    }
    const { events } = response;
    eventSelect.replaceChildren(el('option', { value: '', text: 'Choose an event' }), ...events.map((event) => {
      const categories = Array.isArray(event.tiers) ? event.tiers.map((tier) => tier.name).filter(Boolean) : [];
      const categoryText = categories.length ? ` · Categories: ${categories.join(', ')}` : '';
      return el('option', {
        value: event.id,
        text: `${event.title} · ${event.city} · ${formatDate(event.startsAt)}${categoryText} · ID ${event.id}`,
      });
    }));
    eventSelect.value = events.some((event) => event.id === previousEventId) ? previousEventId : '';
    assignedEventsAvailable = events.length > 0;
    eventSelect.disabled = !assignedEventsAvailable;
    submitButton.disabled = !assignedEventsAvailable || !eventSelect.value;
    status.className = 'status';
    status.textContent = events.length
      ? `${events.length} event${events.length === 1 ? '' : 's'} available for check-in.`
      : userRole === 'organizer'
        ? 'You have no events available for check-in yet.'
        : 'No events are assigned to your staff account yet. Ask an organizer to assign you under Manage event check-in staff, then refresh this list.';
    selectedEventId.textContent = eventSelect.value
      ? `Event ID: ${eventSelect.value}`
      : 'Event ID: choose an event to cross-check against the attendee ticket.';
  } catch (error) {
    status.className = 'status status--error';
    if (error.code === 'UNAUTHENTICATED') {
      form.hidden = true;
      status.replaceChildren(
        'Your session expired. Please ',
        el('a', { href: `/login.html?next=${encodeURIComponent('/checkin.html')}`, text: 'log in again' }),
        '.',
      );
      return;
    }
    status.textContent = `Could not load assigned events: ${safeErrorMessage(error, 'Please try again.')}`;
    eventSelect.disabled = !assignedEventsAvailable;
    submitButton.disabled = !assignedEventsAvailable || !eventSelect.value;
  } finally {
    refreshEventsButton.disabled = false;
  }
}

async function loadPage() {
  status.textContent = 'Checking your event check-in access…';
  form.hidden = true;
  refreshEventsButton.disabled = true;
  try {
    const user = await api.getCurrentUser();
    if (!['staff', 'organizer'].includes(user.role)) {
      status.className = 'status status--error';
      status.textContent = 'This area is available to organizers and assigned event staff.';
      showResult('error', 'Check-in access required', 'Sign in as an organizer or assigned staff member to verify tickets.');
      return;
    }
    userRole = user.role;
    form.hidden = false;
    if (navigator.mediaDevices?.getUserMedia && 'BarcodeDetector' in globalThis) {
      detector = new BarcodeDetector({ formats: ['qr_code'] });
      cameraToggle.hidden = false;
    } else {
      cameraStatus.textContent = 'Camera scanning is not available in this browser. Paste the ticket code below.';
    }
    await loadAssignedEvents();
  } catch (error) {
    status.className = 'status status--error';
    status.replaceChildren(
      error.code === 'UNAUTHENTICATED' ? 'Sign in with an organizer or staff account to continue. ' : `Could not verify check-in access: ${error.message} `,
      ...(error.code === 'UNAUTHENTICATED' ? [el('a', { href: `/login.html?next=${encodeURIComponent('/checkin.html')}`, text: 'Log in' })] : []),
    );
  }
}

function stopCamera() {
  scanning = false;
  if (stream) stream.getTracks().forEach((track) => track.stop());
  stream = undefined;
  video.srcObject = null;
  video.hidden = true;
  cameraToggle.textContent = 'Start camera';
}

async function scanNextFrame() {
  if (!scanning) return;
  try {
    const codes = await detector.detect(video);
    if (codes[0]?.rawValue) {
      codeInput.value = codes[0].rawValue;
      stopCamera();
      cameraStatus.textContent = 'QR code captured. Review the event, then verify the ticket.';
      submitButton.focus();
      return;
    }
    setTimeout(scanNextFrame, 250);
  } catch {
    stopCamera();
    cameraStatus.textContent = 'The camera could not read that code. Paste the ticket code instead.';
  }
}

cameraToggle.addEventListener('click', async () => {
  if (scanning) {
    stopCamera();
    cameraStatus.textContent = 'Camera scanning stopped.';
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    scanning = true;
    cameraToggle.textContent = 'Stop camera';
    cameraStatus.textContent = 'Point the camera at the attendee’s ticket QR code.';
    scanNextFrame();
  } catch {
    stopCamera();
    cameraStatus.textContent = 'Camera access was unavailable. Paste the ticket code instead.';
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const chosenEventId = eventSelect.value.trim();
  if (!chosenEventId || ['null', 'undefined'].includes(chosenEventId.toLowerCase())) {
    status.className = 'status status--error';
    status.textContent = 'Choose the event that matches the Event ID on the attendee ticket.';
    showResult('error', 'Choose an event', 'Select the correct event before verifying this ticket.');
    return;
  }
  status.className = 'status';
  status.textContent = 'Verifying ticket with the server…';
  showResult('pending', 'Checking ticket…', 'The ticket code or ID and paid booking status are being verified.');
  submitButton.disabled = true;
  refreshEventsButton.disabled = true;
  try {
    const verified = await api.checkInTicket({
      eventId: chosenEventId,
      ticketCode: codeInput.value.trim(),
    });
    status.textContent = 'Admission recorded successfully.';
    showResult('success', 'Admission Approved', 'VALID TICKET. This individual ticket has been admitted.', [
      ['Attendee', verified.attendeeName || 'Attendee'],
      ['Event', verified.eventTitle || eventSelect.selectedOptions[0]?.textContent || 'Event'],
      ['Event ID', verified.eventId || chosenEventId],
      ['Ticket ID', verified.ticketId],
      ['Ticket category', verified.tierName || 'General admission'],
      ['Booking reference', verified.bookingReference],
      ['Checked in', formatDate(verified.checkedInAt)],
    ], 'VALID TICKET');
    codeInput.value = '';
  } catch (error) {
    status.className = 'status status--error';
    if (error.code === 'DUPLICATE') {
      const usedAt = error.firstUsedAt ? formatDate(error.firstUsedAt) : 'an earlier time';
      status.textContent = `Duplicate scan. This ticket was first admitted at ${usedAt}.`;
      showResult('warning', 'Ticket already used', `This ticket was first checked in at ${usedAt}. Do not admit it again.`, [], 'DUPLICATE TICKET');
    } else if (error.code === 'EVENT_MISMATCH') {
      const message = safeErrorMessage(error, 'EVENT MISMATCH: select the event shown on this ticket.');
      status.textContent = message;
      showResult('error', 'EVENT MISMATCH', message, [], 'EVENT MISMATCH');
    } else if (error.code === 'ADMISSION_REJECTED') {
      const message = safeErrorMessage(error, 'ADMISSION REJECTED: this ticket was cancelled or refunded.');
      status.textContent = message;
      showResult('error', 'Admission rejected', message, [], 'ADMISSION REJECTED');
    } else if (error.code === 'INVALID') {
      const errorMessage = safeErrorMessage(error, 'This ticket code is invalid, cancelled, refunded, or belongs to a different event. Double-check the selected Event ID against the attendee ticket.');
      const message = errorMessage === 'This ticket code is invalid or cannot be admitted'
        ? `${errorMessage}. Double-check the selected Event ID against the attendee ticket.`
        : errorMessage;
      status.textContent = message;
      showResult('error', 'Invalid ticket', message, [], 'INVALID TICKET');
    } else if (error.code === 'UNAUTHENTICATED' || error.code === 'FORBIDDEN') {
      status.textContent = error.code === 'FORBIDDEN' ? 'Only the event organizer or staff assigned to this event can check in tickets.' : 'Your session expired. Please log in again.';
      showResult('error', 'Check-in access required', status.textContent);
      form.hidden = error.code === 'UNAUTHENTICATED';
    } else {
      const message = safeErrorMessage(error, 'The server could not verify this ticket. Please try again.');
      status.textContent = message;
      showResult('error', 'Could not verify ticket', message);
    }
  } finally {
    submitButton.disabled = !assignedEventsAvailable || !eventSelect.value;
    refreshEventsButton.disabled = false;
  }
});

refreshEventsButton.addEventListener('click', loadAssignedEvents);

eventSelect.addEventListener('change', () => {
  selectedEventId.textContent = eventSelect.value
    ? `Event ID: ${eventSelect.value}`
    : 'Event ID: choose an event to cross-check against the attendee ticket.';
  submitButton.disabled = !assignedEventsAvailable || !eventSelect.value;
});

window.addEventListener('pagehide', stopCamera);
loadPage();
