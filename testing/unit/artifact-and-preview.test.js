const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../../backend/src/config/env');
const { harvestArtifacts } = require('../../backend/src/pipeline/artifactService');
const previewService = require('../../backend/src/services/previewService');

test('harvestArtifacts collects archives, coverage reports, and ignores source files', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'magnus-artifacts-unit-'));
  const originalArtifactsDir = config.ARTIFACTS_DIR;
  config.ARTIFACTS_DIR = path.join(tmpRoot, 'public-artifacts');
  const workspace = path.join(tmpRoot, 'ws');

  try {
    fs.mkdirSync(path.join(workspace, 'coverage/lcov-report'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'coverage/lcov-report/index.html'), '<html>coverage</html>');
    fs.writeFileSync(path.join(workspace, 'demo-output.tar.gz'), 'archive-bytes');
    fs.writeFileSync(path.join(workspace, 'index.js'), 'console.log(1);');

    const artifacts = await harvestArtifacts(workspace, 9901);
    assert.equal(artifacts.length, 2);
    assert.ok(artifacts.some(a => a.path === '/artifacts/9901/coverage/index.html' && a.type === 'html'));
    assert.ok(artifacts.some(a => a.path === '/artifacts/9901/bin/demo-output.tar.gz' && a.type === 'file'));
    assert.equal(fs.existsSync(path.join(config.ARTIFACTS_DIR, '9901/bin/index.js')), false);
  } finally {
    config.ARTIFACTS_DIR = originalArtifactsDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('previewService creates, retrieves, and expires previews cleanly', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'magnus-preview-unit-'));
  const originalPreviewsDir = previewService.previewBaseDir;
  previewService.previewBaseDir = path.join(tmpRoot, 'previews');
  previewService.previewMetadata.clear();
  const workspace = path.join(tmpRoot, 'ws');

  try {
    fs.mkdirSync(path.join(workspace, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'dist/index.html'), '<h1>Preview OK</h1>');

    const created = await previewService.createPreview(9902, workspace);
    assert.equal(created.available, true);
    assert.equal(created.previewUrl, '/preview/9902/');
    assert.equal(created.totalFiles, 1);

    const meta = previewService.getPreview(9902);
    assert.ok(meta);
    assert.equal(meta.previewUrl, '/preview/9902/');
    assert.equal(previewService.getPreview('../etc/passwd'), null);

    await previewService.deletePreview(9902);
    assert.equal(previewService.getPreview(9902), null);
  } finally {
    previewService.previewBaseDir = originalPreviewsDir;
    previewService.previewMetadata.clear();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
