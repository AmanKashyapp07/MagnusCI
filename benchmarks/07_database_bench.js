/**
 * MagnusCI - Component G: Database Performance Benchmark
 * 
 * Inspects PostgreSQL persistence paths:
 * - Build creation (INSERT INTO builds)
 * - Build status updates (UPDATE builds SET status = 'RUNNING' / 'SUCCESS')
 * - Log snapshot persistence (saveLogs upsert logic into build_logs)
 * - Build query retrieval (SELECT builds JOIN repositories)
 * - Connection pool saturation & concurrency scaling (10, 25, 50, 100 concurrent workers)
 * 
 * Safety:
 * - Creates an isolated benchmark repository record
 * - Inserts isolated benchmark builds
 * - Safely rolls back / deletes benchmark test records upon completion
 */

const { performance } = require('perf_hooks');
require('./config');
const pool = require('../backend/src/db');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

const BENCHMARK_REPO_URL = `https://github.com/benchmark/test-repo-${Date.now()}`;

async function setupBenchmarkRepo() {
  const res = await pool.query(
    "INSERT INTO repositories (name, github_url) VALUES ($1, $2) RETURNING id",
    ['benchmark-repo', BENCHMARK_REPO_URL]
  );
  return res.rows[0].id;
}

async function cleanupBenchmarkData(repoId) {
  if (repoId) {
    await pool.query("DELETE FROM repositories WHERE id = $1", [repoId]);
  }
}

async function benchmarkBuildCreation(repoId, iterations = 200) {
  const latencies = [];
  const buildIds = [];

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    const res = await pool.query(
      "INSERT INTO builds (repository_id, commit_hash, status) VALUES ($1, $2, 'PENDING') RETURNING id",
      [repoId, `bench-commit-${i}`]
    );
    const t1 = performance.now();
    latencies.push(t1 - t0);
    buildIds.push(res.rows[0].id);
  }

  return {
    buildIds,
    stats: calcStats(latencies),
    opsSec: Number((iterations / (calcStats(latencies).mean * iterations / 1000)).toFixed(2))
  };
}

async function benchmarkStatusUpdates(buildIds) {
  const runningLatencies = [];
  const successLatencies = [];

  for (const buildId of buildIds) {
    const t0 = performance.now();
    await pool.query(
      "UPDATE builds SET status = 'RUNNING', started_at = NOW() WHERE id = $1",
      [buildId]
    );
    runningLatencies.push(performance.now() - t0);

    const t1 = performance.now();
    await pool.query(
      "UPDATE builds SET status = 'SUCCESS', finished_at = NOW(), completed_at = NOW() WHERE id = $1",
      [buildId]
    );
    successLatencies.push(performance.now() - t1);
  }

  return {
    runningStats: calcStats(runningLatencies),
    successStats: calcStats(successLatencies)
  };
}

async function benchmarkLogSnapshotUpsert(buildIds) {
  const insertLatencies = [];
  const updateLatencies = [];

  const sampleLog = "Stage [SETUP] completed.\nStage [TEST] passed.\nStage [BUILD] finished.\n";
  const updatedLog = sampleLog + "Stage [DEPLOY] completed successfully.\n";

  for (const buildId of buildIds) {
    // 1. Initial Insert (like workerHelpers saveLogs first call)
    const t0 = performance.now();
    await pool.query(
      "INSERT INTO build_logs (build_id, log_message) VALUES ($1, $2)",
      [buildId, sampleLog]
    );
    insertLatencies.push(performance.now() - t0);

    // 2. Subsequent Update (like workerHelpers saveLogs 1000ms periodic flush)
    const t1 = performance.now();
    await pool.query(
      "UPDATE build_logs SET log_message = $1 WHERE build_id = $2",
      [updatedLog, buildId]
    );
    updateLatencies.push(performance.now() - t1);
  }

  return {
    logInsertStats: calcStats(insertLatencies),
    logUpdateStats: calcStats(updateLatencies)
  };
}

async function benchmarkQueryRetrieval(repoId, iterations = 200) {
  const latencies = [];

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await pool.query(
      `SELECT b.id, b.status, b.commit_hash, b.created_at, b.started_at, b.finished_at, r.name as repo_name
       FROM builds b
       JOIN repositories r ON b.repository_id = r.id
       WHERE b.repository_id = $1
       ORDER BY b.created_at DESC LIMIT 50`,
      [repoId]
    );
    latencies.push(performance.now() - t0);
  }

  return calcStats(latencies);
}

async function warmupPool() {
  console.log('Warming up PostgreSQL connection pool to max allocation (25 connections)...');
  const clients = [];
  try {
    for (let i = 0; i < 25; i++) {
      clients.push(await pool.connect());
    }
    // Execute a simple check on each
    await Promise.all(clients.map(c => c.query('SELECT 1')));
  } finally {
    for (const c of clients) c.release();
  }
  console.log(`Pool warmup complete. Total: ${pool.totalCount}, Idle: ${pool.idleCount}, Waiting: ${pool.waitingCount}`);
}

async function benchmarkConnectionPoolSaturation(repoId, concurrencyLevels = [10, 25, 50, 100], trials = 5) {
  await warmupPool();

  const poolResults = {};

  for (const concurrency of concurrencyLevels) {
    const allAcquireTimes = [];
    const allQueryTimes = [];
    const allBatchTimes = [];
    const maxWaitingCounts = [];

    for (let t = 0; t < trials; t++) {
      let maxWaitingThisTrial = 0;
      const tStart = performance.now();

      const tasks = Array.from({ length: concurrency }, async (_, idx) => {
        if (pool.waitingCount > maxWaitingThisTrial) maxWaitingThisTrial = pool.waitingCount;

        const tAcquire0 = performance.now();
        const client = await pool.connect();
        const tAcquire1 = performance.now();
        allAcquireTimes.push(tAcquire1 - tAcquire0);

        try {
          const tQuery0 = performance.now();
          await client.query(
            "INSERT INTO builds (repository_id, commit_hash, status) VALUES ($1, $2, 'PENDING') RETURNING id",
            [repoId, `burst-${concurrency}-t${t}-${idx}`]
          );
          const tQuery1 = performance.now();
          allQueryTimes.push(tQuery1 - tQuery0);
        } finally {
          client.release();
        }
      });

      await Promise.all(tasks);
      const batchTime = performance.now() - tStart;
      allBatchTimes.push(batchTime);
      maxWaitingCounts.push(maxWaitingThisTrial);
    }

    const batchStats = calcStats(allBatchTimes);
    const acquireStats = calcStats(allAcquireTimes);
    const queryStats = calcStats(allQueryTimes);
    const throughputOpsSec = Number((concurrency / (batchStats.mean / 1000)).toFixed(2));

    poolResults[`Concurrency_${concurrency}`] = {
      concurrency,
      trials,
      totalObservations: allAcquireTimes.length,
      batchDurationStatsMs: batchStats,
      throughputOpsSec,
      acquireLatencyStatsMs: acquireStats,
      queryExecutionStatsMs: queryStats,
      maxPoolQueueWaitingObserved: Math.max(...maxWaitingCounts)
    };
  }

  return poolResults;
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI DATABASE PERSISTENCE BENCHMARKS');
  console.log('================================================================');

  let repoId = null;

  try {
    // 1. Setup isolated repo
    repoId = await setupBenchmarkRepo();
    console.log(`Created isolated benchmark repository (ID: ${repoId})`);

    // 2. Build creation
    console.log('\n--- 1. Build Insertion Latency (200 records) ---');
    const creationResult = await benchmarkBuildCreation(repoId, 200);
    console.log(`Insertion Median: ${creationResult.stats.median} ms, p95: ${creationResult.stats.p95} ms | Throughput: ${creationResult.opsSec} ops/sec`);

    // 3. Status updates
    console.log('\n--- 2. Build Status Transitions (RUNNING & SUCCESS) ---');
    const updateResult = await benchmarkStatusUpdates(creationResult.buildIds);
    console.log(`Update to RUNNING: Median = ${updateResult.runningStats.median} ms, p95 = ${updateResult.runningStats.p95} ms`);
    console.log(`Update to SUCCESS: Median = ${updateResult.successStats.median} ms, p95 = ${updateResult.successStats.p95} ms`);

    // 4. Log snapshot persistence
    console.log('\n--- 3. Build Log Snapshot Persistence (Upsert) ---');
    const logResult = await benchmarkLogSnapshotUpsert(creationResult.buildIds);
    console.log(`Log Initial Insert: Median = ${logResult.logInsertStats.median} ms, p95 = ${logResult.logInsertStats.p95} ms`);
    console.log(`Log Periodic Update: Median = ${logResult.logUpdateStats.median} ms, p95 = ${logResult.logUpdateStats.p95} ms`);

    // 5. Query retrieval
    console.log('\n--- 4. Query Retrieval Latency ---');
    const queryStats = await benchmarkQueryRetrieval(repoId, 200);
    console.log(`Build List Query: Median = ${queryStats.median} ms, p95 = ${queryStats.p95} ms, p99 = ${queryStats.p99} ms`);

    printStatsTable('Database Persistence Operations Latency (ms)', {
      'Build Creation (INSERT)': creationResult.stats,
      'Status -> RUNNING': updateResult.runningStats,
      'Status -> SUCCESS': updateResult.successStats,
      'Log Snapshot Insert': logResult.logInsertStats,
      'Log Snapshot Update': logResult.logUpdateStats,
      'Query Retrieval (SELECT)': queryStats
    });

    // 6. Pool saturation stress test
    console.log('\n--- 5. Connection Pool Concurrency Saturation (Pool Max = 25, 5 Trials per Concurrency) ---');
    const poolStress = await benchmarkConnectionPoolSaturation(repoId, [10, 25, 50, 100], 5);
    for (const [k, v] of Object.entries(poolStress)) {
      console.log(`  ${k} (Burst = ${v.concurrency}, ${v.trials} trials, ${v.totalObservations} obs):`);
      console.log(`    Throughput: ${v.throughputOpsSec} ops/sec | Batch Duration Median: ${v.batchDurationStatsMs.median} ms`);
      console.log(`    Acquire Wait: Median = ${v.acquireLatencyStatsMs.median} ms, p95 = ${v.acquireLatencyStatsMs.p95} ms, Max = ${v.acquireLatencyStatsMs.max} ms | Max Pool Queue Waiting: ${v.maxPoolQueueWaitingObserved}`);
      console.log(`    Query Exec:   Median = ${v.queryExecutionStatsMs.median} ms, p95 = ${v.queryExecutionStatsMs.p95} ms`);
    }

    const results = {
      creation: creationResult.stats,
      statusRunning: updateResult.runningStats,
      statusSuccess: updateResult.successStats,
      logInsert: logResult.logInsertStats,
      logUpdate: logResult.logUpdateStats,
      queryRetrieval: queryStats,
      poolStress
    };

    saveResultsJson('07_database_bench', results);
    saveResultsCsv('07_database_bench', [
      'Operation',
      'MedianMs',
      'P95Ms',
      'P99Ms',
      'MeanMs',
      'StdDevMs'
    ], [
      ['Build Creation (INSERT)', creationResult.stats.median, creationResult.stats.p95, creationResult.stats.p99, creationResult.stats.mean, creationResult.stats.stdDev],
      ['Status Transition RUNNING', updateResult.runningStats.median, updateResult.runningStats.p95, updateResult.runningStats.p99, updateResult.runningStats.mean, updateResult.runningStats.stdDev],
      ['Status Transition SUCCESS', updateResult.successStats.median, updateResult.successStats.p95, updateResult.successStats.p99, updateResult.successStats.mean, updateResult.successStats.stdDev],
      ['Log Snapshot Insert', logResult.logInsertStats.median, logResult.logInsertStats.p95, logResult.logInsertStats.p99, logResult.logInsertStats.mean, logResult.logInsertStats.stdDev],
      ['Log Snapshot Update', logResult.logUpdateStats.median, logResult.logUpdateStats.p95, logResult.logUpdateStats.p99, logResult.logUpdateStats.mean, logResult.logUpdateStats.stdDev],
      ['Query Retrieval (SELECT)', queryStats.median, queryStats.p95, queryStats.p99, queryStats.mean, queryStats.stdDev]
    ]);

  } finally {
    console.log('\nCleaning up isolated benchmark records...');
    await cleanupBenchmarkData(repoId);
    await pool.end();
    console.log('Database cleanup completed.');
  }

  console.log('\nDatabase benchmark completed successfully.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('Database benchmark failed:', err);
    process.exit(1);
  });
}

module.exports = { benchmarkBuildCreation, benchmarkStatusUpdates, benchmarkConnectionPoolSaturation };
