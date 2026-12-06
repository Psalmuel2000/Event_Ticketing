import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainError } from '../domain/errors.js';
import { verifyToken } from '../lib/token.js';
import { sessionTokenFromRequest } from './sessionCookie.js';
import { Router } from './router.js';
import { applySecurityHeaders } from './securityHeaders.js';

const DEFAULT_PUBLIC_DIRECTORY = fileURLToPath(new URL('../../public/', import.meta.url));
const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
};

// The one place where an error code becomes an HTTP status.
// Any DomainError code not listed here is a 400.
const STATUS_BY_CODE = {
  VALIDATION: 400,
  INVALID_JSON: 400,
  INVALID_PATH: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  PAYMENT_DECLINED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  SOLD_OUT: 409,
  INVALID_STATE: 409,
  INVALID_TRANSITION: 409,
  EMAIL_TAKEN: 409,
  EVENT_STARTED: 409,
  BOOKING_EXPIRED: 409,
  EVENT_HAS_ACTIVE_BOOKINGS: 409,
  REFUND_FAILED: 502,
  NOT_SOLD_OUT: 409,
  ALREADY_ON_WAITLIST: 409,
  OFFER_EXPIRED: 409,
  INVALID: 400,
  DUPLICATE: 409,
  EVENT_MISMATCH: 409,
  ADMISSION_REJECTED: 409,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
};

const PROTECTED_PAGES = new Map([
  ['/organizer.html', ['organizer']],
  ['/organizer', ['organizer']],
  ['/checkin.html', ['staff', 'organizer']],
  ['/checkin', ['staff', 'organizer']],
]);

function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(body));
}

function sendPageAccessError(response, status, title, message) {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} | Group 47</title><link rel="stylesheet" href="/css/styles.css"></head><body><main class="page-shell"><section class="panel" style="margin:12vh auto;max-width:620px;padding:32px"><p class="eyebrow">Group 47 protected workspace</p><h1>${title}</h1><p>${message}</p><a class="button button--primary" href="/login.html">Log in</a><a class="button button--text" href="/">Return home</a></section></main></body></html>`);
}

async function protectedPageFailure(request, pathname, authService) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname).toLowerCase();
  } catch {
    return null;
  }
  const allowedRoles = PROTECTED_PAGES.get(decodedPath);
  if (!allowedRoles) return null;
  const token = sessionTokenFromRequest(request);
  if (!token) return { status: 401, title: 'Sign in required', message: 'Sign in with an account that has access to this workspace.' };
  let claims;
  try {
    claims = verifyToken(token);
  } catch {
    return { status: 401, title: 'Sign in required', message: 'Your session is invalid or has expired. Sign in again to continue.' };
  }
  let user;
  try {
    user = await authService?.getMe(claims.sub);
  } catch {
    return { status: 401, title: 'Sign in required', message: 'Your account is no longer available. Sign in again to continue.' };
  }
  if (!user || user.role !== claims.role) {
    return { status: 401, title: 'Sign in required', message: 'Your session is no longer valid. Sign in again to continue.' };
  }
  if (!allowedRoles.includes(user.role)) {
    return { status: 403, title: 'Access denied', message: 'Your account role does not have access to this workspace.' };
  }
  return null;
}

function sendError(response, status, code, message, details = {}) {
  const error = { code, message };
  if (code === 'DUPLICATE' && details.firstUsedAt) error.firstUsedAt = details.firstUsedAt;
  sendJson(response, status, { error });
}

async function readJsonBody(request) {
  const contentType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') return undefined;

  let text = '';
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 3 * 1024 * 1024) throw new DomainError('PAYLOAD_TOO_LARGE', 'Request body must be 3 MB or smaller');
    text += chunk;
  }
  if (!text) return undefined;

  try {
    return JSON.parse(text);
  } catch {
    throw new DomainError('INVALID_JSON', 'Request body must contain valid JSON');
  }
}

async function servePublicFile(response, pathname, publicDirectory, method, { noStore = false } = {}) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendError(response, 400, 'INVALID_PATH', 'The request path is invalid');
    return;
  }

  const root = resolve(publicDirectory);
  // "/" is index.html, and a path with no extension is an .html page: /docs -> docs.html.
  const filePath = decodedPath === '/' ? '/index.html' : extname(decodedPath) ? decodedPath : `${decodedPath}.html`;
  const requestedPath = resolve(root, `.${filePath}`);
  const relativePath = relative(root, requestedPath);
  if (isAbsolute(relativePath) || relativePath === '..' || relativePath.startsWith(`..${sep}`)) {
    sendError(response, 404, 'NOT_FOUND', 'File not found');
    return;
  }

  try {
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(requestedPath)]);
    const actualRelativePath = relative(realRoot, realFile);
    if (
      isAbsolute(actualRelativePath) ||
      actualRelativePath === '..' ||
      actualRelativePath.startsWith(`..${sep}`)
    ) {
      sendError(response, 404, 'NOT_FOUND', 'File not found');
      return;
    }

    const fileStats = await stat(realFile);
    if (!fileStats.isFile()) {
      sendError(response, 404, 'NOT_FOUND', 'File not found');
      return;
    }
    response.writeHead(200, {
      'content-length': fileStats.size,
      'content-type': CONTENT_TYPES[extname(realFile).toLowerCase()] ?? 'application/octet-stream',
      ...(noStore ? { 'cache-control': 'no-store' } : {}),
    });
    if (method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(realFile);
    stream.on('error', () => {
      if (response.headersSent) response.destroy();
      else sendError(response, 500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    });
    stream.pipe(response);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      sendError(response, 404, 'NOT_FOUND', 'File not found');
      return;
    }
    throw error;
  }
}

export function createAppServer({ router = new Router(), publicDirectory = DEFAULT_PUBLIC_DIRECTORY, authService } = {}) {
  if (!router.match('GET', '/health')) {
    router.get('/health', () => ({ status: 200, body: { status: 'ok' } }));
  }

  return createServer(async (request, response) => {
    applySecurityHeaders(response);
    try {
      const url = new URL(request.url, 'http://localhost');
      const route = router.match(request.method ?? 'GET', url.pathname);
      const body = await readJsonBody(request);

      if (route) {
        const query = Object.fromEntries(url.searchParams);
        const result = await route.handler({ request, params: route.params, query, body });
        sendJson(response, result?.status ?? 200, result?.body ?? result ?? null, result?.headers);
      } else if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        sendError(response, 404, 'NOT_FOUND', 'API route not found');
      } else if (request.method === 'GET' || request.method === 'HEAD') {
        const failure = await protectedPageFailure(request, url.pathname, authService);
        if (failure) {
          sendPageAccessError(response, failure.status, failure.title, failure.message);
          return;
        }
        let noStore = false;
        try { noStore = PROTECTED_PAGES.has(decodeURIComponent(url.pathname).toLowerCase()); } catch {}
        await servePublicFile(response, url.pathname, publicDirectory, request.method, { noStore });
      } else {
        sendError(response, 404, 'NOT_FOUND', 'Route not found');
      }
    } catch (error) {
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      if (error instanceof DomainError) {
        if (error.code === 'RATE_LIMITED' && Number.isInteger(error.details.retryAfterSeconds)) {
          response.setHeader('retry-after', String(error.details.retryAfterSeconds));
        }
        sendError(response, STATUS_BY_CODE[error.code] ?? 400, error.code, error.message, error.details);
        return;
      }
      sendError(response, 500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    }
  });
}
