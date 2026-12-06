import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import handler from '../api/dispatch/[...path].js';

describe('Vercel function adapter', () => {
  const server = createServer(handler);
  let baseUrl;

  before(async () => {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('serves API routes through the rewritten function path', async () => {
    const response = await fetch(`${baseUrl}/api/dispatch/health?source=vercel`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });

  it('serves public files through the root rewrite', async () => {
    const response = await fetch(`${baseUrl}/api/dispatch/__vercel_root`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Event Ticketing/);
  });

  it('serves static assets through the rewritten function path', async () => {
    const response = await fetch(`${baseUrl}/api/dispatch/css/styles.css?v=1`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/css/);
    assert.match(await response.text(), /--ink:/);
  });

  it('keeps protected pages behind the existing role check', async () => {
    const response = await fetch(`${baseUrl}/api/dispatch/organizer`);
    assert.equal(response.status, 401);
    assert.match(await response.text(), /Sign in required/);
  });
});
