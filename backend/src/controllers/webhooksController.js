const buildQueue = require('../queue');
const repoService = require('../services/repoService');
const webhookRepository = require('../repositories/webhookRepository');
const { createDemoWorkspace } = require('../services/demoWorkspace');
const { dispatchBuild } = require('../services/buildDispatchService');

class WebhooksController {
  async handleGithubWebhook(req, res, next) {
    const eventType = req.headers['x-github-event'];
    const deliveryId = req.headers['x-github-delivery'] ? String(req.headers['x-github-delivery']) : null;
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

      if (deliveryId && typeof webhookRepository.hasDeliveryId === 'function') {
        const alreadyProcessed = await webhookRepository.hasDeliveryId(deliveryId);
        if (alreadyProcessed) {
          return res.status(200).json({ message: 'Duplicate webhook delivery ignored', deduplicated: true });
        }
      }

      const repoName = repository.name;
      const owner = repository.owner?.login || repository.owner?.name || 'user';
      const normalizedUrl = repoService.normalizeUrl(repository.clone_url);

      let repoId = await webhookRepository.findRepositoryIdByGithubUrl(normalizedUrl);
      if (!repoId) {
        const repositoryRecord = await webhookRepository.createRepository(repoName, normalizedUrl);
        repoId = repositoryRecord.id;
      }

      await webhookRepository.createWebhookEvent(repoId, eventType, payload, deliveryId);

      const { buildId } = await dispatchBuild({
        repositoryId: repoId,
        githubUrl: normalizedUrl,
        commitHash,
        branchName: (payload.ref && payload.ref.startsWith('refs/heads/'))
          ? payload.ref.replace('refs/heads/', '')
          : 'main',
        repoName,
        owner,
        buildQueue,
        webhookRepository,
        createDemoWorkspace,
      });

      res.status(202).json({
        message: 'Build triggered successfully',
        buildId,
        status: 'PENDING',
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new WebhooksController();
