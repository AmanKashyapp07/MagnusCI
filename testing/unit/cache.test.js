const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../../backend/src/config/env');
const { getCacheConfig, restoreCache, saveCache } = require('../../backend/src/utils/cache');

test('cache utilities compute deterministic SHA-256 and round-trip tarballs', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'magnus-cache-unit-'));
  const originalCacheDir = config.CACHE_DIR;
  config.CACHE_DIR = path.join(tmpRoot, 'tarballs');
  const ws = path.join(tmpRoot, 'ws');

  try {
    assert.equal(getCacheConfig('Node.js').folder, 'node_modules');
    assert.equal(getCacheConfig('Rust'), null);

    fs.mkdirSync(path.join(ws, 'node_modules/pkg'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'package-lock.json'), '{"lockfileVersion":3}');
    fs.writeFileSync(path.join(ws, 'node_modules/pkg/index.js'), 'module.exports = 42;');

    const miss = await restoreCache(ws, 'Node.js', 555);
    assert.equal(miss.success, false);
    assert.equal(miss.reason, 'cache_miss');
    assert.equal(miss.hash.length, 64);

    const saved = await saveCache(ws, 'Node.js', 555, miss.hash);
    assert.equal(saved.success, true);

    fs.rmSync(path.join(ws, 'node_modules'), { recursive: true, force: true });
    const hit = await restoreCache(ws, 'Node.js', 555);
    assert.equal(hit.success, true);
    assert.equal(hit.hash, miss.hash);
    assert.equal(fs.readFileSync(path.join(ws, 'node_modules/pkg/index.js'), 'utf8'), 'module.exports = 42;');
  } finally {
    config.CACHE_DIR = originalCacheDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
