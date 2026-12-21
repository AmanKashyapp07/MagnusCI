const { Worker } = require('bullmq');
const Redis = require('ioredis');
const Docker = require('dockerode');
const simpleGit = require('simple-git');
const path = require('path');
const fsSync = require('fs');
const pool = require('./db');
const config = require('./config/env');
const { parseDAG, executeDAG, validatePipelineStages, hasCycle } = require('./utils/dag');
const { saveCache, restoreCache } = require('./utils/cache');
const {
  styles,
  logWorker,
  logEngine,
  logSuccess,
  logError,
  saveLogs,
  detectProjectContext,
  harvestArtifacts,
} = require('./utils/workerHelpers');
const previewService = require('./services/previewService');
const { createContainerRunner } = require('./pipeline/containerRunner');
const { prepareBuildWorkspace, cleanupBuildWorkspace } = require('./pipeline/gitWorkspace');
const { createLogStreamer } = require('./pipeline/logStreamer');

const pubRedis = new Redis({
  host: config.REDIS_HOST,
  port: config.REDIS_PORT,
  lazyConnect: false,
});

pubRedis.on('error', (err) => {
  logError('Worker Redis pub client error:', err);
});

const getDockerSocket = () => {
  if (process.env.DOCKER_SOCKET) return process.env.DOCKER_SOCKET;
  if (fsSync.existsSync('/var/run/docker.sock')) return '/var/run/docker.sock';
  const homeSock = path.join(process.env.HOME || '', '.docker/run/docker.sock');
  if (fsSync.existsSync(homeSock)) return homeSock;
  return '/var/run/docker.sock';
};

const docker = new Docker({ socketPath: getDockerSocket() });
const containerRunner = createContainerRunner({
  docker,
  config,
  logWorker,
  logEngine,
  logError,
  styles,
});
const { publishStatus, startThrottledFlusher } = createLogStreamer({
  pubRedis,
  saveLogs,
  logError,
});

const cacheEnabled = config.ENABLE_CACHE !== undefined ? Boolean(config.ENABLE_CACHE) : !config.DEMO_LIGHT;
const connection = { host: config.REDIS_HOST, port: config.REDIS_PORT };

logWorker(`Initializing Worker Queue Consumer on Redis host: ${config.REDIS_HOST}:${config.REDIS_PORT}`);

const worker = new Worker('build-queue', async (job) => {
  const buildId = job.data.buildId;
  const githubUrl = job.data.githubUrl || job.data.repoUrl;
  const commitHash = job.data.commitHash;
  const branchName = job.data.branchName || 'main';
  const repositoryId = job.data.repositoryId || job.data.repoId;
  const overrideWorkspacePath = job.data.overrideWorkspacePath || null;

  let repoName = job.data.repoName;
  if (!repoName && githubUrl) {
    const parts = githubUrl.replace(/\.git$/, '').split('/');
    repoName = parts[parts.length - 1] || 'repository';
  }

  logWorker(`Job Picked Up | Build ID: ${buildId}`);
  logWorker(`Repo: ${githubUrl} @ [${commitHash?.slice(0, 7)}]`);

  let workspacePath = null;
  let buildLogs = '';
  let stopLogFlusher = null;

  try {
    // 1. Atomic PENDING -> RUNNING claim guards against duplicate stalled redeliveries
    const claimRes = await pool.query(
      "UPDATE builds SET status = 'RUNNING', started_at = NOW() WHERE id = $1 AND status = 'PENDING' RETURNING id",
      [buildId]
    );
    if (typeof claimRes?.rowCount === 'number' && claimRes.rowCount === 0) {
      logWorker(`Build ID ${buildId} already claimed or finalized; skipping duplicate execution.`);
      return;
    }

    logWorker('Build status set to RUNNING.');
    publishStatus(buildId, 'RUNNING');

    buildLogs += logEngine(`Job #${buildId} started for repository ${repoName} (${branchName}).\n`);
    await saveLogs(buildId, buildLogs);

    // 2. Prepare workspace directory (pre-staged demo or shallow git clone)
    workspacePath = await prepareBuildWorkspace({
      buildId,
      githubUrl,
      branchName,
      commitHash,
      overrideWorkspacePath,
      simpleGit,
      onStatusLog: async (msg) => {
        buildLogs += msg;
        await saveLogs(buildId, buildLogs);
      },
      styles,
      logWorker,
      logEngine,
    });

    // 3. Detect project runtime context & optional dependency cache
    const { language, imageName: defaultImage, runCommand: defaultCmd } = await detectProjectContext(workspacePath);
    logWorker(`Detected context: Language=${language}, Image=${defaultImage}`);
    buildLogs += logEngine(`Detected context: Language=${styles.cyan}${language}${styles.reset}, Base Image=${styles.cyan}${defaultImage}${styles.reset}\n`);

    let cacheHash = null;
    if (cacheEnabled) {
      try {
        logWorker('Resolving dependency caching strategy...');
        const cacheRes = await restoreCache(workspacePath, language, repositoryId);
        cacheHash = cacheRes.hash;
        logWorker(`Cache result: ${cacheRes.message}`);
        buildLogs += logEngine(`Dependency cache: ${cacheRes.message}\n`);
        await saveLogs(buildId, buildLogs);
      } catch (cacheErr) {
        logError('Cache restoration encountered non-fatal issue:', cacheErr);
      }
    } else {
      logWorker('Dependency cache skipped (DEMO_LIGHT mode).');
      buildLogs += logEngine('Dependency cache: skipped (DEMO_LIGHT mode).\n');
      await saveLogs(buildId, buildLogs);
    }

    // 4. Parse & validate topological DAG stages
    const pipelineStages = parseDAG(workspacePath, language, defaultImage, defaultCmd);
    const stageNames = Object.keys(pipelineStages);
    logWorker(`Pipeline stages loaded: ${stageNames.join(' -> ')}`);
    buildLogs += logEngine(`Topological DAG stages parsed: ${styles.bright}${stageNames.join(' -> ')}${styles.reset}\n`);

    const validationError = validatePipelineStages(pipelineStages);
    if (validationError) throw new Error(`Pipeline validation failed: ${validationError}`);
    if (hasCycle(pipelineStages)) throw new Error('Pipeline validation failed: Cyclic dependency detected in stage graph.');

    logWorker(`Pipeline validation passed. ${stageNames.length} stage(s) ready.`);
    buildLogs += logEngine(`Pipeline validation passed. Cycle check: ${styles.green}OK${styles.reset}\n`);
    await saveLogs(buildId, buildLogs);

    // 5. Execute DAG readiness frontier with throttled 1s log streaming
    const binds = [`${workspacePath}:/workspace`];
    stopLogFlusher = startThrottledFlusher(buildId, () => buildLogs);

    const runStageFn = async (stageName, stageConfig, signal) => {
      logWorker(`Spawning sandbox container for stage: ${stageName}`);
      buildLogs += logEngine(`Spawning sandbox container for stage: ${styles.cyan}${stageName}${styles.reset}\n`);

      const { success } = await containerRunner.executeStageContainer({
        stageName,
        stageConfig,
        workspacePath,
        binds,
        signal,
        onLog: (line) => { buildLogs += line; },
      });

      if (success) {
        logSuccess(`Stage '${stageName}' executed cleanly.`);
        buildLogs += logEngine(`${styles.green}[SUCCESS] Stage '${stageName}' completed successfully.${styles.reset}\n`);
      } else {
        logError(`Stage '${stageName}' failed execution.`);
        buildLogs += logEngine(`${styles.red}[FAILED] Stage '${stageName}' failed.${styles.reset}\n`);
      }
      return success;
    };

    const stageResults = await executeDAG(pipelineStages, runStageFn);
    for (const [sName, sRes] of Object.entries(stageResults)) {
      if (sRes === 'PENDING') {
        buildLogs += logEngine(`${styles.yellow}[SKIPPED] Stage '${sName}' skipped due to upstream failure.${styles.reset}\n`);
      }
    }

    stopLogFlusher();
    stopLogFlusher = null;

    const overallSuccess = Object.values(stageResults).every(res => res === 'SUCCESS');
    buildLogs += logEngine(`DAG pipeline session finished. Exit Code: ${overallSuccess ? 0 : 1}\n`);
    await saveLogs(buildId, buildLogs);

    if (!overallSuccess) {
      throw new Error('One or more DAG pipeline stages failed.');
    }

    await pool.query(
      "UPDATE builds SET status = 'SUCCESS', finished_at = NOW(), completed_at = NOW() WHERE id = $1",
      [buildId]
    );
    logSuccess(`Build ID: ${buildId} completed with status SUCCESS.`);
    publishStatus(buildId, 'SUCCESS');

    if (cacheHash) {
      try {
        const saveRes = await saveCache(workspacePath, language, repositoryId, cacheHash);
        buildLogs += logEngine(`Cache save result: ${saveRes.message}\n`);
        await saveLogs(buildId, buildLogs);
      } catch (cacheSaveErr) {
        logError('Cache save failed non-fatally:', cacheSaveErr);
      }
    }
  } catch (err) {
    if (stopLogFlusher) stopLogFlusher();
    logError(`Build pipeline broken down at ID: ${buildId}`, err);
    buildLogs += logEngine(`${styles.red}Build pipeline broken down: ${err.message}${styles.reset}\n`);

    await pool.query(
      "UPDATE builds SET status = 'FAILED', finished_at = NOW(), completed_at = NOW() WHERE id = $1",
      [buildId]
    ).catch((dbErr) => logError('Failed to update build status in DB:', dbErr));

    publishStatus(buildId, 'FAILED');
    await saveLogs(buildId, buildLogs);
  } finally {
    if (workspacePath) {
      try {
        logWorker('Harvesting build artifacts and test coverage reports...');
        const harvestedArtifacts = await harvestArtifacts(workspacePath, buildId);
        if (harvestedArtifacts.length > 0) {
          logSuccess(`Harvested ${harvestedArtifacts.length} build artifact(s).`);
          buildLogs += logEngine('Captured ' + harvestedArtifacts.length + ' build artifact(s) successfully.\n');
          await pool.query('UPDATE builds SET artifacts = $1 WHERE id = $2', [JSON.stringify(harvestedArtifacts), buildId]);
          await saveLogs(buildId, buildLogs);
        }
      } catch (artifactErr) {
        logError('Artifact harvesting encountered error:', artifactErr);
      }

      await previewService.createPreview(buildId, workspacePath).catch((previewErr) => {
        logError('Local preview copy failed:', previewErr);
      });

      await cleanupBuildWorkspace(workspacePath, logWorker);
      logSuccess(`Job #${buildId} has fully executed and finished context routines.\n`);
    }
  }
}, { connection });

worker.on('completed', (job) => {
  logSuccess(`BullMQ Queue Worker completed Job #${job.id}`);
});

worker.on('failed', (job, err) => {
  logError(`BullMQ Queue Worker failed Job #${job?.id}:`, err);
});

// Graceful shutdown prevents orphaned stage containers or abrupt mid-log drops
let workerShuttingDown = false;
const shutdownWorker = async () => {
  if (workerShuttingDown) return;
  workerShuttingDown = true;
  try {
    if (typeof worker.close === 'function') await worker.close();
  } catch {}
  await containerRunner.cleanupActiveContainers().catch(() => {});
  try {
    if (typeof pubRedis.quit === 'function') await pubRedis.quit();
  } catch {}
  process.exit(0);
};
if (typeof process.on === 'function') {
  process.on('SIGTERM', () => { shutdownWorker().catch(() => {}); });
  process.on('SIGINT', () => { shutdownWorker().catch(() => {}); });
}

module.exports = worker;
