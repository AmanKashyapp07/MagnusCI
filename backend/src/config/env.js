const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../../.env'), quiet: true });

const port = Number(process.env.PORT || 5001);
const dataDir = process.env.MAGNUS_DATA_DIR ? path.resolve(process.env.MAGNUS_DATA_DIR) : null;
const demoLight = process.env.DEMO_LIGHT !== 'false';
const parseFlag = (envValue, defaultValue) => {
  if (envValue === undefined || envValue === '') return defaultValue;
  return envValue === 'true';
};

// This checkout runs on the interviewer's machine. Old remote host/URL settings
// are deliberately ignored, including HOST, PUBLIC_URL and FRONTEND_URL.
const config = {
  HOST: '127.0.0.1',
  PORT: port,
  NODE_ENV: 'development',
  FRONTEND_URL: `http://localhost:${port}/ci`,
  DEMO_LIGHT: demoLight,
  ENABLE_DOCKER: parseFlag(process.env.ENABLE_DOCKER, true),
  ENABLE_CACHE: parseFlag(process.env.ENABLE_CACHE, !demoLight),
  ENABLE_GITHUB_OAUTH: parseFlag(process.env.ENABLE_GITHUB_OAUTH, !demoLight),
  ENABLE_CONTAINER_TELEMETRY: parseFlag(process.env.ENABLE_CONTAINER_TELEMETRY, !demoLight),
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: parseInt(process.env.REDIS_PORT || '6379', 10),
  POSTGRES_HOST: '127.0.0.1',
  POSTGRES_PORT: parseInt(process.env.POSTGRES_PORT || '5432', 10),
  POSTGRES_USER: process.env.POSTGRES_USER || process.env.USER || 'postgres',
  POSTGRES_DB: process.env.POSTGRES_DB || 'ci_cd_engine',
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD || '',
  ARTIFACTS_DIR: dataDir ? path.join(dataDir, 'artifacts') : path.resolve(__dirname, '../../public/artifacts'),
  PREVIEWS_DIR: dataDir ? path.join(dataDir, 'previews') : '/tmp/magnus-previews',
  CACHE_DIR: dataDir ? path.join(dataDir, 'cache') : path.resolve(__dirname, '../../caches/tarballs'),
  GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID || '',
  GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET || '',
  JWT_SECRET: process.env.JWT_SECRET || 'magnus-local-session',
  GITHUB_WEBHOOK_SECRET: process.env.GITHUB_WEBHOOK_SECRET || '',
};

module.exports = config;
