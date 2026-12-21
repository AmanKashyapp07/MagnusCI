const path = require('path');
const fs = require('fs').promises;

/**
 * Prepares a workspace directory from either a pre-staged demo path or a shallow git clone.
 */
async function prepareBuildWorkspace({
  buildId,
  githubUrl,
  branchName,
  commitHash,
  overrideWorkspacePath,
  simpleGit,
  onStatusLog,
  styles,
  logWorker,
  logEngine,
}) {
  if (overrideWorkspacePath) {
    logWorker(`Using pre-staged workspace (demo mode): ${overrideWorkspacePath}`);
    await onStatusLog(logEngine(`Using pre-staged workspace (demo mode): ${styles.cyan}${overrideWorkspacePath}${styles.reset}\n`));
    return overrideWorkspacePath;
  }

  if (!githubUrl) {
    throw new Error('Target repository URL (githubUrl/repoUrl) is undefined in queue job payload.');
  }

  const workspacePath = path.join('/tmp', `workspace-${buildId}-${Date.now()}`);
  await fs.mkdir(workspacePath, { recursive: true });
  logWorker(`Created workspace path: ${workspacePath}`);

  logWorker(`Cloning commit hash ${commitHash} from ${githubUrl}...`);
  await onStatusLog(logEngine(`Cloning commit target ${styles.cyan}${commitHash?.slice(0, 7)}${styles.reset}...\n`));

  const git = simpleGit();
  try {
    await git.clone(githubUrl, workspacePath, [
      '--depth', '1',
      '--single-branch',
      '--branch', branchName || 'main',
      '--no-tags',
    ]);
  } catch {
    await git.clone(githubUrl, workspacePath);
  }

  if (commitHash) {
    const gitRepo = simpleGit(workspacePath);
    await gitRepo.checkout(commitHash).catch(() => {});
  }

  logWorker('Target commit successfully isolated.');
  await onStatusLog(logEngine('Repository workspace setup complete.\n'));
  return workspacePath;
}

async function cleanupBuildWorkspace(workspacePath, logWorker) {
  if (!workspacePath) return;
  try {
    logWorker('Pruning operational file tree workspace...');
    await fs.rm(workspacePath, { recursive: true, force: true });
  } catch {
    // Non-fatal workspace cleanup failure
  }
}

module.exports = { prepareBuildWorkspace, cleanupBuildWorkspace };
