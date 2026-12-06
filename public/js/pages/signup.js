import * as api from '../api.js';
import { saveToken } from '../session.js';

const form = document.querySelector('#signup-form');
const status = document.querySelector('#status');

for (const button of document.querySelectorAll('[data-toggle-password]')) {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.togglePassword);
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    button.textContent = visible ? 'Hide' : 'Show';
    button.setAttribute('aria-pressed', String(visible));
  });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  const fields = Object.fromEntries(new FormData(form));
  const password = String(fields.password ?? '');
  const confirmation = String(fields.confirmPassword ?? '');
  status.className = 'form-message';
  if (password.length < 8) {
    status.classList.add('form-message--error');
    status.textContent = 'Choose a password with at least 8 characters.';
    return;
  }
  if (password !== confirmation) {
    status.classList.add('form-message--error');
    status.textContent = 'Your passwords do not match. Please check both fields.';
    form.elements.confirmPassword.focus();
    return;
  }
  const fullName = `${fields.firstName} ${fields.lastName}`.trim();
  if (fullName.length > 100) {
    status.classList.add('form-message--error');
    status.textContent = 'First and last name together must be 100 characters or fewer.';
    return;
  }
  button.disabled = true;
  status.textContent = 'Creating your account…';
  try {
    const result = await api.signup({
      name: fullName,
      role: fields.role,
      email: fields.email,
      password,
    });
    saveToken(result.token);
    status.classList.add('form-message--success');
    if (result.user.role === 'organizer') {
      status.textContent = 'Your organizer account is ready. Opening your organizer workspace…';
      location.assign('/organizer.html');
    } else if (result.user.role === 'staff') {
      status.textContent = 'Your staff account is ready. An organizer must assign you to an event before check-in.';
      location.assign('/checkin.html');
    } else {
      status.textContent = 'Your attendee account is ready. Opening My Tickets…';
      location.assign('/my-bookings.html');
    }
  } catch (error) {
    status.classList.add('form-message--error');
    status.textContent = error.message;
    button.disabled = false;
  }
});
