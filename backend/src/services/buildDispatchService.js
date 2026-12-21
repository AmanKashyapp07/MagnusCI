/**
 * Shared build dispatch coordinator used by both webhook and manual build triggers.
 * Creates the PENDING DB build, stages demo workspaces when applicable, enqueues the
 * BullMQ job, and marks the DB row FAILED if Redis enqueue throws so no orphaned
 * PENDING build remains stuck.
 */
async function dispatchBuild({
  repositoryId,
  githubUrl,
  commitHash,
  branchName = 'main',
  repoName,
  owner,
  buildQueue,
  webhookRepository,
  createDemoWorkspace,
}) {
  const build = await webhookRepository.createPendingBuild(repositoryId, commitHash);
  const buildId = build.id;

  const overrideWorkspacePath = githubUrl === 'https://github.com/local/magnus-ci-demo'
    ? await createDemoWorkspace()
    : undefined;

  try {
    await buildQueue.add('run-build', {
      buildId,
      repoId: repositoryId,
      repositoryId,
      repoUrl: githubUrl,
      githubUrl,
      commitHash,
      branchName,
      repoName,
      owner,
      overrideWorkspacePath,
    });
  } catch (enqueueErr) {
    if (typeof webhookRepository.markBuildFailed === 'function') {
      await webhookRepository.markBuildFailed(buildId).catch(() => {});
    }
    throw enqueueErr;
  }

  return { buildId, overrideWorkspacePath };
}

module.exports = { dispatchBuild };
