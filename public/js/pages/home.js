import * as api from '../api.js';
import { artworkFor, el, emptyState, eventCard } from '../ui.js';

const featuredList = document.querySelector('#featured-events');
const featuredStatus = document.querySelector('#featured-status');
const upcomingList = document.querySelector('#upcoming-events');
const upcomingStatus = document.querySelector('#upcoming-status');
const categories = document.querySelector('#categories');
const categoryStatus = document.querySelector('#category-status');

function categoryLink(category, count) {
  const query = new URLSearchParams({ category });
  return el('a', { class: 'category-tile', href: `/events.html?${query}` }, [
    el('span', { class: 'category-tile__image' }, [el('img', { src: artworkFor(category), alt: '', loading: 'lazy', width: 240, height: 180 })]),
    el('span', { class: 'category-tile__label' }, [
      el('strong', { text: category }),
      el('small', { text: `${count} ${count === 1 ? 'event' : 'events'}` }),
    ]),
    el('span', { class: 'category-tile__arrow', text: '↗', 'aria-hidden': 'true' }),
  ]);
}

function renderEmpty(list, message, actionHref = '/organizer.html', actionText = 'Create an event') {
  list.replaceChildren(el('li', { class: 'event-grid__empty' }, [
    emptyState({ title: 'The calendar is warming up', message, href: actionHref, action: actionText }),
  ]));
}

async function loadHome() {
  featuredStatus.textContent = 'Loading the latest events…';
  upcomingStatus.textContent = 'Loading upcoming events…';
  try {
    const [newestResult, soonestResult] = await Promise.all([
      api.listEvents({ sort: 'newest' }),
      api.listEvents({ sort: 'date' }),
    ]);
    const newest = newestResult.events;
    const soonest = soonestResult.events;
    featuredList.replaceChildren();
    upcomingList.replaceChildren();
    categories.replaceChildren();

    if (newest.length) {
      const featured = newest.slice(0, 3);
      featuredStatus.textContent = `${newest.length} published ${newest.length === 1 ? 'event' : 'events'} to explore`;
      featuredList.append(...featured.map((event) => eventCard(event, { featured: true })));
    } else {
      featuredStatus.textContent = '';
      renderEmpty(featuredList, 'There are no published events yet. Check back soon, or create the first event.', '/organizer.html', 'Organizer workspace');
    }

    if (soonest.length) {
      const upcoming = soonest.slice(0, 3);
      upcomingStatus.textContent = `Showing ${upcoming.length} upcoming ${upcoming.length === 1 ? 'event' : 'events'}`;
      upcomingList.append(...upcoming.map((event) => eventCard(event)));
    } else {
      upcomingStatus.textContent = '';
      renderEmpty(upcomingList, 'New events will appear here when organizers publish them.', '/events.html', 'Explore events');
    }

    const categoryCounts = new Map();
    for (const event of newest) {
      const name = event.category || 'Community';
      categoryCounts.set(name, (categoryCounts.get(name) ?? 0) + 1);
    }
    const entries = [...categoryCounts].sort(([a], [b]) => a.localeCompare(b));
    categoryStatus.textContent = entries.length ? '' : 'Categories will appear here as events are published.';
    categories.append(...entries.slice(0, 6).map(([category, count]) => categoryLink(category, count)));
  } catch (error) {
    featuredStatus.className = 'status status--error';
    featuredStatus.textContent = `We could not load events: ${error.message}`;
    upcomingStatus.textContent = '';
    categoryStatus.textContent = '';
  }
}

loadHome();
