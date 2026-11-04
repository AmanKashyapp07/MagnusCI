const { Pool } = require("pg");
const config = require("./config/env");

const pool = new Pool({
  user: config.POSTGRES_USER,
  host: config.POSTGRES_HOST,
  database: config.POSTGRES_DB,
  password: config.POSTGRES_PASSWORD,
  port: config.POSTGRES_PORT,
  max: 25,                       // Max pool clients for high throughput
  idleTimeoutMillis: 30000,      // Evict idle connections after 30s
  connectionTimeoutMillis: 2000, // Fail fast within 2s on pool exhaustion
  statement_timeout: 10000       // Query timeout safeguard (10s)
});

module.exports = pool;