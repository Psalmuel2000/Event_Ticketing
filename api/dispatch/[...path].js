import { createTicketingServer } from '../../src/server.js';

const DISPATCH_PREFIX = '/api/dispatch';
const app = createTicketingServer();

export default function handler(request, response) {
  const url = new URL(request.url, 'http://localhost');

  if (url.pathname === `${DISPATCH_PREFIX}/__vercel_root`) {
    url.pathname = '/';
  } else if (url.pathname.startsWith(`${DISPATCH_PREFIX}/`)) {
    url.pathname = url.pathname.slice(DISPATCH_PREFIX.length);
  }

  request.url = `${url.pathname}${url.search}`;
  app.emit('request', request, response);
}
