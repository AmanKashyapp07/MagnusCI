const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { createDemoWorkspace } = require('../src/services/demoWorkspace');
const { hasCycle, executeDAG } = require('../src/utils/dag');
const { spawn } = require('node:child_process');

function load(relativePath, stubs = {}, extras = {}) {
  const filename = path.resolve(__dirname, '../src', relativePath);
  const nativeRequire = createRequire(filename);
  const sandbox = {
    module: { exports: {} }, Buffer, URL, console, setTimeout, clearTimeout,
    setInterval, clearInterval, __dirname: path.dirname(filename), process,
    require: name => Object.hasOwn(stubs, name) ? stubs[name] : nativeRequire(name),
    ...extras,
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
  return sandbox.module.exports;
}

test('legacy remote environment cannot redirect demo infrastructure', () => {
  const config = load('config/env.js', { dotenv: { config() {} } }, {
    process: { env: {
      HOST: '0.0.0.0', FRONTEND_URL: 'https://remote.invalid', PUBLIC_URL: 'https://remote.invalid',
      REDIS_HOST: 'remote.invalid', POSTGRES_HOST: 'remote.invalid', NODE_ENV: 'production',
    } },
  });
  assert.equal(config.HOST, '127.0.0.1');
  assert.equal(config.REDIS_HOST, '127.0.0.1');
  assert.equal(config.POSTGRES_HOST, '127.0.0.1');
  assert.equal(config.FRONTEND_URL, 'http://localhost:5001/ci');
  assert.equal(config.NODE_ENV, 'development');
  assert.equal(config.GITHUB_TOKEN, undefined);
});

test('gateway binds loopback and rejects remote browser origins without a cluster adapter', async () => {
  let listener, corsOptions, socketOptions;
  const routes = new Map();
  const app = {
    use() {}, set() {},
    get(route, handler) { routes.set(String(route), handler); },
    listen(port, host) { listener = { port, host }; return {}; },
  };
  const express = Object.assign(() => app, { json: () => () => {}, static: () => () => {} });
  class Server {
    constructor(_server, options) { socketOptions = options; }
    on() {}
  }
  const client = { on() {}, connect: async () => {}, subscribe() {} };
  const stubs = {
    express, cors: options => { corsOptions = options; return () => {}; },
    './config/env': { HOST: '127.0.0.1', PORT: 5001, REDIS_HOST: '127.0.0.1', REDIS_PORT: 6379 },
    './db': {}, './dbInit': async () => {},
    './utils/logger': { info() {}, error() {}, warn() {} },
    'socket.io': { Server }, redis: { createClient: () => client },
  };
  for (const name of ['health', 'repositories', 'builds', 'webhooks', 'auth', 'previews']) {
    stubs[`./routes/${name}`] = {};
  }
  load('index.js', stubs, { process: { on() {}, env: {} } });
  assert.deepEqual(listener, { port: 5001, host: '127.0.0.1' });
  for (const origin of ['http://localhost:5001', 'http://127.0.0.1:5173', 'http://[::1]:5001']) {
    corsOptions.origin(origin, (error, allowed) => { assert.equal(error, null); assert.equal(allowed, true); });
  }
  for (const origin of ['https://remote.invalid', 'http://localhost.attacker.invalid', 'null']) {
    socketOptions.cors.origin(origin, error => assert.ok(error));
  }
  assert.ok(routes.has('/ci/sw.js,/sw.js'));
  await Promise.resolve();
});

test('repository registration and deletion change only local records', async () => {
  const calls = [];
  const service = load('services/repoService.js', {
    '../repositories/repositoryRepository': {
      create: async (...args) => { calls.push(['create', ...args]); return { id: 7 }; },
      findByIdAndUserId: async () => ({ id: 7 }),
      deleteByIdAndUserId: async (...args) => { calls.push(['delete', ...args]); return { id: 7 }; },
    },
  }, { fetch() { throw new Error('Local bookkeeping must not call GitHub'); } });
  assert.equal((await service.registerRepository('repo', ' https://github.com/Owner/Repo.git ', 2)).id, 7);
  assert.equal((await service.deleteRepository(7, 2)).id, 7);
  assert.deepEqual(calls, [['create', 'repo', 'https://github.com/owner/repo', 2], ['delete', 7, 2]]);
  assert.equal(service.registerGitHubWebhook, undefined);
});

test('local demo workspaces are independent and failure mode is explicit', async () => {
  const normal = await createDemoWorkspace();
  const failed = await createDemoWorkspace({ fail: true });
  try {
    assert.notEqual(normal, failed);
    const config = JSON.parse(await fsp.readFile(path.join(normal, 'magnus-ci.json'), 'utf8'));
    const failConfig = JSON.parse(await fsp.readFile(path.join(failed, 'magnus-ci.json'), 'utf8'));
    assert.equal(hasCycle(config.stages), false);
    assert.ok(failConfig.stages.test.run.includes('exit 1'));
    assert.ok(!config.stages.test.run.includes('exit 1'));
  } finally {
    await fsp.rm(normal, { recursive: true, force: true });
    await fsp.rm(failed, { recursive: true, force: true });
  }
});

test('demo fixture commands generate a real static preview and archive locally', async () => {
  const workspace = await createDemoWorkspace();
  try {
    const pipeline = JSON.parse(await fsp.readFile(path.join(workspace, 'magnus-ci.json'), 'utf8'));
    const states = await executeDAG(pipeline.stages, (_name, config) => new Promise((resolve, reject) => {
      const child = spawn('/bin/sh', ['-c', config.run], {
        cwd: workspace, env: { PATH: process.env.PATH }, stdio: 'ignore',
      });
      child.on('error', reject);
      child.on('close', code => resolve(code === 0));
    }));
    assert.ok(Object.values(states).every(state => state === 'SUCCESS'));
    assert.match(await fsp.readFile(path.join(workspace, 'dist/index.html'), 'utf8'), /local demo passed/);
    assert.ok((await fsp.stat(path.join(workspace, 'demo-output.tar.gz'))).size > 0);
  } finally {
    await fsp.rm(workspace, { recursive: true, force: true });
  }
});

test('signed local push stages demo files instead of cloning placeholder URL', async () => {
  let submitted;
  const controller = load('controllers/webhooksController.js', {
    '../queue': { add: async (name, data) => { submitted = { name, data }; } },
    '../services/repoService': { normalizeUrl: url => url.replace(/\.git$/, '') },
    '../repositories/webhookRepository': {
      findRepositoryIdByGithubUrl: async () => 7,
      createWebhookEvent: async () => {},
      createPendingBuild: async () => ({ id: 8 }),
    },
  });
  let status;
  try {
    await controller.handleGithubWebhook({
      headers: { 'x-github-event': 'push' },
      body: { ref: 'refs/heads/main', after: 'demo', repository: {
        name: 'magnus-ci-demo', clone_url: 'https://github.com/local/magnus-ci-demo.git',
      } },
    }, { status(code) { status = code; return this; }, json() {} }, error => { throw error; });
    assert.equal(status, 202);
    assert.equal(submitted.name, 'run-build');
    assert.ok(fs.existsSync(path.join(submitted.data.overrideWorkspacePath, 'magnus-ci.json')));
  } finally {
    if (submitted) await fsp.rm(submitted.data.overrideWorkspacePath, { recursive: true, force: true });
  }
});

test('signature middleware still rejects altered bytes and missing secrets', () => {
  const rawBody = Buffer.from('{ "demo": true }');
  const secret = 'test-only';
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  for (const [configured, body, expected] of [[secret, rawBody, 200], [secret, Buffer.from('{}'), 401], ['', rawBody, 500]]) {
    const verify = load('middleware/webhookSignature.js', {
      '../config/env': { GITHUB_WEBHOOK_SECRET: configured },
      '../utils/logger': { error() {}, warn() {} },
    }, { process: { env: {} } });
    let status;
    verify({ rawBody: body, headers: { 'x-hub-signature-256': signature } },
      { status(code) { status = code; return this; }, json() {} }, () => { status = 200; });
    assert.equal(status, expected);
  }
});

test('readiness frontier continues an independent branch after failure', async () => {
  const states = await executeDAG({ a: {}, b: { needs: 'a' }, c: {}, d: { needs: 'c' } }, async name => name !== 'a');
  assert.deepEqual(states, { a: 'FAILED', b: 'PENDING', c: 'SUCCESS', d: 'SUCCESS' });
});

for (const fails of [false, true]) {
  test(`local worker ${fails ? 'failure' : 'success'} finalizes without remote GitHub writes`, async () => {
    const workspace = await createDemoWorkspace({ fail: fails });
    const queries = [], containers = [];
    let processor, previewCalled = false;
    class Worker {
      constructor(_name, callback) { processor = callback; }
      on() {}
    }
    class Redis {
      on() {}
      publish() { return Promise.resolve(1); }
    }
    class Docker {
      ping() { return Promise.resolve(); }
      getImage() { return { inspect: async () => ({}) }; }
      async createContainer(options) {
        containers.push(options);
        return {
          start: async () => {}, logs: async () => ({ on() {} }), remove: async () => {},
          wait: async () => ({ StatusCode: options.Cmd[2].includes('exit 1') ? 1 : 0 }),
        };
      }
    }
    const helpers = {
      styles: {}, logWorker() {}, logEngine: s => s, logSuccess() {}, logError() {},
      saveLogs: async () => {}, detectProjectContext: async () => ({ language: 'custom', imageName: 'alpine:latest', runCommand: '' }),
      harvestArtifacts: async () => [],
    };
    load('worker.js', {
      bullmq: { Worker }, ioredis: Redis, dockerode: Docker,
      'simple-git': () => { throw new Error('Demo must not clone'); },
      './config/env': { REDIS_HOST: '127.0.0.1', REDIS_PORT: 6379 },
      './db': { query: async (sql, args) => { queries.push([sql, args]); return { rows: [] }; } },
      './utils/cache': { restoreCache: async () => ({}), saveCache: async () => ({}) },
      './utils/workerHelpers': helpers,
      './services/previewService': { createPreview: async () => { previewCalled = true; } },
    }, { fetch() { throw new Error('No GitHub writes allowed'); } });
    try {
      await processor({ data: { buildId: 8, repositoryId: 7, overrideWorkspacePath: workspace,
        githubUrl: 'https://github.com/local/magnus-ci-demo', commitHash: 'demo', branchName: 'main' } });
      assert.equal(containers.length, fails ? 3 : 4);
      assert.ok(queries.some(([sql]) => sql.includes(`status = '${fails ? 'FAILED' : 'SUCCESS'}'`)));
      assert.ok(previewCalled);
      assert.equal(fs.existsSync(workspace), false);
      for (const options of containers) {
        assert.equal(options.HostConfig.Memory, 2 * 1024 ** 3);
        assert.equal(options.HostConfig.CpuQuota / options.HostConfig.CpuPeriod, 1);
      }
    } finally {
      await fsp.rm(workspace, { recursive: true, force: true });
    }
  });
}

test('DEMO_LIGHT defaults to safe local flags and can be disabled explicitly', () => {
  const defaultCfg = load('config/env.js', { dotenv: { config() {} } }, { process: { env: {} } });
  assert.equal(defaultCfg.DEMO_LIGHT, true);
  assert.equal(defaultCfg.ENABLE_DOCKER, true);
  assert.equal(defaultCfg.ENABLE_CACHE, false);
  assert.equal(defaultCfg.ENABLE_GITHUB_OAUTH, false);
  assert.equal(defaultCfg.ENABLE_CONTAINER_TELEMETRY, false);

  const fullCfg = load('config/env.js', { dotenv: { config() {} } }, {
    process: { env: { DEMO_LIGHT: 'false' } },
  });
  assert.equal(fullCfg.DEMO_LIGHT, false);
  assert.equal(fullCfg.ENABLE_DOCKER, true);
  assert.equal(fullCfg.ENABLE_CACHE, true);
  assert.equal(fullCfg.ENABLE_GITHUB_OAUTH, true);
  assert.equal(fullCfg.ENABLE_CONTAINER_TELEMETRY, true);
});

test('worker runs stages in local sandbox when ENABLE_DOCKER=false and skips cache in DEMO_LIGHT', async () => {
  const workspace = await createDemoWorkspace();
  const queries = [];
  let processor;
  class Worker {
    constructor(_name, callback) { processor = callback; }
    on() {}
  }
  class Redis {
    on() {}
    publish() { return Promise.resolve(1); }
  }
  class Docker {
    ping() { throw new Error('Docker must not be probed in DEMO_LIGHT mode'); }
    createContainer() { throw new Error('Docker must not be called in DEMO_LIGHT mode'); }
  }
  const helpers = {
    styles: {}, logWorker() {}, logEngine: s => s, logSuccess() {}, logError() {},
    saveLogs: async () => {}, detectProjectContext: async () => ({ language: 'custom', imageName: 'alpine:latest', runCommand: '' }),
    harvestArtifacts: async () => [],
  };
  load('worker.js', {
    bullmq: { Worker }, ioredis: Redis, dockerode: Docker,
    'simple-git': () => { throw new Error('Demo must not clone'); },
    './config/env': {
      REDIS_HOST: '127.0.0.1', REDIS_PORT: 6379,
      DEMO_LIGHT: true, ENABLE_DOCKER: false, ENABLE_CACHE: false, ENABLE_CONTAINER_TELEMETRY: false,
    },
    './db': { query: async (sql, args) => { queries.push([sql, args]); return { rows: [] }; } },
    './utils/cache': {
      restoreCache: async () => { throw new Error('Cache must not run in DEMO_LIGHT mode'); },
      saveCache: async () => { throw new Error('Cache must not run in DEMO_LIGHT mode'); },
    },
    './utils/workerHelpers': helpers,
    './services/previewService': { createPreview: async () => {} },
  });
  try {
    await processor({ data: { buildId: 12, repositoryId: 7, overrideWorkspacePath: workspace,
      githubUrl: 'https://github.com/local/magnus-ci-demo', commitHash: 'demo', branchName: 'main' } });
    assert.ok(queries.some(([sql]) => sql.includes("status = 'SUCCESS'")));
    assert.equal(fs.existsSync(workspace), false);
  } finally {
    await fsp.rm(workspace, { recursive: true, force: true });
  }
});

test('DEMO_LIGHT blocks GitHub OAuth even when credentials are present', () => {
  const controller = load('controllers/authController.js', {
    '../config/env': {
      DEMO_LIGHT: true, ENABLE_GITHUB_OAUTH: false,
      GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', JWT_SECRET: 'jwt',
    },
    '../utils/logger': { error() {} },
    '../services/userService': {},
  });
  let statusCode, body;
  controller.initiateGithubLogin({}, {
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; },
  });
  assert.equal(statusCode, 503);
  assert.match(body.error, /DEMO_LIGHT/);
});

test('health endpoint exposes demoLight and feature flags', async () => {
  const controller = load('controllers/healthController.js', {
    '../repositories/healthRepository': { getDatabaseTime: async () => '2026-01-01T00:00:00Z' },
    '../config/env': {
      DEMO_LIGHT: true, ENABLE_DOCKER: false, ENABLE_CACHE: false,
      ENABLE_GITHUB_OAUTH: false, ENABLE_CONTAINER_TELEMETRY: false,
    },
  });
  let payload;
  await controller.getHealth({}, { json(data) { payload = data; } });
  assert.equal(payload.status, 'healthy');
  assert.equal(payload.demoLight, true);
  assert.equal(payload.features.docker, false);
  assert.equal(payload.features.cache, false);
  assert.equal(payload.features.githubOAuth, false);
  assert.equal(payload.features.containerTelemetry, false);
});

test('health endpoint returns 503 degraded when Redis is disconnected', async () => {
  const controller = load('controllers/healthController.js', {
    '../repositories/healthRepository': {
      getDatabaseTime: async () => '2026-01-01T00:00:00Z',
      pingRedis: async () => { throw new Error('ECONNREFUSED'); },
    },
    '../config/env': { DEMO_LIGHT: true },
  });
  let statusCode = 200;
  let payload;
  await controller.getHealth({}, {
    status(code) { statusCode = code; return this; },
    json(data) { payload = data; },
  });
  assert.equal(statusCode, 503);
  assert.equal(payload.status, 'degraded');
  assert.equal(payload.database, 'connected');
  assert.equal(payload.redis, 'disconnected');
});
