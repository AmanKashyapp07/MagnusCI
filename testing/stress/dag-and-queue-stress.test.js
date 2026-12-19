const test = require('node:test');
const assert = require('node:assert/strict');
const { executeDAG } = require('../../backend/src/utils/dag');

test('stress: 500-stage multi-tier DAG executes cleanly under bounded concurrency = 16', async () => {
  const stages = { root: {} };
  const tier1 = [];
  for (let i = 0; i < 250; i++) {
    const name = `t1_${i}`;
    stages[name] = { needs: ['root'] };
    tier1.push(name);
  }
  for (let i = 0; i < 248; i++) {
    stages[`t2_${i}`] = { needs: [tier1[i]] };
  }
  stages.sink = { needs: ['t2_0', 't2_247'] };

  let active = 0;
  let maxActive = 0;
  const states = await executeDAG(stages, async () => {
    active++;
    if (active > maxActive) maxActive = active;
    await new Promise(r => setImmediate(r));
    active--;
    return true;
  }, 16);

  assert.equal(Object.keys(states).length, 500);
  assert.ok(maxActive <= 16 && maxActive >= 1);
  assert.ok(Object.values(states).every(s => s === 'SUCCESS'));
});
