// All browser requests go through this module. It adds the signed bearer token
// when a session exists and keeps the API's { error: { code, message } } shape.

import { clearToken, getToken } from './session.js';

async function request(path, { method = 'GET', body } = {}) {
  const headers = { accept: 'application/json' };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const detail = payload.error ?? {};
    if (detail.code === 'UNAUTHENTICATED') clearToken();
    throw Object.assign(new Error(detail.message ?? `Request failed with status ${response.status}`), {
      status: response.status,
      code: detail.code ?? 'REQUEST_FAILED',
      firstUsedAt: detail.firstUsedAt,
    });
  }
  return payload;
}

function queryString(criteria = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export async function signup({ name, phone, email, password }) {
  return request('/api/auth/signup', { method: 'POST', body: { name, phone, email, password } });
}

export async function login({ email, password }) {
  return request('/api/auth/login', { method: 'POST', body: { email, password } });
}

export async function getCurrentUser() {
  const { user } = await request('/api/auth/me');
  return user;
}

export async function logout() {
  return request('/api/auth/logout', { method: 'POST' });
}

export async function listEvents(criteria = {}) {
  return request(`/api/events${queryString(criteria)}`);
}

export async function getEvent(id) {
  return request(`/api/events/${encodeURIComponent(id)}`);
}

export async function createBooking({ tierId, quantity }) {
  return request('/api/bookings', { method: 'POST', body: { tierId, quantity } });
}

export async function pay(reference, paymentToken) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/pay`, {
    method: 'POST',
    body: { paymentToken },
  });
}

export async function listMyBookings() {
  return request('/api/bookings');
}

export async function listMyTickets() {
  return request('/api/tickets');
}

export async function getTicketToken(reference, ticketId) {
  const query = new URLSearchParams({ ticketId });
  return request(`/api/bookings/${encodeURIComponent(reference)}/ticket-token?${query}`);
}

export async function listCheckinEvents() {
  return request('/api/checkin/events');
}

export async function listEventStaff(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/staff`);
}

export async function assignStaffToEvent(eventId, userId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/staff`, { method: 'POST', body: { userId } });
}

export async function removeStaffFromEvent(eventId, userId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/staff/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}

export async function assignStaffToTier(eventId, tierId, userId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/tiers/${encodeURIComponent(tierId)}/staff`, {
    method: 'POST', body: { userId },
  });
}

export async function removeStaffFromTier(eventId, tierId, userId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/tiers/${encodeURIComponent(tierId)}/staff/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export async function checkInTicket({ ticketCode, eventId }) {
  return request('/api/checkin', { method: 'POST', body: { ticketCode, eventId } });
}

export async function cancelBooking(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/cancel`, { method: 'POST' });
}

export async function getCancellationQuote(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/cancellation-quote`);
}

export async function joinWaitlist({ tierId, quantity }) {
  return request('/api/waitlist', { method: 'POST', body: { tierId, quantity } });
}

export async function listMyWaitlist() {
  return request('/api/waitlist/mine');
}

export async function acceptWaitlistOffer(id) {
  return request(`/api/waitlist/${encodeURIComponent(id)}/accept`, { method: 'POST' });
}

export async function listOrganizerEvents() {
  return request('/api/events/mine');
}

export async function listEventBookings(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/bookings`);
}

export async function getOrganizerOverview() {
  return request('/api/organizer/overview');
}

export async function createEvent(event) {
  return request('/api/events', { method: 'POST', body: event });
}

export async function updateEvent(eventId, fields) {
  return request(`/api/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', body: fields });
}

export async function deleteEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
}

export async function uploadEventBanner(eventId, dataUrl) {
  return request(`/api/events/${encodeURIComponent(eventId)}/banner`, { method: 'POST', body: { dataUrl } });
}

export async function removeEventBanner(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/banner`, { method: 'DELETE' });
}

export async function addTier(eventId, tier) {
  return request(`/api/events/${encodeURIComponent(eventId)}/tiers`, { method: 'POST', body: tier });
}

export async function updateTier(eventId, tierId, fields) {
  return request(`/api/events/${encodeURIComponent(eventId)}/tiers/${encodeURIComponent(tierId)}`, { method: 'PATCH', body: fields });
}

export async function publishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/publish`, { method: 'POST' });
}

export async function unpublishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/unpublish`, { method: 'POST' });
}
