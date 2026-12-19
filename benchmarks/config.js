const path = require('path');
const fs = require('fs');

// Load backend/.env before reading config/env.js so all benchmarks share
// the exact local Redis, PostgreSQL, and webhook settings.
const backendEnvPath = path.resolve(__dirname, '../backend/.env');
if (fs.existsSync(backendEnvPath)) {
  require('../backend/node_modules/dotenv').config({ path: backendEnvPath, quiet: true });
}

const env = require('../backend/src/config/env');

function getDockerSocket() {
  if (process.env.DOCKER_SOCKET) return process.env.DOCKER_SOCKET;
  if (fs.existsSync('/var/run/docker.sock')) return '/var/run/docker.sock';
  const homeSock = path.join(process.env.HOME || '', '.docker/run/docker.sock');
  if (fs.existsSync(homeSock)) return homeSock;
  return '/var/run/docker.sock';
}

module.exports = {
  host: env.HOST,
  port: env.PORT,
  demoLight: Boolean(env.DEMO_LIGHT),
  enableDocker: Boolean(env.ENABLE_DOCKER),
  redis: {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
  },
  postgres: {
    host: env.POSTGRES_HOST,
    port: env.POSTGRES_PORT,
    user: env.POSTGRES_USER,
    database: env.POSTGRES_DB,
    password: env.POSTGRES_PASSWORD,
  },
  docker: {
    socketPath: getDockerSocket(),
    image: process.env.BENCH_DOCKER_IMAGE || 'alpine:latest',
  },
  webhookSecret: env.GITHUB_WEBHOOK_SECRET || 'bench-fallback-secret',
};
