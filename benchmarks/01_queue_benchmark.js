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
 * - Failure and retry behavior
 * 
 * Workloads: 10, 50, 100, 500 jobs
 */

const { Queue, Worker } = require('bullmq');
const Redis = require('ioredis');
const { performance } = require('perf_hooks');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

const REDIS_CONFIG = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: parseInt(process.env.REDIS_PORT || '6379', 10)
};

async function runQueueBenchmark(workloadSize, concurrency = 1, mockJobWorkMs = 5) {
  const queueName = `bench-queue-${workloadSize}-c${concurrency}-${Date.now()}`;
  const queue = new Queue(queueName, { connection: REDIS_CONFIG });
  const redis = new Redis(REDIS_CONFIG);

  const enqueueLatencies = [];
  const waitTimes = [];
  const processDurations = [];
  const totalDurations = [];

  const timestamps = {};

  let completedCount = 0;
  let resolveDone;
  const donePromise = new Promise(resolve => { resolveDone = resolve; });

  const worker = new Worker(queueName, async (job) => {
    const startedAt = performance.now();
    const queuedAt = job.data.enqueuedAt;
    const waitTime = startedAt - queuedAt;
    waitTimes.push(waitTime);

    // Simulate controlled micro-workload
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

  // 1. Enqueue Phase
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

  // 2. Wait for completion
  await donePromise;
  const overallEnd = performance.now();

  const totalTimeSec = (overallEnd - overallStart) / 1000;
  const throughput = workloadSize / totalTimeSec;
  const enqueueThroughput = workloadSize / ((enqueueEnd - overallStart) / 1000);

  // Clean up
  await worker.close();
  await queue.obliterate({ force: true });
  await queue.close();
  redis.disconnect();

  return {
    workloadSize,
    concurrency,
    mockJobWorkMs,
    totalTimeMs: overallEnd - overallStart,
    throughputJobsSec: Number(throughput.toFixed(2)),
    enqueueThroughputJobsSec: Number(enqueueThroughput.toFixed(2)),
    enqueueStats: calcStats(enqueueLatencies),
    waitStats: calcStats(waitTimes),
    processStats: calcStats(processDurations),
    totalDurationStats: calcStats(totalDurations)
  };
}

async function runFailureRetryBenchmark() {
  const queueName = `bench-retry-${Date.now()}`;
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
      throw new Error('Simulated transient pipeline failure');
    }
    return { ok: true };
  }, {
    connection: REDIS_CONFIG,
    concurrency: 1
  });

  await worker.waitUntilReady();

  const start = performance.now();
  await queue.add('retry-job', { data: 'test' }, {
    attempts: 3,
    backoff: { type: 'fixed', delay: 100 }
  });

  worker.on('completed', () => {
    resolveDone();
  });

  await donePromise;
  const end = performance.now();

  await worker.close();
  await queue.obliterate({ force: true });
  await queue.close();

  return {
    success: true,
    attemptsCount: attemptsRecorded.length,
    totalRetryDurationMs: Number((end - start).toFixed(2))
  };
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI BULLMQ QUEUE BENCHMARKS');
  console.log('================================================================');

  const workloads = [10, 50, 100, 500];
  const concurrencies = [1, 4, 8];
  const results = [];
  const csvRows = [];

  // Warmup run
  console.log('Executing warmup (20 jobs)...');
  await runQueueBenchmark(20, 1, 2);
  console.log('Warmup complete.');

  for (const n of workloads) {
    for (const c of concurrencies) {
      console.log(`\nBenchmarking Workload: N=${n} jobs | Concurrency=${c} | MockStage=5ms...`);
      const res = await runQueueBenchmark(n, c, 5);
      results.push(res);

      csvRows.push([
        res.workloadSize,
        res.concurrency,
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

      printStatsTable(`Queue Waiting Time (ms) [N=${n}, C=${c}]`, {
        'Enqueue Latency (ms)': res.enqueueStats,
        'Queue Wait Time (ms)': res.waitStats,
        'Process Time (ms)': res.processStats,
        'Total Duration (ms)': res.totalDurationStats
      });
      console.log(`Throughput: ${res.throughputJobsSec} jobs/sec | Total Time: ${res.totalTimeMs.toFixed(2)} ms`);
    }
  }

  // Retry & Failure benchmark
  console.log('\nBenchmarking Failure & Exponential/Fixed Retry Behavior...');
  const retryRes = await runFailureRetryBenchmark();
  console.log(`Retry test finished in ${retryRes.totalRetryDurationMs} ms across ${retryRes.attemptsCount} attempts.`);

  // Save artifacts
  saveResultsJson('01_queue_benchmark', { results, retryRes });
  saveResultsCsv('01_queue_benchmark', [
    'WorkloadSize',
    'Concurrency',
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
