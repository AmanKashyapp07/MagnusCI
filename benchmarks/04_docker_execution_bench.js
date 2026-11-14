/**
 * MagnusCI - Component D: Docker Stage Execution Benchmark
 * 
 * Inspects real container sandbox lifecycle using dockerode:
 * - Container creation time (createContainer)
 * - Container startup time (container.start)
 * - Container execution time (running inside sandbox)
 * - Container wait time (container.wait)
 * - Container cleanup time (container.remove)
 * - Total container overhead
 * - Concurrent container scaling (1, 2, 4 parallel containers)
 * - Separate experimental baseline: Host-shell process spawn fallback (child_process.spawn)
 * 
 * NOTE: Host-shell execution is strictly an isolated performance comparison baseline.
 * It provides NO container isolation, filesystem sandboxing, or cgroup resource limits.
 */

const Docker = require('dockerode');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { performance } = require('perf_hooks');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

// Locate Docker socket
function getDockerSocket() {
  if (process.env.DOCKER_SOCKET) return process.env.DOCKER_SOCKET;
  if (fs.existsSync('/var/run/docker.sock')) return '/var/run/docker.sock';
  const homeSock = path.join(process.env.HOME || '', '.docker/run/docker.sock');
  if (fs.existsSync(homeSock)) return homeSock;
  return '/var/run/docker.sock';
}

const docker = new Docker({ socketPath: getDockerSocket() });

async function executeDockerStageLifecycle({
  image = 'node:20-alpine',
  cmd = 'echo "MagnusCI container benchmark" && node -v'
} = {}) {
  // Create an isolated ephemeral workspace for the benchmark
  const benchWorkspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'magnus-bench-ws-'));
  const binds = [`${benchWorkspace}:/workspace`];

  let container = null;
  try {
    // 1. Create Container
    const tCreateStart = performance.now();
    container = await docker.createContainer({
      Image: image,
      Cmd: ['/bin/sh', '-c', cmd],
      WorkingDir: '/workspace',
      Env: ['CI=true', 'MAGNUS_CI=true', 'CONTINUOUS_INTEGRATION=true'],
      HostConfig: {
        Binds: binds,
        Memory: 2 * 1024 * 1024 * 1024, // 2GB memory limit (cgroups v2)
        CpuQuota: 100000,
        CpuPeriod: 100000 // 1 CPU Core limit
      },
      Tty: false
    });
    const tCreateEnd = performance.now();

    // 2. Start Container
    const tStartStart = performance.now();
    await container.start();
    const tStartEnd = performance.now();

    // 3. Wait for Exit
    const tWaitStart = performance.now();
    const waitResult = await container.wait();
    const tWaitEnd = performance.now();

    // 4. Remove / Teardown Container
    const tCleanupStart = performance.now();
    await container.remove({ force: true });
    container = null;
    const tCleanupEnd = performance.now();

    const createMs = tCreateEnd - tCreateStart;
    const startMs = tStartEnd - tStartStart;
    const waitMs = tWaitEnd - tWaitStart;
    const cleanupMs = tCleanupEnd - tCleanupStart;
    const totalLifecycleMs = tCleanupEnd - tCreateStart;
    const orchestrationOverheadMs = createMs + startMs + cleanupMs;

    return {
      statusCode: waitResult.StatusCode,
      createMs,
      startMs,
      waitMs,
      cleanupMs,
      orchestrationOverheadMs,
      totalLifecycleMs
    };
  } finally {
    if (container) {
      try { await container.remove({ force: true }); } catch {}
    }
    try {
      await fs.promises.rm(benchWorkspace, { recursive: true, force: true });
    } catch {}
  }
}

async function testTimeoutEnforcement() {
  const benchWorkspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'magnus-timeout-ws-'));
  const binds = [`${benchWorkspace}:/workspace`];
  let container = null;

  try {
    const t0 = performance.now();
    container = await docker.createContainer({
      Image: 'alpine:latest',
      Cmd: ['/bin/sh', '-c', 'sleep 10'],
      WorkingDir: '/workspace',
      HostConfig: { Binds: binds }
    });

    await container.start();

    // Enforce a strict 500ms timeout ceiling
    const TIMEOUT_LIMIT_MS = 500;
    const waitPromise = container.wait();
    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Stage timed out')), TIMEOUT_LIMIT_MS));

    let timedOut = false;
    try {
      await Promise.race([waitPromise, timeoutPromise]);
    } catch (e) {
      timedOut = true;
      await container.kill().catch(() => {});
    }

    const tCleanup0 = performance.now();
    await container.remove({ force: true });
    container = null;
    const tCleanup1 = performance.now();

    const elapsed = performance.now() - t0;

    return {
      timedOut,
      totalElapsedMs: Number(elapsed.toFixed(2)),
      cleanupAfterTimeoutMs: Number((tCleanup1 - tCleanup0).toFixed(2))
    };
  } finally {
    if (container) {
      try { await container.remove({ force: true }); } catch {}
    }
    try {
      await fs.promises.rm(benchWorkspace, { recursive: true, force: true });
    } catch {}
  }
}

async function executeHostShellStageLifecycle({
  cmd = 'echo "MagnusCI host benchmark" && node -v',
  workspaceDir = os.tmpdir()
}) {
  const t0 = performance.now();
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', cmd], {
      cwd: workspaceDir,
      env: {
        ...process.env,
        CI: 'true',
        MAGNUS_CI: 'true'
      }
    });

    child.on('close', (code) => {
      const elapsed = performance.now() - t0;
      resolve({
        statusCode: code || 0,
        totalLifecycleMs: elapsed
      });
    });

    child.on('error', () => {
      const elapsed = performance.now() - t0;
      resolve({
        statusCode: 1,
        totalLifecycleMs: elapsed
      });
    });
  });
}

async function benchmarkConcurrentContainers(concurrency = 2, iterations = 3) {
  const batchDurations = [];
  for (let it = 0; it < iterations; it++) {
    const t0 = performance.now();
    const tasks = [];
    for (let c = 0; c < concurrency; c++) {
      tasks.push(executeDockerStageLifecycle({
        image: 'alpine:latest',
        cmd: 'sleep 0.1 && echo "concurrent container test"'
      }));
    }
    await Promise.all(tasks);
    batchDurations.push(performance.now() - t0);
  }
  return calcStats(batchDurations);
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI DOCKER STAGE EXECUTION BENCHMARKS');
  console.log('================================================================');

  // Verify Docker Daemon connection
  try {
    await docker.ping();
    console.log('Connected to Docker Engine daemon successfully.');
  } catch (e) {
    console.error('Cannot connect to Docker daemon:', e.message);
    process.exit(1);
  }

  const ITERATIONS = 10;
  const createTimes = [];
  const startTimes = [];
  const execTimes = [];
  const cleanupTimes = [];
  const overheadTimes = [];
  const totalTimes = [];

  console.log(`\nExecuting ${ITERATIONS} container lifecycle runs on 'node:20-alpine'...`);
  for (let i = 0; i < ITERATIONS; i++) {
    const metrics = await executeDockerStageLifecycle({
      image: 'node:20-alpine',
      cmd: 'node -e "const x = 2 + 2; console.log(x);"'
    });
    createTimes.push(metrics.createMs);
    startTimes.push(metrics.startMs);
    execTimes.push(metrics.waitMs);
    cleanupTimes.push(metrics.cleanupMs);
    overheadTimes.push(metrics.orchestrationOverheadMs);
    totalTimes.push(metrics.totalLifecycleMs);
    process.stdout.write('.');
  }
  console.log('\nContainer lifecycle benchmark finished.');

  const createStats = calcStats(createTimes);
  const startStats = calcStats(startTimes);
  const execStats = calcStats(execTimes);
  const cleanupStats = calcStats(cleanupTimes);
  const overheadStats = calcStats(overheadTimes);
  const totalStats = calcStats(totalTimes);

  printStatsTable('Docker Stage Container Lifecycle Breakdown (ms)', {
    '1. Container Creation': createStats,
    '2. Container Start': startStats,
    '3. Stage Exec (Wait)': execStats,
    '4. Container Cleanup': cleanupStats,
    'Total Container Overhead': overheadStats,
    'Total Full Lifecycle': totalStats
  });

  // Concurrent container scaling
  console.log('\n--- Concurrent Container Scaling (alpine:latest) ---');
  const concurrencyResults = {};
  for (const c of [1, 2, 4]) {
    console.log(`Running concurrency level ${c}...`);
    const cStats = await benchmarkConcurrentContainers(c, 5);
    concurrencyResults[`Concurrency_${c}`] = cStats;
    console.log(`  Concurrency ${c}: Median = ${cStats.median} ms, p95 = ${cStats.p95} ms`);
  }
  printStatsTable('Concurrent Container Scaling (ms)', concurrencyResults);

  // Host Shell Spawn Fallback (Experimental Comparison)
  console.log('\n--- Host-Shell Fallback Comparison (Separate Experiment) ---');
  console.log('NOTE: Host shell does NOT provide isolation, cgroup memory/CPU limits, or clean filesystem.');
  const hostTimes = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const hostRes = await executeHostShellStageLifecycle({
      cmd: 'node -e "const x = 2 + 2; console.log(x);"'
    });
    hostTimes.push(hostRes.totalLifecycleMs);
  }
  const hostStats = calcStats(hostTimes);
  printStatsTable('Host-Shell vs. Docker Comparison (ms)', {
    'Host-Shell Spawn (No Sandbox)': hostStats,
    'Docker Containerized (Isolated)': totalStats
  });

  const isolationCostMs = Number((totalStats.median - hostStats.median).toFixed(2));
  console.log(`Docker Sandbox Overhead: +${isolationCostMs} ms per stage (price of complete process & cgroup isolation).`);

  // Timeout Enforcement & Force Cleanup Test
  console.log('\n--- Timeout Enforcement & Clean Sandbox Teardown ---');
  const timeoutMetrics = await testTimeoutEnforcement();
  console.log(`  Timeout Triggered: ${timeoutMetrics.timedOut} | Elapsed: ${timeoutMetrics.totalElapsedMs} ms | Post-Timeout Container Cleanup: ${timeoutMetrics.cleanupAfterTimeoutMs} ms`);

  const results = {
    dockerStageLifecycle: {
      createStats,
      startStats,
      execStats,
      cleanupStats,
      overheadStats,
      totalStats
    },
    concurrentContainerScaling: concurrencyResults,
    timeoutEnforcement: timeoutMetrics,
    hostFallbackComparison: {
      hostShellStats: hostStats,
      dockerStats: totalStats,
      isolationCostMs
    }
  };

  saveResultsJson('04_docker_execution_bench', results);
  saveResultsCsv('04_docker_execution_bench', [
    'Component',
    'MedianMs',
    'P95Ms',
    'P99Ms',
    'MeanMs',
    'StdDevMs'
  ], [
    ['1. Create Container', createStats.median, createStats.p95, createStats.p99, createStats.mean, createStats.stdDev],
    ['2. Start Container', startStats.median, startStats.p95, startStats.p99, startStats.mean, startStats.stdDev],
    ['3. Exec & Wait', execStats.median, execStats.p95, execStats.p99, execStats.mean, execStats.stdDev],
    ['4. Remove & Cleanup', cleanupStats.median, cleanupStats.p95, cleanupStats.p99, cleanupStats.mean, cleanupStats.stdDev],
    ['Total Docker Overhead', overheadStats.median, overheadStats.p95, overheadStats.p99, overheadStats.mean, overheadStats.stdDev],
    ['Full Docker Lifecycle', totalStats.median, totalStats.p95, totalStats.p99, totalStats.mean, totalStats.stdDev],
    ['Host Shell Fallback', hostStats.median, hostStats.p95, hostStats.p99, hostStats.mean, hostStats.stdDev]
  ]);

  console.log('\nDocker benchmark completed successfully.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('Docker benchmark failed:', err);
    process.exit(1);
  });
}

module.exports = { executeDockerStageLifecycle, executeHostShellStageLifecycle };
