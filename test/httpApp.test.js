import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/http/app.js';
import { createTicketingServer } from '../src/server.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { signToken } from '../src/lib/token.js';

process.env.AUTH_TOKEN_SECRET = 'test-secret-for-protected-page-checks';

describe('HTTP app', () => {
  const repository = createMemoryRepository();
  const server = createTicketingServer({ repository });
  let baseUrl;

  before(async () => {
    await repository.insertUser({ id: 'http-staff', email: 'http-staff@example.test', role: 'staff', passwordHash: 'test-only-password-hash' });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('answers a real GET /health request with JSON', async () => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
    assert.doesNotMatch(response.headers.get('content-security-policy'), /script-src[^;]*unsafe-inline/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  });

  it('uses the shared JSON error shape for an unknown API route', async () => {
    const response = await fetch(`${baseUrl}/api/missing`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      error: { code: 'NOT_FOUND', message: 'API route not found' },
    });
  });

  it('rejects malformed JSON without exposing a stack trace', async () => {
    const response = await fetch(`${baseUrl}/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    const payload = await response.json();
    assert.equal(response.status, 400);
    assert.deepEqual(Object.keys(payload), ['error']);
    assert.deepEqual(Object.keys(payload.error), ['code', 'message']);
    assert.equal(payload.error.code, 'INVALID_JSON');
    assert.equal('stack' in payload, false);
  });

  it('serves the public index', async () => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.match(await response.text(), /Event Ticketing/);
  });

  it('serves the staff check-in page and external module', async () => {
    const staffToken = signToken({ sub: 'http-staff', role: 'staff' });
    const response = await fetch(`${baseUrl}/checkin`, { headers: { cookie: `group47_session=${staffToken}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const html = await response.text();
    assert.match(html, /Ticket check-in/);
    assert.match(html, /\/js\/pages\/checkin.js/);
    assert.doesNotMatch(html, /<script\s*>/i);
  });

  it('serves the vendored QR encoder to My Tickets from the same origin', async () => {
    const [pageResponse, encoderResponse] = await Promise.all([
      fetch(`${baseUrl}/tickets`),
      fetch(`${baseUrl}/js/qr.js`),
    ]);
    assert.equal(pageResponse.status, 200);
    assert.match(await pageResponse.text(), /src="\/js\/qr\.js"/);
    assert.equal(encoderResponse.status, 200);
    assert.match(encoderResponse.headers.get('content-type'), /^text\/javascript/);
    assert.match(await encoderResponse.text(), /QR Code Generator for JavaScript/);
  });

  it('serves an extensionless path as its .html page', async () => {
    const response = await fetch(`${baseUrl}/docs`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /\/js\/pages\/docs.js/);
    assert.doesNotMatch(html, /<script\s*>/i);
  });

  it('does not serve files outside public', async () => {
    const response = await fetch(`${baseUrl}/%2e%2e%2fREADME.md`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      error: { code: 'NOT_FOUND', message: 'File not found' },
    });
  });
});
