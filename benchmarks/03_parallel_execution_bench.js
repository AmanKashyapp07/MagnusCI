/**
 * MagnusCI - Component C: Parallel Pipeline Execution Benchmark
 * 
 * Measures:
 * - Total pipeline execution time vs. sequential baseline
 * - Parallel execution speedup ratio (T_seq / T_parallel)
 * - Stage execution concurrency overlap factor
 * - Worker utilization across graph topologies
 * - Correctness of dependency ordering
 * 
 * Controlled Topologies (known stage work durations = 200ms):
 * 1. Fully sequential stages (A -> B -> C -> D)
 * 2. Independent parallel stages (A, B, C, D)
 * 3. Mixed dependency diamond (Setup -> [Lint, Test, Build] -> Package)
 * 4. Failure in one branch (Setup -> [A_fail, B_ok] -> Sink)
 * 5. Multiple independent parallel branches (Branch1: A->B, Branch2: C->D)
 */

const { performance } = require('perf_hooks');
const { executeDAG } = require('../backend/src/utils/dag');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

const STAGE_WORK_MS = 200;

// Controlled Pipeline 1: Fully Sequential
const PIPELINE_SEQUENTIAL = {
  stage_1: { run: 'sleep', needs: [] },
  stage_2: { run: 'sleep', needs: ['stage_1'] },
  stage_3: { run: 'sleep', needs: ['stage_2'] },
  stage_4: { run: 'sleep', needs: ['stage_3'] }
};

// Controlled Pipeline 2: Fully Independent (Parallel)
const PIPELINE_INDEPENDENT = {
  stage_1: { run: 'sleep', needs: [] },
  stage_2: { run: 'sleep', needs: [] },
  stage_3: { run: 'sleep', needs: [] },
  stage_4: { run: 'sleep', needs: [] }
};

// Controlled Pipeline 3: Mixed Dependency Diamond (1 -> 3 -> 1)
const PIPELINE_DIAMOND = {
  setup: { run: 'sleep', needs: [] },
  lint: { run: 'sleep', needs: ['setup'] },
  test: { run: 'sleep', needs: ['setup'] },
  build: { run: 'sleep', needs: ['setup'] },
  package: { run: 'sleep', needs: ['lint', 'test', 'build'] }
};

// Controlled Pipeline 4: Failure in One Branch
const PIPELINE_BRANCH_FAILURE = {
  setup: { run: 'sleep', needs: [] },
  branch_fail: { run: 'fail', needs: ['setup'] },
  branch_success: { run: 'sleep', needs: ['setup'] },
  after_fail: { run: 'sleep', needs: ['branch_fail'] },
  after_success: { run: 'sleep', needs: ['branch_success'] },
  final_sink: { run: 'sleep', needs: ['after_fail', 'after_success'] }
};

// Controlled Pipeline 5: Multiple Independent Pipeline Branches
const PIPELINE_MULTI_BRANCH = {
  tree1_a: { run: 'sleep', needs: [] },
  tree1_b: { run: 'sleep', needs: ['tree1_a'] },
  tree2_a: { run: 'sleep', needs: [] },
  tree2_b: { run: 'sleep', needs: ['tree2_a'] }
};

async function runControlledPipeline(pipelineDef, stageWorkMs = STAGE_WORK_MS) {
  const events = [];
  const activeConcurrencyOverTime = [];
  let currentConcurrency = 0;
  let maxConcurrency = 0;

  const tStart = performance.now();

  const runStageFn = async (stageName) => {
    const t0 = performance.now();
    currentConcurrency++;
    if (currentConcurrency > maxConcurrency) maxConcurrency = currentConcurrency;
    activeConcurrencyOverTime.push({ time: t0 - tStart, concurrency: currentConcurrency });

    events.push({ stage: stageName, type: 'start', time: t0 - tStart });

    if (stageName.includes('fail')) {
      await new Promise(r => setTimeout(r, stageWorkMs / 2));
      currentConcurrency--;
      events.push({ stage: stageName, type: 'fail', time: performance.now() - tStart, duration: stageWorkMs / 2 });
      return false;
    }

    await new Promise(r => setTimeout(r, stageWorkMs));
    currentConcurrency--;
    const t1 = performance.now();
    events.push({ stage: stageName, type: 'complete', time: t1 - tStart, duration: stageWorkMs });
    return true;
  };

  const finalStates = await executeDAG(pipelineDef, runStageFn);
  const tEnd = performance.now();
  const totalElapsed = tEnd - tStart;

  // Theoretical sequential baseline: sum of actual work durations of all executed stages
  const executedStages = events.filter(e => e.type === 'complete' || e.type === 'fail');
  const executedStagesCount = executedStages.length;
  const sequentialBaselineMs = executedStages.reduce((sum, e) => sum + (e.duration || stageWorkMs), 0);
  const speedupRatio = Number((sequentialBaselineMs / totalElapsed).toFixed(2));

  // Compute average concurrency overlap = sum(stage_active_time) / totalElapsed
  const stageActiveTimeSum = executedStages.reduce((sum, e) => sum + (e.duration || stageWorkMs), 0);
  const avgConcurrency = Number((stageActiveTimeSum / totalElapsed).toFixed(2));

  return {
    totalElapsedMs: Number(totalElapsed.toFixed(2)),
    sequentialBaselineMs,
    speedupRatio,
    maxConcurrency,
    avgConcurrency,
    executedStagesCount,
    finalStates,
    events
  };
}

async function verifyDependencyOrdering(events, pipelineDef) {
  const completionTimes = {};
  const startTimes = {};

  for (const e of events) {
    if (e.type === 'start') startTimes[e.stage] = e.time;
    if (e.type === 'complete') completionTimes[e.stage] = e.time;
  }

  for (const [stage, cfg] of Object.entries(pipelineDef)) {
    const needs = cfg.needs || [];
    for (const dep of needs) {
      if (startTimes[stage] !== undefined && completionTimes[dep] !== undefined) {
        if (startTimes[stage] < completionTimes[dep]) {
          return false; // Order violation
        }
      }
    }
  }
  return true;
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI PARALLEL PIPELINE EXECUTION BENCHMARKS');
  console.log('================================================================');

  const topologies = [
    { name: '1. Fully Sequential', def: PIPELINE_SEQUENTIAL, expectedSpeedup: 1.0 },
    { name: '2. Independent Parallel', def: PIPELINE_INDEPENDENT, expectedSpeedup: 4.0 },
    { name: '3. Mixed Diamond', def: PIPELINE_DIAMOND, expectedSpeedup: 1.67 }, // 5 stages in 3 critical path slots (setup -> 3 parallel -> package)
    { name: '4. Branch Failure', def: PIPELINE_BRANCH_FAILURE, expectedSpeedup: null },
    { name: '5. Multi Independent Trees', def: PIPELINE_MULTI_BRANCH, expectedSpeedup: 2.0 } // 4 stages in 2 parallel 2-stage chains
  ];

  const results = [];
  const csvRows = [];
  const ITERATIONS = 15;

  for (const topo of topologies) {
    console.log(`\nEvaluating: ${topo.name} (${ITERATIONS} iterations)...`);
    const runTimes = [];
    let lastRun = null;

    for (let i = 0; i < ITERATIONS; i++) {
      const res = await runControlledPipeline(topo.def, STAGE_WORK_MS);
      runTimes.push(res.totalElapsedMs);
      lastRun = res;
    }

    const timeStats = calcStats(runTimes);
    const speedup = Number((lastRun.sequentialBaselineMs / timeStats.median).toFixed(2));
    const orderValid = await verifyDependencyOrdering(lastRun.events, topo.def);

    const topoResult = {
      topology: topo.name,
      stageDurationMs: STAGE_WORK_MS,
      executedStages: lastRun.executedStagesCount,
      sequentialBaselineMs: lastRun.sequentialBaselineMs,
      measuredMedianMs: timeStats.median,
      measuredP95Ms: timeStats.p95,
      speedupRatio: speedup,
      maxConcurrency: lastRun.maxConcurrency,
      avgConcurrency: lastRun.avgConcurrency,
      orderVerificationPassed: orderValid,
      finalStates: lastRun.finalStates
    };

    results.push(topoResult);

    csvRows.push([
      topo.name,
      lastRun.executedStagesCount,
      lastRun.sequentialBaselineMs,
      timeStats.median,
      timeStats.p95,
      speedup,
      lastRun.maxConcurrency,
      lastRun.avgConcurrency,
      orderValid ? 'PASSED' : 'FAILED'
    ]);

    console.log(`  Sequential Baseline: ${lastRun.sequentialBaselineMs} ms`);
    console.log(`  Measured Parallel:   ${timeStats.median} ms (p95: ${timeStats.p95} ms)`);
    console.log(`  Speedup Ratio:       ${speedup}x (Max Concurrency: ${lastRun.maxConcurrency}, Avg: ${lastRun.avgConcurrency})`);
    console.log(`  Dependency Ordering: ${orderValid ? 'VERIFIED CORRECT' : 'VIOLATION DETECTED'}`);
  }

  saveResultsJson('03_parallel_execution_bench', results);
  saveResultsCsv('03_parallel_execution_bench', [
    'Topology',
    'Stages',
    'SequentialBaselineMs',
    'ParallelMedianMs',
    'ParallelP95Ms',
    'SpeedupRatio',
    'MaxConcurrency',
    'AvgConcurrency',
    'OrderVerification'
  ], csvRows);

  console.log('\nParallel pipeline benchmark completed successfully.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('Parallel execution benchmark failed:', err);
    process.exit(1);
  });
}

module.exports = { runControlledPipeline, verifyDependencyOrdering };
