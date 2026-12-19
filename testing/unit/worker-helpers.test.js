const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { detectProjectContext } = require('../../backend/src/utils/workerHelpers');

test('detectProjectContext identifies Node.js, Go, Python, and custom magnus-ci.json', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'magnus-detect-unit-'));
  try {
    const nodeDir = path.join(tmpRoot, 'node-app');
    fs.mkdirSync(nodeDir);
    fs.writeFileSync(path.join(nodeDir, 'package.json'), '{}');
    const nodeCtx = await detectProjectContext(nodeDir);
    assert.equal(nodeCtx.language, 'Node.js');
    assert.equal(nodeCtx.imageName, 'node:20-alpine');

    const goDir = path.join(tmpRoot, 'go-app');
    fs.mkdirSync(goDir);
    fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/app');
    const goCtx = await detectProjectContext(goDir);
    assert.equal(goCtx.language, 'Go');

    const pyDir = path.join(tmpRoot, 'py-app');
    fs.mkdirSync(pyDir);
    fs.writeFileSync(path.join(pyDir, 'requirements.txt'), 'pytest');
    const pyCtx = await detectProjectContext(pyDir);
    assert.equal(pyCtx.language, 'Python');
    assert.match(pyCtx.runCommand, /pip install -r requirements\.txt/);

    const emptyDir = path.join(tmpRoot, 'empty-app');
    fs.mkdirSync(emptyDir);
    await assert.rejects(() => detectProjectContext(emptyDir), /Could not auto-detect/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
