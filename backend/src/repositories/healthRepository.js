const pool = require('../db');
const buildQueue = require('../queue');

class HealthRepository {
  async getDatabaseTime() {
    const result = await pool.query('SELECT NOW()');
    return result.rows[0].now;
  }

  async pingRedis(timeoutMs = 1500) {
    let timer;
    try {
      const pingPromise = (async () => {
        const client = await buildQueue.client;
        const reply = await client.ping();
        return reply === 'PONG';
      })();
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis ping timeout')), timeoutMs);
      });
      return await Promise.race([pingPromise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = new HealthRepository();
