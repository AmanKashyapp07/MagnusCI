const { Queue } = require('bullmq');
const config = require('./config/env');

const connection = {
  host: config.REDIS_HOST,
  port: config.REDIS_PORT
};

const buildQueue = new Queue('build-queue', { connection });

module.exports = buildQueue;
