const buildQueue = require('../queue');
const repoService = require('../services/repoService');
const webhookRepository = require('../repositories/webhookRepository');
const { createDemoWorkspace } = require('../services/demoWorkspace');

class WebhooksController {
  async handleGithubWebhook(req, res, next) {
    const eventType = req.headers['x-github-event'];
    const payload = req.body;

    if (eventType !== 'push') {
      return res.status(200).json({ message: `Webhook received. Ignored event type: ${eventType}` });
    }

    try {
      const repository = payload.repository;
      const commitHash = payload.after;

      if (!repository || !repository.clone_url) {
        return res.status(400).json({ error: 'Missing repository information in payload' });
      }

      const repoName = repository.name;
      const owner = repository.owner?.login || repository.owner?.name || 'user';
      const normalizedUrl = repoService.normalizeUrl(repository.clone_url);

      let repoId;
      const existingRepoId = await webhookRepository.findRepositoryIdByGithubUrl(normalizedUrl);

      if (existingRepoId) {
        repoId = existingRepoId;
      } else {
        const repositoryRecord = await webhookRepository.createRepository(repoName, normalizedUrl);
        repoId = repositoryRecord.id;
      }

      await webhookRepository.createWebhookEvent(repoId, eventType, payload);

      const build = await webhookRepository.createPendingBuild(repoId, commitHash);

      const buildId = build.id;
      const branchName = (payload.ref && payload.ref.startsWith('refs/heads/'))
        ? payload.ref.replace('refs/heads/', '')
        : 'main';

      const overrideWorkspacePath = normalizedUrl === 'https://github.com/local/magnus-ci-demo'
        ? await createDemoWorkspace()
        : undefined;

      await buildQueue.add('run-build', {
        buildId,
        repoId,
        repositoryId: repoId,
        repoUrl: normalizedUrl,
        githubUrl: normalizedUrl,
        commitHash,
        branchName,
        repoName,
        owner,
        overrideWorkspacePath
      });

      res.status(202).json({
        message: 'Build triggered successfully',
        buildId,
        status: 'PENDING'
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new WebhooksController();
