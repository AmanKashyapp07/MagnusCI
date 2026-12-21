const pool = require('./db');
const logger = require('./utils/logger');

async function initDB() {
  const schemaQuery = `
    CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        github_id VARCHAR(100) UNIQUE NOT NULL,
        username VARCHAR(100) NOT NULL,
        avatar_url TEXT,
        access_token TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS access_token TEXT;

    CREATE TABLE IF NOT EXISTS repositories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        github_url TEXT NOT NULL UNIQUE,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS builds (
        id SERIAL PRIMARY KEY,
        repository_id INT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        commit_hash VARCHAR(100),
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        started_at TIMESTAMP,
        finished_at TIMESTAMP,
        completed_at TIMESTAMP,
        artifacts JSONB DEFAULT '[]'::jsonb,
        metrics JSONB DEFAULT '[]'::jsonb
    );
    ALTER TABLE builds ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP;
    ALTER TABLE builds ADD COLUMN IF NOT EXISTS finished_at TIMESTAMP;
    ALTER TABLE builds ADD COLUMN IF NOT EXISTS started_at TIMESTAMP;

    CREATE TABLE IF NOT EXISTS build_logs (
        id SERIAL PRIMARY KEY,
        build_id INT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
        log_message TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
        id SERIAL PRIMARY KEY,
        repository_id INT REFERENCES repositories(id) ON DELETE SET NULL,
        event_type VARCHAR(100) NOT NULL,
        delivery_id VARCHAR(128),
        payload JSONB NOT NULL,
        received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS delivery_id VARCHAR(128);

    CREATE INDEX IF NOT EXISTS idx_builds_repository_id ON builds(repository_id);
    CREATE INDEX IF NOT EXISTS idx_builds_status ON builds(status);
    CREATE INDEX IF NOT EXISTS idx_build_logs_build_id ON build_logs(build_id);
    CREATE INDEX IF NOT EXISTS idx_webhook_repository_id ON webhook_events(repository_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_delivery_id ON webhook_events(delivery_id) WHERE delivery_id IS NOT NULL;
  `;

  try {
    await pool.query(schemaQuery);
    logger.info('✅ PostgreSQL database schema verified & tables initialized (users, repositories, builds, logs)');
    await seedDemoData();
  } catch (error) {
    logger.error('❌ Failed to initialize PostgreSQL database schema:', error);
    throw error;
  }
}

async function seedDemoData() {
  // Seed only a local identity and a runnable demo repository. Build results and
  // logs are produced by actual demo runs, not invented test/telemetry records.
  try {
    const user = await pool.query(
      `INSERT INTO users (github_id, username, avatar_url, access_token)
       VALUES ('demo_interviewer', 'Interviewer / Demo User', '', 'demo_token')
       ON CONFLICT (github_id) DO UPDATE SET github_id = EXCLUDED.github_id RETURNING id`
    );
    await pool.query(
      `INSERT INTO repositories (name, github_url, user_id) VALUES ($1, $2, $3)
       ON CONFLICT (github_url) DO UPDATE SET user_id = EXCLUDED.user_id`,
      ['magnus-ci-demo', 'https://github.com/local/magnus-ci-demo', user.rows[0].id]
    );
  } catch (err) {
    logger.warn('Could not seed local demo access:', err.message);
  }
}

module.exports = initDB;
