const pool = require('../db');

class WebhookRepository {
  async findRepositoryIdByGithubUrl(githubUrl) {
    const result = await pool.query('SELECT id FROM repositories WHERE github_url = $1', [githubUrl]);
    return result.rows[0]?.id || null;
  }

  async createRepository(name, githubUrl) {
    const result = await pool.query(
      'INSERT INTO repositories (name, github_url) VALUES ($1, $2) RETURNING id',
      [name, githubUrl]
    );
    return result.rows[0];
  }

  async hasDeliveryId(deliveryId) {
    if (!deliveryId) return false;
    const result = await pool.query('SELECT 1 FROM webhook_events WHERE delivery_id = $1 LIMIT 1', [deliveryId]);
    return result.rows.length > 0;
  }

  async createWebhookEvent(repositoryId, eventType, payload, deliveryId = null) {
    await pool.query(
      'INSERT INTO webhook_events (repository_id, event_type, delivery_id, payload) VALUES ($1, $2, $3, $4)',
      [repositoryId, eventType, deliveryId, JSON.stringify(payload)]
    );
  }

  async createPendingBuild(repositoryId, commitHash) {
    const result = await pool.query(
      "INSERT INTO builds (repository_id, commit_hash, status) VALUES ($1, $2, 'PENDING') RETURNING id",
      [repositoryId, commitHash]
    );
    return result.rows[0];
  }

  async markBuildFailed(buildId) {
    await pool.query(
      "UPDATE builds SET status = 'FAILED', finished_at = NOW(), completed_at = NOW() WHERE id = $1 AND status = 'PENDING'",
      [buildId]
    );
  }
}

module.exports = new WebhookRepository();
