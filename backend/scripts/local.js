const config = require('../src/config/env');
const { createDemoWorkspace } = require('../src/services/demoWorkspace');

async function triggerWebhook() {
  const crypto = require('crypto');
  if (!config.GITHUB_WEBHOOK_SECRET) {
    throw new Error('Set GITHUB_WEBHOOK_SECRET in backend/.env before triggering a signed webhook.');
  }
  const body = JSON.stringify({
    ref: 'refs/heads/main',
    after: 'local-demo',
    repository: {
      name: 'magnus-ci-demo',
      clone_url: 'https://github.com/local/magnus-ci-demo',
      owner: { login: 'local' },
    },
    head_commit: { message: 'Local signed webhook demonstration' },
  });
  const signature = 'sha256=' + crypto.createHmac('sha256', config.GITHUB_WEBHOOK_SECRET).update(body).digest('hex');
  const response = await fetch(`http://${config.HOST}:${config.PORT}/api/webhooks/github`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'push', 'X-Hub-Signature-256': signature },
    body,
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.text();
  if (!response.ok) throw new Error(`Local webhook returned HTTP ${response.status}: ${result}`);
  console.log(`Local webhook accepted (HTTP ${response.status}): ${result}`);
}

async function run() {
  const command = process.argv[2];
  if (command === 'trigger') return triggerWebhook();

  const pool = require('../src/db');
  const initDB = require('../src/dbInit');
  let queue;
  try {
    await initDB();
    if (command === 'init') return;
    if (command !== 'demo') throw new Error(`Unknown local command: ${command}`);
    queue = require('../src/queue');
    const repo = await pool.query("SELECT id FROM repositories WHERE github_url = $1", ['https://github.com/local/magnus-ci-demo']);
    const repoId = repo.rows[0].id;
    const commitHash = `demo-${Date.now().toString(36)}`;
    const build = await pool.query(
      "INSERT INTO builds (repository_id, commit_hash, status) VALUES ($1, $2, 'PENDING') RETURNING id",
      [repoId, commitHash],
    );
    const overrideWorkspacePath = await createDemoWorkspace({ fail: process.argv.includes('--fail') });
    await queue.add('run-build', {
      buildId: build.rows[0].id, repositoryId: repoId,
      githubUrl: 'https://github.com/local/magnus-ci-demo',
      commitHash, branchName: 'main', repoName: 'magnus-ci-demo', overrideWorkspacePath,
    });
    console.log(`Local demo build #${build.rows[0].id} queued. Open ${config.FRONTEND_URL}/dashboard`);
  } finally {
    if (queue) await queue.close();
    await pool.end();
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
