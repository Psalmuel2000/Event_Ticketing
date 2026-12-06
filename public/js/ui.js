// Shared, text-safe browser UI helpers for Group 47.
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  node.append(...[].concat(children).filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export function clear(node) {
  node.replaceChildren();
}

export function formatMoney(cents) {
  if (!Number.isFinite(cents)) return 'Price unavailable';
  return `₦${(cents / 100).toLocaleString('en-NG', {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Date to be announced';
  return date.toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function dateParts(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { month: 'TBA', day: '—' };
  const parts = new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos', month: 'short', day: '2-digit',
  }).formatToParts(date);
  return {
    month: parts.find((part) => part.type === 'month')?.value?.toUpperCase() ?? 'TBA',
    day: parts.find((part) => part.type === 'day')?.value ?? '—',
  };
}

export function formatCountdown(totalSeconds) {
  const safe = Math.max(0, totalSeconds);
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

export function artworkFor(category = '') {
  const value = String(category).toLowerCase();
  if (value.includes('music') || value.includes('concert') || value.includes('nightlife')) return '/images/event-music.svg';
  if (value.includes('tech') || value.includes('science') || value.includes('education')) return '/images/event-tech.svg';
  if (value.includes('art') || value.includes('culture') || value.includes('film')) return '/images/event-culture.svg';
  if (value.includes('business') || value.includes('network')) return '/images/event-business.svg';
  if (value.includes('food') || value.includes('drink')) return '/images/event-food.svg';
  if (value.includes('sport') || value.includes('fitness')) return '/images/event-sport.svg';
  return '/images/event-community.svg';
}

export function eventCard(event, { featured = false } = {}) {
  const href = `/event.html?id=${encodeURIComponent(event.id)}`;
  const image = el('img', {
    src: event.bannerUrl || artworkFor(event.category),
    alt: `${event.category || 'Community'} event artwork`,
    loading: 'lazy',
    width: 720,
    height: 440,
  });
  const media = el('a', { class: 'event-card__media', href, 'aria-label': `View ${event.title}` }, [
    image,
    el('span', { class: 'event-card__category', text: event.category || 'Community' }),
    featured ? el('span', { class: 'event-card__featured', text: 'Featured' }) : null,
  ]);
  const date = dateParts(event.startsAt);
  const dateBadge = el('div', { class: 'event-card__date', 'aria-label': formatDate(event.startsAt) }, [
    el('span', { text: date.month }),
    el('strong', { text: date.day }),
  ]);
  const eventDate = el('div', { class: 'event-card__date-row' }, [
    dateBadge,
    el('div', {}, [
      el('h3', {}, [el('a', { href, text: event.title })]),
      el('p', { class: 'event-card__place', text: `${event.venue || event.city} · ${event.city}` }),
    ]),
  ]);
  const footer = el('div', { class: 'event-card__footer' }, [
    el('div', {}, [
      el('span', { class: 'eyebrow', text: 'Tickets from' }),
      el('strong', { class: 'event-card__price', text: formatMoney(event.minPriceCents) }),
    ]),
    el('span', {
      class: event.seatsLeft > 0 ? 'seat-note' : 'seat-note seat-note--sold',
      text: event.seatsLeft > 0 ? `${event.seatsLeft.toLocaleString()} available` : 'Sold out',
    }),
  ]);
  return el('li', { class: 'event-card' }, [
    media,
    el('div', { class: 'event-card__content' }, [eventDate, footer]),
    el('a', { href, class: 'event-card__book', text: 'Book now', 'aria-label': `Book tickets for ${event.title}` }),
  ]);
}

export function emptyState({ title, message, href = '/events.html', action = 'Browse events' }) {
  return el('section', { class: 'empty-state' }, [
    el('span', { class: 'empty-state__icon', text: '✦', 'aria-hidden': 'true' }),
    el('h2', { text: title }),
    el('p', { text: message }),
    el('a', { class: 'button button--primary', href, text: action }),
  ]);
}
