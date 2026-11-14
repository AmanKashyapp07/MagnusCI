/**
 * MagnusCI - Component A: Asynchronous Build Queue Benchmark
 * 
 * Measures:
 * - Job enqueue latency (ms)
 * - Queue waiting time (time in queue before worker processes) (ms)
 * - Job execution start delay (ms)
 * - Job completion time (ms)
 * - End-to-end job duration (ms)
 * - Throughput in jobs per second (jobs/sec)
 * - Queue backlog progression
 * - Worker concurrency comparison (concurrency: 1, 4, 8)
 * - Failure and retry behavior (Fixed and Exponential Backoff) with explicit state assertions
 * - Repeated trials per workload/concurrency combination for statistical rigor
 * 
 * Workloads: 10, 50, 100, 500 jobs
 */

const { Queue, Worker } = require('bullmq');
const Redis = require('ioredis');
const assert = require('assert');
const { performance } = require('perf_hooks');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

const REDIS_CONFIG = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: parseInt(process.env.REDIS_PORT || '6379', 10)
};

async function executeSingleQueueTrial(workloadSize, concurrency, mockJobWorkMs, trialIndex) {
  const queueName = `bench-queue-${workloadSize}-c${concurrency}-t${trialIndex}-${Date.now()}`;
  const queue = new Queue(queueName, { connection: REDIS_CONFIG });
  const redis = new Redis(REDIS_CONFIG);

  const enqueueLatencies = [];
  const waitTimes = [];
  const processDurations = [];
  const totalDurations = [];

  let completedCount = 0;
  let resolveDone;
  const donePromise = new Promise(resolve => { resolveDone = resolve; });

  const worker = new Worker(queueName, async (job) => {
    const startedAt = performance.now();
    const queuedAt = job.data.enqueuedAt;
    const waitTime = startedAt - queuedAt;
    waitTimes.push(waitTime);

    if (mockJobWorkMs > 0) {
      await new Promise(r => setTimeout(r, mockJobWorkMs));
    }

    const finishedAt = performance.now();
    processDurations.push(finishedAt - startedAt);
    totalDurations.push(finishedAt - queuedAt);

    completedCount++;
    if (completedCount === workloadSize) {
      resolveDone();
    }
  }, {
    connection: REDIS_CONFIG,
    concurrency
  });

  await worker.waitUntilReady();

  // Enqueue Phase
  const overallStart = performance.now();
  for (let i = 0; i < workloadSize; i++) {
    const t0 = performance.now();
    await queue.add('bench-job', {
      index: i,
      enqueuedAt: performance.now()
    });
    const t1 = performance.now();
    enqueueLatencies.push(t1 - t0);
  }
  const enqueueEnd = performance.now();

  // Wait for completion
  await donePromise;
  const overallEnd = performance.now();

  const totalTimeSec = (overallEnd - overallStart) / 1000;
  const throughput = workloadSize / totalTimeSec;
  const enqueueThroughput = workloadSize / ((enqueueEnd - overallStart) / 1000);

  // Assert queue state clean
  const waitingCount = await queue.getWaitingCount();
  const activeCount = await queue.getActiveCount();
  const failedCount = await queue.getFailedCount();
  assert.equal(waitingCount, 0, 'No jobs should remain in waiting state');
  assert.equal(activeCount, 0, 'No jobs should remain active');
  assert.equal(failedCount, 0, 'No jobs should have failed in happy path');

  // Clean up
  await worker.close();
  await queue.obliterate({ force: true });
  await queue.close();
  redis.disconnect();

  return {
    trialIndex,
    totalTimeMs: overallEnd - overallStart,
    throughputJobsSec: throughput,
    enqueueThroughputJobsSec: enqueueThroughput,
    enqueueLatencies,
    waitTimes,
    processDurations,
    totalDurations
  };
}

async function runQueueBenchmark(workloadSize, concurrency = 1, mockJobWorkMs = 5, trialsCount = 3) {
  const allEnqueueLatencies = [];
  const allWaitTimes = [];
  const allProcessDurations = [];
  const allTotalDurations = [];
  const throughputs = [];
  const totalTimes = [];

  for (let t = 0; t < trialsCount; t++) {
    const trial = await executeSingleQueueTrial(workloadSize, concurrency, mockJobWorkMs, t);
    allEnqueueLatencies.push(...trial.enqueueLatencies);
    allWaitTimes.push(...trial.waitTimes);
    allProcessDurations.push(...trial.processDurations);
    allTotalDurations.push(...trial.totalDurations);
    throughputs.push(trial.throughputJobsSec);
    totalTimes.push(trial.totalTimeMs);
  }

  const throughputStats = calcStats(throughputs);
  const totalTimeStats = calcStats(totalTimes);

  return {
    workloadSize,
    concurrency,
    mockJobWorkMs,
    trialsCount,
    totalObservations: allWaitTimes.length,
    totalTimeMs: totalTimeStats.mean,
    throughputJobsSec: Number(throughputStats.mean.toFixed(2)),
    enqueueStats: calcStats(allEnqueueLatencies),
    waitStats: calcStats(allWaitTimes),
    processStats: calcStats(allProcessDurations),
    totalDurationStats: calcStats(allTotalDurations)
  };
}

async function runFailureRetryBenchmark(backoffType = 'fixed', delay = 100) {
  const queueName = `bench-retry-${backoffType}-${Date.now()}`;
  const queue = new Queue(queueName, { connection: REDIS_CONFIG });
  const attemptsRecorded = [];
  let resolveDone;
  const donePromise = new Promise(resolve => { resolveDone = resolve; });

  const worker = new Worker(queueName, async (job) => {
    attemptsRecorded.push({
      attempt: job.attemptsMade,
      timestamp: performance.now()
    });
    if (job.attemptsMade < 2) {
      throw new Error(`Simulated transient pipeline failure on attempt ${job.attemptsMade}`);
    }
    return { ok: true };
  }, {
    connection: REDIS_CONFIG,
    concurrency: 1
  });

  // Explicitly register completion listener BEFORE adding the job
  worker.on('completed', (job) => {
    resolveDone(job);
  });

  await worker.waitUntilReady();

  const start = performance.now();
  const addedJob = await queue.add('retry-job', { data: 'test' }, {
    attempts: 3,
    backoff: { type: backoffType, delay }
  });

  const completedJob = await donePromise;
  const end = performance.now();

  // Verify state assertions on the job
  const jobState = await completedJob.getState();
  assert.equal(jobState, 'completed', 'Final job state must be completed');
  assert.equal(completedJob.id, addedJob.id, 'Completed job must match added job ID');

  const failedCount = await queue.getFailedCount();
  assert.equal(failedCount, 0, 'No failed jobs must remain in queue after successful retry');

  await worker.close();
  await queue.obliterate({ force: true });
  await queue.close();

  return {
    backoffType,
    delayMs: delay,
    success: true,
    finalState: jobState,
    attemptsCount: attemptsRecorded.length,
    totalRetryDurationMs: Number((end - start).toFixed(2))
  };
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI BULLMQ QUEUE BENCHMARKS (MULTI-TRIAL)');
  console.log('================================================================');

  const workloads = [10, 50, 100, 500];
  const concurrencies = [1, 4, 8];
  const results = [];
  const csvRows = [];

  // Warmup run
  console.log('Executing warmup (20 jobs, 2 trials)...');
  await runQueueBenchmark(20, 1, 2, 2);
  console.log('Warmup complete.');

  for (const n of workloads) {
    for (const c of concurrencies) {
      const trialsCount = n >= 500 ? 2 : 3;
      console.log(`\nBenchmarking Workload: N=${n} jobs | Concurrency=${c} | MockStage=5ms (${trialsCount} repeated trials)...`);
      const res = await runQueueBenchmark(n, c, 5, trialsCount);
      results.push(res);

      csvRows.push([
        res.workloadSize,
        res.concurrency,
        res.trialsCount,
        res.totalObservations,
        res.throughputJobsSec,
        res.enqueueStats.median,
        res.enqueueStats.p95,
        res.enqueueStats.p99,
        res.waitStats.median,
        res.waitStats.p95,
        res.waitStats.p99,
        res.totalDurationStats.median,
        res.totalDurationStats.p95,
        res.totalDurationStats.p99
      ]);

      printStatsTable(`Queue Waiting Time (ms) [N=${n}, C=${c}, Trials=${trialsCount}]`, {
        'Enqueue Latency (ms)': res.enqueueStats,
        'Queue Wait Time (ms)': res.waitStats,
        'Process Time (ms)': res.processStats,
        'Total Duration (ms)': res.totalDurationStats
      });
      console.log(`Mean Throughput: ${res.throughputJobsSec} jobs/sec | Mean Total Time: ${res.totalTimeMs.toFixed(2)} ms (over ${res.totalObservations} observations)`);
    }
  }

  // Retry & Failure benchmarks: Fixed and Exponential
  console.log('\n--- Benchmarking Failure & Retry Strategies ---');
  console.log('1. Fixed Backoff (100ms)...');
  const fixedRetryRes = await runFailureRetryBenchmark('fixed', 100);
  console.log(`  Fixed retry finished in ${fixedRetryRes.totalRetryDurationMs} ms across ${fixedRetryRes.attemptsCount} attempts. Final state: ${fixedRetryRes.finalState}`);

  console.log('2. Exponential Backoff (50ms base)...');
  const expRetryRes = await runFailureRetryBenchmark('exponential', 50);
  console.log(`  Exponential retry finished in ${expRetryRes.totalRetryDurationMs} ms across ${expRetryRes.attemptsCount} attempts. Final state: ${expRetryRes.finalState}`);

  // Save artifacts
  saveResultsJson('01_queue_benchmark', {
    results,
    retryBenchmarks: {
      fixed: fixedRetryRes,
      exponential: expRetryRes
    }
  });

  saveResultsCsv('01_queue_benchmark', [
    'WorkloadSize',
    'Concurrency',
    'Trials',
    'Observations',
    'ThroughputJobsSec',
    'EnqueueMedianMs',
    'EnqueueP95Ms',
    'EnqueueP99Ms',
    'WaitMedianMs',
    'WaitP95Ms',
    'WaitP99Ms',
    'TotalMedianMs',
    'TotalP95Ms',
    'TotalP99Ms'
  ], csvRows);

  console.log('\nQueue benchmark completed successfully.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('Queue benchmark failed:', err);
    process.exit(1);
  });
}

module.exports = { runQueueBenchmark, runFailureRetryBenchmark };
