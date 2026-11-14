/**
 * MagnusCI - Component B: DAG Pipeline Scheduler Benchmark
 * 
 * Inspects:
 * - validatePipelineStages()
 * - hasCycle() (DFS-based cycle detection)
 * - executeDAG() (Dynamic readiness frontier using Promise.race())
 * 
 * Measures:
 * - Pure scheduler overhead (scheduling coordination time minus stage duration)
 * - Scaling across DAG sizes: 5, 10, 25, 50, 100 stages
 * - Topologies:
 *     1. Linear sequential chain (depth = N)
 *     2. Embarrassingly parallel / independent (width = N)
 *     3. Diamond / multi-level fan-out and fan-in
 *     4. Deeply nested dependency trees
 * - Failure handling: Failed prerequisite skipping downstream
 * - Validation performance on valid, invalid, and cyclic graphs
 * - Stages processed per second
 * - Separate experimental baseline: Kahn's topological sort with level barriers
 */

const { performance } = require('perf_hooks');
const { validatePipelineStages, hasCycle, executeDAG } = require('../backend/src/utils/dag');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

// Helper to generate synthetic DAGs
function generateLinearDAG(size) {
  const stages = {};
  for (let i = 0; i < size; i++) {
    const name = `stage_${i}`;
    stages[name] = {
      image: 'node:20-alpine',
      run: 'echo "test"',
      needs: i === 0 ? [] : [`stage_${i - 1}`]
    };
  }
  return stages;
}

function generateIndependentDAG(size) {
  const stages = {};
  for (let i = 0; i < size; i++) {
    const name = `stage_${i}`;
    stages[name] = {
      image: 'node:20-alpine',
      run: 'echo "test"',
      needs: []
    };
  }
  return stages;
}

function generateDiamondDAG(width) {
  // root -> [workers 1..width] -> sink
  const stages = {
    setup: { image: 'node:20-alpine', run: 'echo "setup"', needs: [] }
  };
  const workerNames = [];
  for (let i = 0; i < width; i++) {
    const name = `worker_${i}`;
    workerNames.push(name);
    stages[name] = { image: 'node:20-alpine', run: 'echo "work"', needs: ['setup'] };
  }
  stages['teardown'] = { image: 'node:20-alpine', run: 'echo "done"', needs: workerNames };
  return stages;
}

function generateCyclicDAG(size) {
  const stages = generateLinearDAG(size);
  // Introduce cycle: stage_0 depends on stage_(size - 1)
  stages['stage_0'].needs = [`stage_${size - 1}`];
  return stages;
}

/**
 * Separate Experimental Baseline:
 * Static Kahn's Algorithm Indegree Topological Level-Barrier Scheduler.
 * NOTE: This is strictly an experimental comparison baseline and NOT MagnusCI's actual implementation.
 */
async function executeKahnLevelBarrierDAG(stages, runStageFn) {
  const stageNames = Object.keys(stages);
  const indegree = {};
  const dependents = {};
  const states = {};

  for (const name of stageNames) {
    states[name] = 'PENDING';
    indegree[name] = 0;
    dependents[name] = [];
  }

  for (const [name, config] of Object.entries(stages)) {
    const needs = config.needs ? (Array.isArray(config.needs) ? config.needs : [config.needs]) : [];
    indegree[name] = needs.length;
    for (const dep of needs) {
      if (!dependents[dep]) dependents[dep] = [];
      dependents[dep].push(name);
    }
  }

  // Level-by-level barrier execution
  let currentLevel = stageNames.filter(name => indegree[name] === 0);

  while (currentLevel.length > 0) {
    // Dispatch all current level stages concurrently and wait for ALL to complete (barrier)
    await Promise.all(currentLevel.map(async (stage) => {
      states[stage] = 'RUNNING';
      try {
        const ok = await runStageFn(stage, stages[stage]);
        states[stage] = ok ? 'SUCCESS' : 'FAILED';
      } catch {
        states[stage] = 'FAILED';
      }
    }));

    // Find next level
    const nextLevel = [];
    for (const completed of currentLevel) {
      if (states[completed] === 'SUCCESS') {
        for (const dep of dependents[completed] || []) {
          indegree[dep]--;
          if (indegree[dep] === 0) {
            nextLevel.push(dep);
          }
        }
      }
    }
    currentLevel = nextLevel;
  }

  return states;
}

async function benchmarkSchedulerExecution(name, stages, stageWorkDurationMs = 0, iterations = 20) {
  const durations = [];
  const overheads = [];

  // Theoretical work duration
  const stageCount = Object.keys(stages).length;

  for (let it = 0; it < iterations; it++) {
    const t0 = performance.now();
    let totalWorkTime = 0;

    const runStageFn = async (_stageName, _stageConfig) => {
      if (stageWorkDurationMs > 0) {
        const w0 = performance.now();
        await new Promise(r => setTimeout(r, stageWorkDurationMs));
        const w1 = performance.now();
        totalWorkTime += (w1 - w0);
      }
      return true;
    };

    const states = await executeDAG(stages, runStageFn);
    const t1 = performance.now();

    const elapsed = t1 - t0;
    durations.push(elapsed);
    // Overhead = total wall clock time for 0ms stages, or (elapsed - time)
    overheads.push(stageWorkDurationMs === 0 ? elapsed : Math.max(0, elapsed - stageWorkDurationMs));
  }

  const durationStats = calcStats(durations);
  const overheadStats = calcStats(overheads);
  const stagesPerSec = (stageCount / (durationStats.mean / 1000));

  return {
    name,
    stageCount,
    stageWorkDurationMs,
    stagesPerSec: Number(stagesPerSec.toFixed(2)),
    durationStats,
    overheadStats
  };
}

async function benchmarkKahnVsReadinessFrontier() {
  // Test scenario where tasks in the same "level" have heterogeneous durations:
  // Level 1: stage_fast (10ms) and stage_slow (100ms)
  // Level 2: stage_after_fast (depends only on stage_fast, takes 10ms)
  // Dynamic readiness frontier should run stage_after_fast as soon as stage_fast finishes (~20ms total for that branch)
  // Level barrier Kahn must wait for stage_slow (100ms) before starting stage_after_fast (110ms total)

  const heterogeneousStages = {
    fast: { image: 'test', run: 'test', needs: [] },
    slow: { image: 'test', run: 'test', needs: [] },
    after_fast: { image: 'test', run: 'test', needs: ['fast'] }
  };

  const getRunFn = () => async (stage) => {
    if (stage === 'fast') await new Promise(r => setTimeout(r, 20));
    else if (stage === 'slow') await new Promise(r => setTimeout(r, 100));
    else if (stage === 'after_fast') await new Promise(r => setTimeout(r, 20));
    return true;
  };

  // Readiness frontier
  const readinessTimes = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    await executeDAG(heterogeneousStages, getRunFn());
    readinessTimes.push(performance.now() - t0);
  }

  // Kahn barrier
  const kahnTimes = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    await executeKahnLevelBarrierDAG(heterogeneousStages, getRunFn());
    kahnTimes.push(performance.now() - t0);
  }

  return {
    readinessFrontier: calcStats(readinessTimes),
    kahnLevelBarrier: calcStats(kahnTimes),
    heterogeneousAdvantageMs: Number((calcStats(kahnTimes).mean - calcStats(readinessTimes).mean).toFixed(2))
  };
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI DAG PIPELINE SCHEDULER BENCHMARKS');
  console.log('================================================================');

  const sizes = [5, 10, 25, 50, 100];
  const results = [];
  const csvRows = [];

  // 1. Validation & Cycle Detection Micro-benchmarks
  console.log('\n--- 1. Validation & Cycle Detection Benchmarks ---');
  const cycleDetectionStats = {};
  const validationStats = {};

  for (const n of sizes) {
    const linear = generateLinearDAG(n);
    const cyclic = generateCyclicDAG(n);

    // Validate
    const vTimes = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      validatePipelineStages(linear);
      vTimes.push((performance.now() - t0) * 1000); // in microseconds
    }
    validationStats[`Size_${n}`] = calcStats(vTimes);

    // Cycle check valid
    const cTimes = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      hasCycle(linear);
      cTimes.push((performance.now() - t0) * 1000); // in microseconds
    }
    cycleDetectionStats[`Valid_Size_${n}`] = calcStats(cTimes);

    // Cycle check cyclic
    const cFailTimes = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      hasCycle(cyclic);
      cFailTimes.push((performance.now() - t0) * 1000); // in microseconds
    }
    cycleDetectionStats[`Cyclic_Size_${n}`] = calcStats(cFailTimes);
  }

  printStatsTable('Pipeline Validation (microseconds)', validationStats);
  printStatsTable('DFS Cycle Detection (microseconds)', cycleDetectionStats);

  // 2. Pure Scheduler Overhead (Zero-work stages) across sizes and topologies
  console.log('\n--- 2. Pure Scheduler Overhead & Coordination Latency ---');
  for (const n of sizes) {
    // A. Independent / Wide Parallel
    const independentDAG = generateIndependentDAG(n);
    const indRes = await benchmarkSchedulerExecution(`Independent_N${n}`, independentDAG, 0, 30);
    results.push(indRes);

    // B. Linear / Deeply Sequential
    const linearDAG = generateLinearDAG(n);
    const linRes = await benchmarkSchedulerExecution(`Linear_N${n}`, linearDAG, 0, 30);
    results.push(linRes);

    // C. Diamond / Fan-Out Fan-In (if n >= 5)
    const diamondDAG = generateDiamondDAG(Math.max(1, n - 2));
    const diaRes = await benchmarkSchedulerExecution(`Diamond_N${n}`, diamondDAG, 0, 30);
    results.push(diaRes);

    csvRows.push([
      n, 'Independent', indRes.overheadStats.median, indRes.overheadStats.p95, indRes.overheadStats.p99, indRes.stagesPerSec
    ]);
    csvRows.push([
      n, 'Linear', linRes.overheadStats.median, linRes.overheadStats.p95, linRes.overheadStats.p99, linRes.stagesPerSec
    ]);
    csvRows.push([
      n, 'Diamond', diaRes.overheadStats.median, diaRes.overheadStats.p95, diaRes.overheadStats.p99, diaRes.stagesPerSec
    ]);

    console.log(`Size N=${n}: Independent=${indRes.overheadStats.median}ms (${indRes.stagesPerSec} stg/s) | Linear=${linRes.overheadStats.median}ms (${linRes.stagesPerSec} stg/s) | Diamond=${diaRes.overheadStats.median}ms (${diaRes.stagesPerSec} stg/s)`);
  }

  // 3. Failed Prerequisite Handling
  console.log('\n--- 3. Failed Prerequisite Handling ---');
  const failureDAG = {
    setup: { image: 'node', run: 'exit 0', needs: [] },
    branchA_fail: { image: 'node', run: 'exit 1', needs: ['setup'] },
    branchB_ok: { image: 'node', run: 'exit 0', needs: ['setup'] },
    after_A: { image: 'node', run: 'echo "skip"', needs: ['branchA_fail'] },
    after_B: { image: 'node', run: 'echo "run"', needs: ['branchB_ok'] },
    final_sink: { image: 'node', run: 'echo "final"', needs: ['after_A', 'after_B'] }
  };

  const executedStages = [];
  const failureStates = await executeDAG(failureDAG, async (stage) => {
    executedStages.push(stage);
    return stage !== 'branchA_fail';
  });

  console.log('Executed stages:', executedStages);
  console.log('Final stage states:', failureStates);
  const failureHandlingCorrect = failureStates.branchA_fail === 'FAILED' &&
    failureStates.after_A === 'PENDING' &&
    failureStates.after_B === 'SUCCESS' &&
    failureStates.final_sink === 'PENDING';
  console.log(`Prerequisite failure handling verified: ${failureHandlingCorrect}`);

  // 4. Comparison: Dynamic Readiness Frontier vs. Kahn Level Barrier (Heterogeneous workloads)
  console.log('\n--- 4. Readiness Frontier vs. Kahn Level-Barrier Baseline ---');
  const kahnComparison = await benchmarkKahnVsReadinessFrontier();
  console.log('Dynamic Readiness Frontier:', kahnComparison.readinessFrontier);
  console.log('Kahn Level Barrier Baseline:', kahnComparison.kahnLevelBarrier);
  console.log(`Readiness Frontier Advantage: ${kahnComparison.heterogeneousAdvantageMs} ms faster (${((kahnComparison.heterogeneousAdvantageMs / kahnComparison.kahnLevelBarrier.mean) * 100).toFixed(1)}% reduction) in heterogeneous stage durations.`);

  // Save artifacts
  saveResultsJson('02_dag_scheduler_benchmark', {
    validationStats,
    cycleDetectionStats,
    schedulerOverhead: results,
    failureHandling: { states: failureStates, correct: failureHandlingCorrect },
    kahnComparison
  });

  saveResultsCsv('02_dag_scheduler_benchmark', [
    'Size',
    'Topology',
    'OverheadMedianMs',
    'OverheadP95Ms',
    'OverheadP99Ms',
    'StagesPerSec'
  ], csvRows);

  console.log('\nDAG scheduler benchmark completed successfully.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('DAG benchmark failed:', err);
    process.exit(1);
  });
}

module.exports = { benchmarkSchedulerExecution, benchmarkKahnVsReadinessFrontier };
