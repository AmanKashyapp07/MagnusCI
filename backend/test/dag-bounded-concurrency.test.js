const test = require('node:test');
const assert = require('node:assert/strict');
const { executeDAG } = require('../src/utils/dag');

test('executeDAG - four independent stages with maxConcurrency = 1', async () => {
  const stages = {
    s1: { run: 'sleep' },
    s2: { run: 'sleep' },
    s3: { run: 'sleep' },
    s4: { run: 'sleep' }
  };

  let activeCount = 0;
  let maxActiveObserved = 0;
  const executionOrder = [];

  const states = await executeDAG(stages, async (name) => {
    activeCount++;
    if (activeCount > maxActiveObserved) maxActiveObserved = activeCount;
    executionOrder.push(`start:${name}`);
    await new Promise(r => setTimeout(r, 20));
    activeCount--;
    executionOrder.push(`end:${name}`);
    return true;
  }, 1);

  assert.equal(maxActiveObserved, 1, 'Maximum observed concurrency must never exceed 1');
  assert.deepEqual(states, {
    s1: 'SUCCESS',
    s2: 'SUCCESS',
    s3: 'SUCCESS',
    s4: 'SUCCESS'
  });
});

test('executeDAG - four independent stages with maxConcurrency = 2', async () => {
  const stages = {
    s1: { run: 'sleep' },
    s2: { run: 'sleep' },
    s3: { run: 'sleep' },
    s4: { run: 'sleep' }
  };

  let activeCount = 0;
  let maxActiveObserved = 0;

  const states = await executeDAG(stages, async () => {
    activeCount++;
    if (activeCount > maxActiveObserved) maxActiveObserved = activeCount;
    await new Promise(r => setTimeout(r, 25));
    activeCount--;
    return true;
  }, 2);

  assert.equal(maxActiveObserved, 2, 'Maximum observed concurrency must be exactly 2');
  assert.ok(Object.values(states).every(s => s === 'SUCCESS'));
});

test('executeDAG - four independent stages with maxConcurrency = 4', async () => {
  const stages = {
    s1: { run: 'sleep' },
    s2: { run: 'sleep' },
    s3: { run: 'sleep' },
    s4: { run: 'sleep' }
  };

  let activeCount = 0;
  let maxActiveObserved = 0;

  const states = await executeDAG(stages, async () => {
    activeCount++;
    if (activeCount > maxActiveObserved) maxActiveObserved = activeCount;
    await new Promise(r => setTimeout(r, 25));
    activeCount--;
    return true;
  }, 4);

  assert.equal(maxActiveObserved, 4, 'Maximum observed concurrency should reach 4');
  assert.ok(Object.values(states).every(s => s === 'SUCCESS'));
});

test('executeDAG - linear dependency chain preserves strict ordering', async () => {
  const stages = {
    step1: { run: 'echo 1' },
    step2: { needs: 'step1', run: 'echo 2' },
    step3: { needs: 'step2', run: 'echo 3' },
    step4: { needs: 'step3', run: 'echo 4' }
  };

  const completed = [];
  let maxActiveObserved = 0;
  let activeCount = 0;

  const states = await executeDAG(stages, async (name) => {
    activeCount++;
    if (activeCount > maxActiveObserved) maxActiveObserved = activeCount;
    await new Promise(r => setTimeout(r, 10));
    completed.push(name);
    activeCount--;
    return true;
  }, 4);

  assert.equal(maxActiveObserved, 1, 'In linear chain, active stages must never exceed 1');
  assert.deepEqual(completed, ['step1', 'step2', 'step3', 'step4']);
  assert.ok(Object.values(states).every(s => s === 'SUCCESS'));
});

test('executeDAG - diamond DAG respects concurrency limits and dependencies', async () => {
  const stages = {
    setup: { run: 'setup' },
    worker1: { needs: 'setup', run: 'work' },
    worker2: { needs: 'setup', run: 'work' },
    worker3: { needs: 'setup', run: 'work' },
    teardown: { needs: ['worker1', 'worker2', 'worker3'], run: 'cleanup' }
  };

  const startTimes = {};
  const endTimes = {};
  let activeCount = 0;
  let maxActiveObserved = 0;

  const states = await executeDAG(stages, async (name) => {
    activeCount++;
    if (activeCount > maxActiveObserved) maxActiveObserved = activeCount;
    startTimes[name] = Date.now();
    await new Promise(r => setTimeout(r, 20));
    endTimes[name] = Date.now();
    activeCount--;
    return true;
  }, 2); // Bound workers to at most 2 concurrent

  assert.equal(maxActiveObserved, 2, 'Max concurrency limit of 2 must be respected');
  assert.ok(startTimes.worker1 >= endTimes.setup, 'worker1 must start after setup ends');
  assert.ok(startTimes.worker2 >= endTimes.setup, 'worker2 must start after setup ends');
  assert.ok(startTimes.worker3 >= endTimes.setup, 'worker3 must start after setup ends');
  assert.ok(startTimes.teardown >= endTimes.worker1, 'teardown must start after worker1 ends');
  assert.ok(startTimes.teardown >= endTimes.worker2, 'teardown must start after worker2 ends');
  assert.ok(startTimes.teardown >= endTimes.worker3, 'teardown must start after worker3 ends');
  assert.ok(Object.values(states).every(s => s === 'SUCCESS'));
});

test('executeDAG - failed prerequisite blocks downstream stages', async () => {
  const stages = {
    setup: { run: 'setup' },
    failingStage: { needs: 'setup', run: 'fail' },
    blockedStage: { needs: 'failingStage', run: 'blocked' }
  };

  const executed = [];
  const states = await executeDAG(stages, async (name) => {
    executed.push(name);
    if (name === 'failingStage') return false;
    return true;
  }, 2);

  assert.deepEqual(states, {
    setup: 'SUCCESS',
    failingStage: 'FAILED',
    blockedStage: 'PENDING'
  });
  assert.ok(!executed.includes('blockedStage'), 'blockedStage must never be invoked');
});

test('executeDAG - handles exceptions thrown by runStageFn gracefully', async () => {
  const stages = {
    stageA: { run: 'throw' },
    stageB: { needs: 'stageA', run: 'after' }
  };

  const states = await executeDAG(stages, async (name) => {
    if (name === 'stageA') {
      throw new Error('Fatal unhandled stage crash');
    }
    return true;
  });

  assert.equal(states.stageA, 'FAILED');
  assert.equal(states.stageB, 'PENDING');
});

test('executeDAG - independent branches continue executing after sibling failure', async () => {
  const stages = {
    branch1_fail: { run: 'fail' },
    branch1_downstream: { needs: 'branch1_fail', run: 'blocked' },
    branch2_ok: { run: 'ok' },
    branch2_downstream: { needs: 'branch2_ok', run: 'ok' }
  };

  const states = await executeDAG(stages, async (name) => {
    if (name === 'branch1_fail') return false;
    await new Promise(r => setTimeout(r, 10));
    return true;
  }, 2);

  assert.equal(states.branch1_fail, 'FAILED');
  assert.equal(states.branch1_downstream, 'PENDING');
  assert.equal(states.branch2_ok, 'SUCCESS');
  assert.equal(states.branch2_downstream, 'SUCCESS');
});

test('executeDAG - empty and invalid input handling', async () => {
  // Empty stage map
  assert.deepEqual(await executeDAG({}, async () => true), {});

  // Null or undefined stage map
  assert.deepEqual(await executeDAG(null, async () => true), {});
  assert.deepEqual(await executeDAG(undefined, async () => true), {});
  assert.deepEqual(await executeDAG('not an object', async () => true), {});

  // Invalid runStageFn
  await assert.rejects(async () => {
    await executeDAG({ a: {} }, null);
  }, /TypeError/);

  // Invalid maxConcurrency
  await assert.rejects(async () => {
    await executeDAG({ a: {} }, async () => true, 0);
  }, /RangeError/);

  await assert.rejects(async () => {
    await executeDAG({ a: {} }, async () => true, -5);
  }, /RangeError/);

  await assert.rejects(async () => {
    await executeDAG({ a: {} }, async () => true, NaN);
  }, /RangeError/);

  await assert.rejects(async () => {
    await executeDAG({ a: {} }, async () => true, 'invalid');
  }, /RangeError/);
});

test('executeDAG - large DAG with hundreds of stages under bounded concurrency', async () => {
  const STAGE_COUNT = 200;
  const CONCURRENCY_LIMIT = 8;
  const stages = {};

  for (let i = 0; i < STAGE_COUNT; i++) {
    stages[`stage_${i}`] = {
      // Connect to earlier stage occasionally to form a multi-threaded graph
      needs: i % 4 === 0 && i > 0 ? [`stage_${i - 4}`] : []
    };
  }

  let activeCount = 0;
  let maxActiveObserved = 0;

  const states = await executeDAG(stages, async () => {
    activeCount++;
    if (activeCount > maxActiveObserved) maxActiveObserved = activeCount;
    // brief yield
    await new Promise(r => setTimeout(r, 1));
    activeCount--;
    return true;
  }, CONCURRENCY_LIMIT);

  assert.ok(maxActiveObserved <= CONCURRENCY_LIMIT, `Max active observed (${maxActiveObserved}) must not exceed limit (${CONCURRENCY_LIMIT})`);
  assert.equal(Object.keys(states).length, STAGE_COUNT);
  assert.ok(Object.values(states).every(s => s === 'SUCCESS'));
});
