import * as api from '../api.js';
import { clearToken, saveToken } from '../session.js';
import { destinationForRole, LOGIN_ROLE_OPTIONS, selectedLoginRoleMatches } from '../role-navigation.js';

const form = document.querySelector('#login-form');
const status = document.querySelector('#status');
const picker = document.querySelector('#login-role-picker');
const roleTrigger = document.querySelector('#login-role-trigger');
const roleListbox = document.querySelector('#login-role-options');
const selectedRoleInput = document.querySelector('#login-role');
const selectedRoleLabel = document.querySelector('#login-role-value');
const selectedRoleDescription = document.querySelector('#login-role-description');
const selectedRoleIcon = document.querySelector('#login-role-icon');
const roleOptions = [...roleListbox.querySelectorAll('[role="option"]')];

function setRolePickerOpen(open, focusOption = null) {
  roleTrigger.setAttribute('aria-expanded', String(open));
  roleListbox.setAttribute('aria-hidden', String(!open));
  roleListbox.dataset.open = String(open);
  roleOptions.forEach((option) => { option.tabIndex = -1; });
  if (open && focusOption) focusOption.focus();
}

function setSelectedRole(option) {
  const role = LOGIN_ROLE_OPTIONS.find((item) => item.value === option.dataset.loginRole);
  if (!role) return;
  selectedRoleInput.value = role.value;
  selectedRoleLabel.textContent = role.label;
  selectedRoleDescription.textContent = role.description;
  selectedRoleIcon.replaceChildren(option.querySelector('.role-picker__option-icon svg').cloneNode(true));
  roleOptions.forEach((item) => {
    const selected = item === option;
    item.setAttribute('aria-selected', String(selected));
    item.classList.toggle('is-selected', selected);
  });
  setRolePickerOpen(false);
  status.className = 'form-message';
  status.textContent = '';
}

roleTrigger.addEventListener('click', () => {
  const opening = roleTrigger.getAttribute('aria-expanded') !== 'true';
  setRolePickerOpen(opening, opening ? roleOptions.find((option) => option.getAttribute('aria-selected') === 'true') ?? roleOptions[0] : null);
});

roleTrigger.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const selected = roleOptions.find((option) => option.getAttribute('aria-selected') === 'true');
    setRolePickerOpen(true, selected ?? (event.key === 'ArrowUp' ? roleOptions.at(-1) : roleOptions[0]));
  } else if (event.key === 'Escape') {
    setRolePickerOpen(false);
  }
});

roleOptions.forEach((option, index) => {
  option.addEventListener('click', () => {
    setSelectedRole(option);
    roleTrigger.focus();
  });
  option.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      roleOptions[(index + direction + roleOptions.length) % roleOptions.length].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      roleOptions[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      roleOptions.at(-1).focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setRolePickerOpen(false);
      roleTrigger.focus();
    }
  });
});

document.addEventListener('pointerdown', (event) => {
  if (!picker.contains(event.target)) setRolePickerOpen(false);
});

picker.addEventListener('focusout', (event) => {
  if (!picker.contains(event.relatedTarget)) setRolePickerOpen(false);
});

function togglePassword(button) {
  const input = document.getElementById(button.dataset.togglePassword);
  const visible = input.type === 'password';
  input.type = visible ? 'text' : 'password';
  button.textContent = visible ? 'Hide' : 'Show';
  button.setAttribute('aria-pressed', String(visible));
}

document.querySelectorAll('[data-toggle-password]').forEach((button) => button.addEventListener('click', () => togglePassword(button)));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  const selectedRole = selectedRoleInput.value;
  if (!selectedRole) {
    status.className = 'form-message form-message--error';
    status.textContent = 'Choose the role assigned to your account before signing in.';
    roleTrigger.focus();
    return;
  }
  button.disabled = true;
  status.className = 'form-message';
  status.textContent = 'Signing you in…';
  try {
    const result = await api.login({
      email: form.elements.email.value,
      password: form.elements.password.value,
    });
    if (!selectedLoginRoleMatches(selectedRole, result.user)) {
      try {
        await api.logout();
      } catch {
        // A failed role check must not leave the newly-issued browser session active.
      }
      clearToken();
      const actualRole = LOGIN_ROLE_OPTIONS.find((option) => option.value === result.user?.role)?.label ?? 'another role';
      status.className = 'form-message form-message--error';
      status.textContent = `This account is assigned the ${actualRole} role, not ${selectedRoleLabel.textContent}. Select the matching role or contact the course operator if your access needs to change.`;
      button.disabled = false;
      roleTrigger.focus();
      return;
    }
    saveToken(result.token);
    status.classList.add('form-message--success');
    status.textContent = 'You’re signed in. One moment…';
    const next = new URLSearchParams(location.search).get('next');
    location.assign(destinationForRole(result.user, next));
  } catch (error) {
    status.classList.add('form-message--error');
    status.textContent = error.code === 'INVALID_CREDENTIALS'
      ? 'That email and password combination was not recognized. Please try again.'
      : error.message;
    button.disabled = false;
  }
});
