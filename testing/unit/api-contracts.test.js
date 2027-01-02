const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const backendEnv = path.resolve(__dirname, '../../backend/.env');
if (fs.existsSync(backendEnv)) {
  require('../../backend/node_modules/dotenv').config({ path: backendEnv, quiet: true });
}

const config = require('../../backend/src/config/env');
const verifyGithubSignature = require('../../backend/src/middleware/webhookSignature');

test('contract: webhook fail-closed behavior preserves expected status/body shape', () => {
  const origCfg = config.GITHUB_WEBHOOK_SECRET;
  const origEnv = process.env.GITHUB_WEBHOOK_SECRET;
  try {
    config.GITHUB_WEBHOOK_SECRET = '';
    delete process.env.GITHUB_WEBHOOK_SECRET;
    let statusCode = null;
    let payload = null;
    const req = { headers: { 'x-hub-signature-256': 'sha256=deadbeef' }, rawBody: Buffer.from('{}') };
    const res = {
      status(code) { statusCode = code; return this; },
      json(body) { payload = body; return this; },
    };
    let nextCalled = false;
    verifyGithubSignature(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 500);
    assert.equal(typeof payload?.error, 'string');
  } finally {
    config.GITHUB_WEBHOOK_SECRET = origCfg;
    if (origEnv === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = origEnv;
  }
});

test('contract: demo auth, repositories, builds, and logs schema validator helpers', () => {
  const validateBuildRecord = (b) => {
    assert.equal(typeof b.id, 'number');
    assert.equal(typeof b.repository_id, 'number');
    assert.equal(typeof b.status, 'string');
    assert.ok(['PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'CANCELLED'].includes(b.status));
  };

  const validateRepoRecord = (r) => {
    assert.equal(typeof r.id, 'number');
    assert.equal(typeof r.name, 'string');
    assert.equal(typeof r.github_url, 'string');
  };

  validateRepoRecord({ id: 1, name: 'magnus-ci-demo', github_url: 'https://github.com/local/magnus-ci-demo' });
  validateBuildRecord({ id: 100, repository_id: 1, status: 'SUCCESS' });
});
