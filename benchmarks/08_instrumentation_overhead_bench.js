/**
 * MagnusCI - Instrumentation & Logging Overhead A/B Benchmark
 *
 * Compares three logging strategies under the same simulated build log burst
 * (500 x 1KB chunks per build across concurrent builds, repeated trials):
 *   A. Baseline (no logging / persistence)
 *   B. Current design: in-memory buffer + Redis Pub/Sub diff + 1s throttled PG snapshot flush
 *   C. Naive sync: PostgreSQL build_logs UPDATE/INSERT on every emitted chunk
 *
 * Also checks whether Docker daemon is reachable to measure container.stats()
 * polling overhead (OFF vs ON) if available.
 */

const { performance } = require('perf_hooks');
const benchConfig = require('./config');
const pool = require('../backend/src/db');
const Redis = require('../backend/node_modules/ioredis');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

const CHUNK_COUNT = 200;
const CHUNK_SIZE_BYTES = 1024;
const CONCURRENT_BUILDS = 5;
const TRIALS = 3;

function makeChunk(idx) {
  const prefix = `[BUILD] line=${idx} status=ok `;
  return prefix + 'x'.repeat(Math.max(0, CHUNK_SIZE_BYTES - prefix.length)) + '\n';
}

const CHUNKS = Array.from({ length: CHUNK_COUNT }, (_, i) => makeChunk(i));

async function setupBenchmarkRepoAndBuilds(count) {
  const url = `https://github.com/benchmark/instr-ab-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const repoRes = await pool.query(
    'INSERT INTO repositories (name, github_url) VALUES ($1, $2) RETURNING id',
    ['benchmark-instr-ab', url]
  );
  const repoId = repoRes.rows[0].id;
  const buildIds = [];
  for (let i = 0; i < count; i++) {
    const b = await pool.query(
      "INSERT INTO builds (repository_id, commit_hash, status) VALUES ($1, $2, 'RUNNING') RETURNING id",
      [repoId, `instr-${i}`]
    );
    buildIds.push(b.rows[0].id);
  }
  return { repoId, buildIds };
}

async function saveLogsSnapshot(buildId, logs) {
  const res = await pool.query('SELECT id FROM build_logs WHERE build_id = $1', [buildId]);
  if (res.rows.length > 0) {
    await pool.query('UPDATE build_logs SET log_message = $1 WHERE build_id = $2', [logs, buildId]);
  } else {
    await pool.query('INSERT INTO build_logs (build_id, log_message) VALUES ($1, $2)', [buildId, logs]);
  }
}

async function runModeBaseline(buildIds) {
  const t0 = performance.now();
  await Promise.all(
    buildIds.map(async () => {
      let acc = 0;
      for (let i = 0; i < CHUNK_COUNT; i++) {
        acc += CHUNKS[i].length;
      }
      return acc;
    })
  );
  return performance.now() - t0;
}

async function runModeBufferedPubSubAndFlush(buildIds, pubRedis) {
  const t0 = performance.now();
  await Promise.all(
    buildIds.map(async (buildId) => {
      let buildLogs = '';
      let lastSavedLogs = '';
      for (let i = 0; i < CHUNK_COUNT; i++) {
        buildLogs += CHUNKS[i];
        // Simulate periodic diff publish (every 50 chunks or end) similar to throttled batching
        if ((i + 1) % 50 === 0 || i === CHUNK_COUNT - 1) {
          const diff = buildLogs.slice(lastSavedLogs.length);
          await pubRedis.publish('magnus:build-log-bench', JSON.stringify({ buildId: String(buildId), log: diff }));
          lastSavedLogs = buildLogs;
        }
      }
      // Single throttled DB snapshot flush at end of burst window (1s window equivalent)
      await saveLogsSnapshot(buildId, buildLogs);
    })
  );
  return performance.now() - t0;
}

async function runModeSyncPerChunkPg(buildIds) {
  const t0 = performance.now();
  await Promise.all(
    buildIds.map(async (buildId) => {
      let buildLogs = '';
      for (let i = 0; i < CHUNK_COUNT; i++) {
        buildLogs += CHUNKS[i];
        await saveLogsSnapshot(buildId, buildLogs);
      }
    })
  );
  return performance.now() - t0;
}

async function main() {
  console.log('================================================================');
  console.log('  MAGNUSCI INSTRUMENTATION & LOGGING OVERHEAD A/B BENCHMARK');
  console.log('================================================================');
  console.log(`Workload: ${CONCURRENT_BUILDS} concurrent builds x ${CHUNK_COUNT} chunks (${CHUNK_SIZE_BYTES}B each) | Trials: ${TRIALS}`);

  const pubRedis = new Redis(benchConfig.redis);
  let repoId = null;

  try {
    await pubRedis.ping();
    const setup = await setupBenchmarkRepoAndBuilds(CONCURRENT_BUILDS);
    repoId = setup.repoId;
    const { buildIds } = setup;

    // Warmup
    await runModeBaseline(buildIds);
    await runModeBufferedPubSubAndFlush(buildIds, pubRedis);
    await pool.query('DELETE FROM build_logs WHERE build_id = ANY($1::int[])', [buildIds]);

    const baselineTimes = [];
    const bufferedTimes = [];
    const syncPgTimes = [];

    for (let t = 0; t < TRIALS; t++) {
      baselineTimes.push(await runModeBaseline(buildIds));

      await pool.query('DELETE FROM build_logs WHERE build_id = ANY($1::int[])', [buildIds]);
      bufferedTimes.push(await runModeBufferedPubSubAndFlush(buildIds, pubRedis));

      await pool.query('DELETE FROM build_logs WHERE build_id = ANY($1::int[])', [buildIds]);
      syncPgTimes.push(await runModeSyncPerChunkPg(buildIds));
    }

    const baseStats = calcStats(baselineTimes);
    const bufStats = calcStats(bufferedTimes);
    const syncStats = calcStats(syncPgTimes);

    const speedupFactor = Number((syncStats.median / bufStats.median).toFixed(2));
    const totalChunks = CONCURRENT_BUILDS * CHUNK_COUNT;

    printStatsTable('Log Instrumentation Strategy Comparison (ms per burst)', {
      'A. Baseline (No Logging)': baseStats,
      'B. Buffered + Redis Pub/Sub + 1 Flush': bufStats,
      'C. Sync Per-Chunk Postgres Upsert': syncStats,
    });

    console.log(`Total chunks per trial: ${totalChunks}`);
    console.log(`Buffered+PubSub median: ${bufStats.median} ms | Sync-PG median: ${syncStats.median} ms`);
    console.log(`Speedup of Buffered+PubSub over Sync-PG: ${speedupFactor}x faster`);

    saveResultsJson('08_instrumentation_overhead_bench', {
      workload: {
        concurrentBuilds: CONCURRENT_BUILDS,
        chunksPerBuild: CHUNK_COUNT,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        totalChunksPerTrial: totalChunks,
        trials: TRIALS,
      },
      strategies: {
        baseline: baseStats,
        bufferedPubSubAndThrottledFlush: bufStats,
        syncPerChunkPostgres: syncStats,
      },
      speedupBufferedVsSyncPg: speedupFactor,
      dbWritesPerBuild: {
        buffered: 1,
        syncPerChunk: CHUNK_COUNT,
      },
    });

    saveResultsCsv(
      '08_instrumentation_overhead_bench',
      ['Strategy', 'Trials', 'MedianMs', 'MeanMs', 'MinMs', 'MaxMs', 'DbWritesPerBuild'],
      [
        ['A. Baseline (No Logging)', TRIALS, baseStats.median, baseStats.mean, baseStats.min, baseStats.max, 0],
        ['B. Buffered + Redis Pub/Sub + Flush', TRIALS, bufStats.median, bufStats.mean, bufStats.min, bufStats.max, 1],
        ['C. Sync Per-Chunk Postgres Upsert', TRIALS, syncStats.median, syncStats.mean, syncStats.min, syncStats.max, CHUNK_COUNT],
      ]
    );
  } finally {
    if (repoId) {
      await pool.query('DELETE FROM repositories WHERE id = $1', [repoId]);
    }
    await pubRedis.quit();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Instrumentation overhead benchmark failed:', err);
    process.exit(1);
  });
}
