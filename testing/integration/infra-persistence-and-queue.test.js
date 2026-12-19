const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const backendEnv = path.resolve(__dirname, '../../backend/.env');
if (fs.existsSync(backendEnv)) {
  require('../../backend/node_modules/dotenv').config({ path: backendEnv, quiet: true });
}

const config = require('../../backend/src/config/env');
const pool = require('../../backend/src/db');
const initDB = require('../../backend/src/dbInit');
const { Queue } = require('../../backend/node_modules/bullmq');
const Redis = require('../../backend/node_modules/ioredis');

const REQUIRE_INFRA = process.env.REQUIRE_INFRA === 'true';

async function checkInfraOrFail() {
  try {
    await initDB();
    const redis = new Redis({ host: config.REDIS_HOST, port: config.REDIS_PORT, lazyConnect: true, connectTimeout: 2000 });
    await redis.connect();
    const pong = await redis.ping();
    await redis.quit();
    assert.equal(pong, 'PONG');
    return true;
  } catch (err) {
    if (REQUIRE_INFRA) {
      throw new Error(`REQUIRE_INFRA=true but backing infra is unavailable: ${err.message}`);
    }
    return false;
  }
}

test('live PostgreSQL persistence, Redis Pub/Sub, and BullMQ queue round-trip', async (t) => {
  const ready = await checkInfraOrFail();
  if (!ready) {
    t.skip('PostgreSQL/Redis unavailable and REQUIRE_INFRA!=true');
    return;
  }

  const uniqueUrl = `https://github.com/integration-test/repo-${Date.now()}`;
  const queueName = `integration-test-queue-${Date.now()}`;
  const queue = new Queue(queueName, { connection: { host: config.REDIS_HOST, port: config.REDIS_PORT } });
  const sub = new Redis({ host: config.REDIS_HOST, port: config.REDIS_PORT });
  const pub = new Redis({ host: config.REDIS_HOST, port: config.REDIS_PORT });
  let repoId = null;

  try {
    // 1. PostgreSQL CRUD
    const repoRes = await pool.query(
      'INSERT INTO repositories (name, github_url) VALUES ($1, $2) RETURNING id',
      ['integration-repo', uniqueUrl]
    );
    repoId = repoRes.rows[0].id;
    const buildRes = await pool.query(
      "INSERT INTO builds (repository_id, commit_hash, status) VALUES ($1, $2, 'PENDING') RETURNING id",
      [repoId, 'integ-sha-001']
    );
    const buildId = buildRes.rows[0].id;
    await pool.query('INSERT INTO build_logs (build_id, log_message) VALUES ($1, $2)', [buildId, 'hello integration']);

    const check = await pool.query(
      'SELECT b.status, l.log_message FROM builds b JOIN build_logs l ON l.build_id = b.id WHERE b.id = $1',
      [buildId]
    );
    assert.equal(check.rows[0].status, 'PENDING');
    assert.equal(check.rows[0].log_message, 'hello integration');

    // 2. Redis Pub/Sub round-trip
    const channel = `magnus:test-${Date.now()}`;
    const received = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Redis Pub/Sub timeout')), 3000);
      sub.on('message', (ch, msg) => {
        if (ch === channel) {
          clearTimeout(timer);
          resolve(JSON.parse(msg));
        }
      });
    });
    await sub.subscribe(channel);
    await pub.publish(channel, JSON.stringify({ buildId, ok: true }));
    const payload = await received;
    assert.equal(payload.buildId, buildId);
    assert.equal(payload.ok, true);

    // 3. BullMQ enqueue & obliterate cleanup
    const job = await queue.add('test-job', { buildId });
    assert.ok(job.id);
    await queue.obliterate({ force: true });
  } finally {
    if (repoId) await pool.query('DELETE FROM repositories WHERE id = $1', [repoId]);
    await sub.quit();
    await pub.quit();
    await queue.close();
  }
});

test('live Express gateway HTTP endpoints (health, demo auth, signed webhook, cleanup)', async (t) => {
  const ready = await checkInfraOrFail();
  if (!ready) {
    t.skip('PostgreSQL/Redis unavailable and REQUIRE_INFRA!=true');
    return;
  }

  const express = require('../../backend/node_modules/express');
  const healthRoutes = require('../../backend/src/routes/health');
  const authRoutes = require('../../backend/src/routes/auth');
  const repoRoutes = require('../../backend/src/routes/repositories');
  const buildRoutes = require('../../backend/src/routes/builds');
  const webhookRoutes = require('../../backend/src/routes/webhooks');

  const origSecret = config.GITHUB_WEBHOOK_SECRET;
  config.GITHUB_WEBHOOK_SECRET = 'integration-webhook-secret';

  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/repositories', repoRoutes);
  app.use('/api/builds', buildRoutes);
  app.use('/api/webhooks', webhookRoutes);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let createdRepoId = null;

  try {
    // Health
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'healthy');
    assert.equal(typeof health.demoLight, 'boolean');

    // Demo login
    const authRes = await fetch(`${baseUrl}/api/auth/demo`, { headers: { Accept: 'application/json' } });
    assert.equal(authRes.status, 200);
    const { token } = await authRes.json();
    assert.ok(token);

    // Create & delete repo
    const repoUrl = `https://github.com/integration-http/repo-${Date.now()}`;
    const createRes = await fetch(`${baseUrl}/api/repositories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'integ-http-repo', github_url: repoUrl }),
    });
    assert.equal(createRes.status, 201);
    const createdRepo = await createRes.json();
    createdRepoId = createdRepo.id;

    // Unsigned webhook rejected (401)
    const badHook = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'push' },
      body: JSON.stringify({ ref: 'refs/heads/main', after: 'abc', repository: { name: 'x', clone_url: repoUrl } }),
    });
    assert.equal(badHook.status, 401);

    // Signed webhook accepted (202)
    const hookBody = JSON.stringify({
      ref: 'refs/heads/main',
      after: 'integ-sha-202',
      repository: { name: 'integ-http-repo', clone_url: repoUrl },
    });
    const sig = 'sha256=' + crypto.createHmac('sha256', config.GITHUB_WEBHOOK_SECRET).update(hookBody).digest('hex');
    const okHook = await fetch(`${baseUrl}/api/webhooks/github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'push', 'X-Hub-Signature-256': sig },
      body: hookBody,
    });
    assert.equal(okHook.status, 202);
    const hookData = await okHook.json();
    assert.equal(hookData.status, 'PENDING');

    // Delete repo (cascades builds & cleans up)
    const delRes = await fetch(`${baseUrl}/api/repositories/${createdRepoId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 200);
    createdRepoId = null;
  } finally {
    config.GITHUB_WEBHOOK_SECRET = origSecret;
    if (createdRepoId) await pool.query('DELETE FROM repositories WHERE id = $1', [createdRepoId]);
    await new Promise((resolve) => server.close(resolve));
  }
});

test.after(async () => {
  await pool.end();
  const buildQueue = require('../../backend/src/queue');
  await buildQueue.close();
});
