const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const verifyGithubSignature = require('../../backend/src/middleware/webhookSignature');
const config = require('../../backend/src/config/env');

function runMiddleware(req) {
  let statusCode = 200;
  let body = null;
  let nextCalled = false;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };
  verifyGithubSignature(req, res, () => {
    nextCalled = true;
  });
  return { statusCode, body, nextCalled };
}

test('verifyGithubSignature accepts valid HMAC-SHA256 and rejects tampered/missing inputs', () => {
  const originalSecret = config.GITHUB_WEBHOOK_SECRET;
  const originalEnv = process.env.GITHUB_WEBHOOK_SECRET;
  try {
    config.GITHUB_WEBHOOK_SECRET = 'unit-test-secret';
    const rawBody = Buffer.from(JSON.stringify({ ref: 'refs/heads/main' }));
    const validSig = 'sha256=' + crypto.createHmac('sha256', 'unit-test-secret').update(rawBody).digest('hex');

    const ok = runMiddleware({ rawBody, headers: { 'x-hub-signature-256': validSig } });
    assert.equal(ok.nextCalled, true);
    assert.equal(ok.statusCode, 200);

    const tampered = runMiddleware({
      rawBody: Buffer.from('{"ref":"refs/heads/evil"}'),
      headers: { 'x-hub-signature-256': validSig },
    });
    assert.equal(tampered.nextCalled, false);
    assert.equal(tampered.statusCode, 401);

    const missingHeader = runMiddleware({ rawBody, headers: {} });
    assert.equal(missingHeader.nextCalled, false);
    assert.equal(missingHeader.statusCode, 401);

    const missingRawBody = runMiddleware({ headers: { 'x-hub-signature-256': validSig } });
    assert.equal(missingRawBody.nextCalled, false);
    assert.equal(missingRawBody.statusCode, 400);

    config.GITHUB_WEBHOOK_SECRET = '';
    delete process.env.GITHUB_WEBHOOK_SECRET;
    const failClosed = runMiddleware({ rawBody, headers: { 'x-hub-signature-256': validSig } });
    assert.equal(failClosed.nextCalled, false);
    assert.equal(failClosed.statusCode, 500);
  } finally {
    config.GITHUB_WEBHOOK_SECRET = originalSecret;
    if (originalEnv !== undefined) process.env.GITHUB_WEBHOOK_SECRET = originalEnv;
  }
});
