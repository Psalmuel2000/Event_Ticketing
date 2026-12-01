import * as api from '../api.js';
import { saveToken } from '../session.js';

const status = document.querySelector('#status');
const loginForm = document.querySelector('#login-form');
const signupForm = document.querySelector('#signup-form');

function finishSignIn(user) {
  const next = new URLSearchParams(location.search).get('next');
  if (next?.startsWith('/') && !next.startsWith('//')) {
    location.assign(next);
  } else if (user.role === 'organizer') {
    location.assign('/organizer');
  } else if (user.role === 'attendee') {
    location.assign('/tickets');
  } else if (user.role === 'staff') {
    location.assign('/checkin');
  } else {
    location.assign('/');
  }
}

async function submitForm(form, action, successMessage) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  status.className = 'status';
  status.textContent = 'Working…';
  try {
    const data = Object.fromEntries(new FormData(form));
    const result = await action(data);
    saveToken(result.token);
    status.textContent = successMessage;
    finishSignIn(result.user);
  } catch (error) {
    status.className = 'error';
    status.textContent = error.message;
    button.disabled = false;
  }
}

loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  submitForm(loginForm, api.login, 'Signed in.');
});

signupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  submitForm(signupForm, api.signup, 'Account created.');
});
