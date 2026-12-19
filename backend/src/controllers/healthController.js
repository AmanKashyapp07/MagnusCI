const healthRepository = require('../repositories/healthRepository');
const config = require('../config/env');

class HealthController {
  async getHealth(req, res, next) {
    try {
      const databaseTime = await healthRepository.getDatabaseTime();
      res.json({
        status: 'healthy',
        database: 'connected',
        time: databaseTime,
        demoLight: Boolean(config.DEMO_LIGHT),
        features: {
          docker: Boolean(config.ENABLE_DOCKER),
          cache: Boolean(config.ENABLE_CACHE),
          githubOAuth: Boolean(config.ENABLE_GITHUB_OAUTH),
          containerTelemetry: Boolean(config.ENABLE_CONTAINER_TELEMETRY),
        },
      });
    } catch (error) {
      res.status(500).json({
        status: 'unhealthy',
        database: 'disconnected',
        error: error.message,
        demoLight: Boolean(config.DEMO_LIGHT),
      });
    }
  }
}

module.exports = new HealthController();
