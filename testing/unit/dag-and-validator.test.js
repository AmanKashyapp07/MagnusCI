const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  validatePipelineStages,
  loadPipelineStages,
  hasCycle,
  executeDAG,
} = require('../../backend/src/utils/dag');

test('validatePipelineStages rejects empty stages and unknown dependencies', () => {
  assert.match(validatePipelineStages({}), /no stages/i);
  assert.match(
    validatePipelineStages({ build: { needs: ['ghost'], run: 'echo hi' } }),
    /unknown stage 'ghost'/i
  );
  assert.equal(
    validatePipelineStages({ setup: { run: 'echo 1' }, test: { needs: ['setup'], run: 'echo 2' } }),
    null
  );
});

test('hasCycle detects direct, self, and multi-hop cycles', () => {
  assert.equal(hasCycle({ a: { needs: ['a'] } }), true);
  assert.equal(hasCycle({ a: { needs: ['b'] }, b: { needs: ['a'] } }), true);
  assert.equal(hasCycle({ a: { needs: ['b'] }, b: { needs: ['c'] }, c: { needs: ['a'] } }), true);
  assert.equal(hasCycle({ a: {}, b: { needs: ['a'] }, c: { needs: ['a', 'b'] } }), false);
});

test('loadPipelineStages reads magnus-ci.json and falls back when absent', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magnus-dag-unit-'));
  try {
    const fallback = loadPipelineStages(tmpDir, 'Node.js', 'node:20-alpine', 'npm test');
    assert.deepEqual(Object.keys(fallback), ['setup', 'test', 'build']);
    assert.equal(fallback.test.run, 'npm test');

    fs.writeFileSync(
      path.join(tmpDir, 'magnus-ci.json'),
      JSON.stringify({ stages: { lint: { image: 'alpine:latest', run: 'echo lint' } } })
    );
    const custom = loadPipelineStages(tmpDir, 'custom');
    assert.deepEqual(Object.keys(custom), ['lint']);
    assert.equal(custom.lint.run, 'echo lint');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executeDAG rejects invalid runStageFn and invalid maxConcurrency', async () => {
  await assert.rejects(() => executeDAG({ a: {} }, null), TypeError);
  await assert.rejects(() => executeDAG({ a: {} }, async () => true, 0), RangeError);
  await assert.rejects(() => executeDAG({ a: {} }, async () => true, Number.NaN), RangeError);
});
