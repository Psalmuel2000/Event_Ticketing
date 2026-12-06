import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { signTicketToken } from '../src/lib/ticketToken.js';

process.env.AUTH_TOKEN_SECRET = 'login-secret-for-vendored-qr-test-only';
process.env.TICKET_TOKEN_SECRET = 'different-ticket-secret-for-vendored-qr-test';

describe('vendored QR encoder', () => {
  it('encodes a signed ticket token as an image data URL', () => {
    const scope = {};
    const encoderSource = readFileSync(new URL('../public/js/qr.js', import.meta.url), 'utf8');
    runInNewContext(encoderSource, scope);

    const qr = scope.qrcode(0, 'M');
    qr.addData(signTicketToken({
      ticketId: '99f0f7af-98c9-4a13-a492-6c24b2c62664',
      reference: 'A4WMMBBT',
      eventId: 'event-1',
    }));
    qr.make();
    const dataUrl = qr.createDataURL(5, 4);

    assert.match(dataUrl, /^data:image\/gif;base64,/);
    assert.ok(qr.getModuleCount() >= 21);
  });
});
