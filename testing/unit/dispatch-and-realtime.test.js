const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const jwt = require('../../backend/node_modules/jsonwebtoken');
const { dispatchBuild } = require('../../backend/src/services/buildDispatchService');
const { executeDAG } = require('../../backend/src/utils/dag');

function loadWithStubs(relativePath, stubs = {}) {
  const filename = path.resolve(__dirname, '../../backend/src', relativePath);
  const nativeRequire = createRequire(filename);
  const sandbox = {
    module: { exports: {} },
    exports: {},
    Buffer,
    URL,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    __dirname: path.dirname(filename),
    process,
    require: (name) => (Object.hasOwn(stubs, name) ? stubs[name] : nativeRequire(name)),
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
  return sandbox.module.exports;
}

test('dispatchBuild marks PENDING build FAILED if queue enqueue throws', async () => {
  const failedIds = [];
  await assert.rejects(
    () =>
      dispatchBuild({
        repositoryId: 42,
        githubUrl: 'https://github.com/example/app',
        commitHash: 'abc1234',
        branchName: 'main',
        repoName: 'app',
        owner: 'example',
        buildQueue: {
          add: async () => {
            throw new Error('Redis unreachable');
          },
        },
        webhookRepository: {
          createPendingBuild: async () => ({ id: 901 }),
          markBuildFailed: async (id) => {
            failedIds.push(id);
          },
        },
        createDemoWorkspace: async () => undefined,
      }),
    /Redis unreachable/
  );
  assert.deepEqual(failedIds, [901]);
});

test('executeDAG aborts sibling stages when cancelOnFailure=true', async () => {
  let slowAborted = false;
  const states = await executeDAG(
    {
      failFast: {},
      slowSibling: {},
      downstream: { needs: ['failFast'] },
    },
    (name, _cfg, signal) =>
      new Promise((resolve) => {
        if (name === 'failFast') {
          setTimeout(() => resolve(false), 10);
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            slowAborted = true;
            resolve(false);
          },
          { once: true }
        );
      }),
    2,
    { cancelOnFailure: true }
  );

  assert.equal(states.failFast, 'FAILED');
  assert.equal(states.downstream, 'PENDING');
  assert.equal(slowAborted, true);
});

test('attachRealtimeBridge enforces JWT handshake and scopes join-build to owner', async () => {
  const { attachRealtimeBridge } = loadWithStubs('services/realtimeBridge.js', {
    jsonwebtoken: jwt,
    '../repositories/buildRepository': {
      findByIdAndUserId: async (buildId, userId) => (buildId === 7 && userId === 99 ? { id: 7 } : null),
    },
  });

  let authMiddleware = null;
  let connectionHandler = null;
  const io = {
    use(fn) {
      authMiddleware = fn;
    },
    on(event, fn) {
      if (event === 'connection') connectionHandler = fn;
    },
    to() {
      return { emit() {} };
    },
  };
  const logBridgeClient = {
    connect: async () => {},
    subscribe() {},
  };

  attachRealtimeBridge({
    io,
    logBridgeClient,
    config: { JWT_SECRET: 'test-secret' },
    logger: { info() {}, warn() {}, error() {} },
  });

  assert.ok(typeof authMiddleware === 'function');

  let errMissing;
  authMiddleware({ handshake: { auth: {} } }, (err) => {
    errMissing = err;
  });
  assert.match(errMissing.message, /Authentication required/);

  const validToken = jwt.sign({ id: 99 }, 'test-secret');
  const joinedRooms = [];
  const handlers = {};
  const socket = {
    id: 'sock-1',
    handshake: { auth: { token: validToken } },
    join(room) {
      joinedRooms.push(room);
    },
    on(evt, fn) {
      handlers[evt] = fn;
    },
  };
  let errValid = null;
  authMiddleware(socket, (err) => {
    errValid = err || null;
  });
  assert.equal(errValid, null);
  assert.equal(socket.data.user.id, 99);

  connectionHandler(socket);
  assert.deepEqual(joinedRooms, ['user-99']);

  await handlers['join-build'](888); // unauthorized buildId -> must NOT join
  assert.deepEqual(joinedRooms, ['user-99']);

  await handlers['join-build'](7); // authorized buildId -> joins build-7
  assert.deepEqual(joinedRooms, ['user-99', 'build-7']);
});

test('webhooksController deduplicates replayed X-GitHub-Delivery IDs without touching DB/Redis', async () => {
  const controller = loadWithStubs('controllers/webhooksController.js', {
    '../queue': { add: async () => { throw new Error('Should not enqueue duplicate'); } },
    '../services/repoService': { normalizeUrl: (u) => u },
    '../services/demoWorkspace': { createDemoWorkspace: async () => undefined },
    '../repositories/webhookRepository': {
      hasDeliveryId: async (id) => id === 'dup-delivery-123',
    },
  });

  let statusCode, body;
  await controller.handleGithubWebhook(
    {
      headers: { 'x-github-event': 'push', 'x-github-delivery': 'dup-delivery-123' },
      body: { after: 'abc', repository: { name: 'app', clone_url: 'https://github.com/u/app' } },
    },
    {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
      },
    },
    (err) => {
      throw err;
    }
  );
  assert.equal(statusCode, 200);
  assert.equal(body.deduplicated, true);
});
