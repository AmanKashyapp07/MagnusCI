const { spawn } = require('child_process');

const STAGE_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Factory creating a container stage executor bound to injected Docker client & logger deps.
 * Falls back cleanly to isolated local child processes when Docker is unavailable or disabled.
 */
function createContainerRunner({ docker, config, logWorker, logEngine, logError, styles }) {
  const dockerEnabled = config.ENABLE_DOCKER !== undefined ? Boolean(config.ENABLE_DOCKER) : !config.DEMO_LIGHT;
  let isDockerAvailable = null;
  const trackedContainers = new Set();

  const checkDockerDaemon = async () => {
    if (!dockerEnabled) {
      if (isDockerAvailable === null) {
        logWorker('DEMO_LIGHT active (ENABLE_DOCKER=false); using local sandbox runner.');
      }
      isDockerAvailable = false;
      return false;
    }
    if (isDockerAvailable !== null) return isDockerAvailable;
    try {
      await docker.ping();
      isDockerAvailable = true;
      logWorker('Connected to Docker Engine daemon.');
    } catch {
      isDockerAvailable = false;
      logWorker('Docker daemon unreachable; using local sandbox runner fallback.');
    }
    return isDockerAvailable;
  };

  const executeLocalStage = ({ stageName, runCommand, workspacePath, onLog, signal }) => {
    logWorker(`Executing stage '${stageName}' via local execution sandbox in ${workspacePath}...`);
    onLog(logEngine(`Executing stage '${styles.cyan}${stageName}${styles.reset}' in isolated process workspace...\n`));
    onLog(logEngine(`Running command: ${styles.yellow}${runCommand}${styles.reset}\n`));

    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve({ success: false, exitCode: 130, container: null });
        return;
      }

      const child = spawn('/bin/sh', ['-c', runCommand], {
        cwd: workspacePath,
        env: {
          ...process.env,
          CI: 'true',
          MAGNUS_CI: 'true',
          CONTINUOUS_INTEGRATION: 'true',
        },
      });

      const onAbort = () => {
        try { child.kill('SIGTERM'); } catch {}
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout.on('data', (chunk) => onLog(`[${stageName.toUpperCase()}] ${chunk.toString('utf8')}`));
      child.stderr.on('data', (chunk) => onLog(`[${stageName.toUpperCase()}] ${chunk.toString('utf8')}`));
      child.on('close', (code) => {
        signal?.removeEventListener('abort', onAbort);
        resolve({ success: code === 0, exitCode: code || 0, container: null });
      });
      child.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        onLog(logError(`Error executing local stage '${stageName}': ${err.message}\n`));
        resolve({ success: false, exitCode: 1, container: null });
      });
    });
  };

  const executeStageContainer = async ({ stageName, stageConfig, workspacePath, binds, onLog, signal }) => {
    const imageName = stageConfig.image || 'node:20-alpine';
    const runCommand = stageConfig.run || 'echo "No command specified"';

    const hasDocker = await checkDockerDaemon();
    if (!hasDocker) {
      return executeLocalStage({ stageName, runCommand, workspacePath, onLog, signal });
    }

    let container = null;
    try {
      let wasPulled = false;
      try {
        await docker.getImage(imageName).inspect();
      } catch {
        logWorker(`Pulling container image '${imageName}' for stage '${stageName}'...`);
        onLog(logEngine(`Pulling container image '${styles.cyan}${imageName}${styles.reset}' for stage '${stageName}'...\n`));
        await new Promise((resolve, reject) => {
          docker.pull(imageName, (err, stream) => {
            if (err) return reject(err);
            docker.modem.followProgress(stream, (onFinishedErr) => {
              if (onFinishedErr) return reject(onFinishedErr);
              resolve();
            });
          });
        });
        wasPulled = true;
      }

      if (!wasPulled) {
        logWorker(`Using local cached image '${imageName}' for stage '${stageName}'.`);
      }

      onLog(logEngine(`Spawning isolated sandbox container for stage '${styles.cyan}${stageName}${styles.reset}'...\n`));

      container = await docker.createContainer({
        Image: imageName,
        Cmd: ['/bin/sh', '-c', runCommand],
        WorkingDir: '/workspace',
        Env: ['CI=true', 'MAGNUS_CI=true', 'CONTINUOUS_INTEGRATION=true'],
        HostConfig: {
          Binds: binds,
          Memory: 2 * 1024 * 1024 * 1024, // 2GB memory limit
          CpuQuota: 100000,
          CpuPeriod: 100000, // 1 CPU Core limit
          PidsLimit: 512,
          SecurityOpt: ['no-new-privileges:true'],
        },
        Tty: true,
      });

      trackedContainers.add(container);
      await container.start();

      const logStream = await container.logs({ follow: true, stdout: true, stderr: true });
      logStream.on('data', (chunk) => {
        onLog(`[${stageName.toUpperCase()}] ${chunk.toString('utf8')}`);
      });

      let timeoutId = null;
      const waitPromise = container.wait();
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(`Stage '${stageName}' timed out after 300s`));
        }, STAGE_TIMEOUT_MS);
      });

      const onAbort = async () => {
        try { await container.remove({ force: true }); } catch {}
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      let exitCode = 1;
      let timedOut = false;
      try {
        const waitResult = await Promise.race([waitPromise, timeoutPromise]);
        exitCode = waitResult.StatusCode;
      } catch {
        timedOut = true;
        onLog(logEngine(`${styles.red}Stage '${stageName}' exceeded 300s timeout ceiling. Force removing container.${styles.reset}\n`));
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onAbort);
      }

      try {
        await container.remove({ force: true });
      } catch {}
      trackedContainers.delete(container);

      return { success: !timedOut && exitCode === 0, exitCode: timedOut ? 124 : exitCode, container: null };
    } catch (err) {
      if (container) {
        trackedContainers.delete(container);
        await container.remove({ force: true }).catch(() => {});
      }
      onLog(logError(`Error executing stage container '${stageName}': ${err.message}\n`));
      return { success: false, exitCode: 1, container: null };
    }
  };

  const cleanupActiveContainers = async () => {
    const removals = Array.from(trackedContainers).map((c) => c.remove({ force: true }).catch(() => {}));
    trackedContainers.clear();
    await Promise.all(removals);
  };

  return {
    checkDockerDaemon,
    executeStageContainer,
    cleanupActiveContainers,
  };
}

module.exports = { createContainerRunner };
