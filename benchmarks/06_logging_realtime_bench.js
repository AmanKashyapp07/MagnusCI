/**
 * MagnusCI - Component F: Build Logging and Real-Time Updates Benchmark
 * 
 * Inspects:
 * - Worker Redis Pub/Sub publisher ('magnus:build-log')
 * - API Gateway Redis Subscriber -> Socket.IO Room Bridge
 * - Client WebSocket log chunk delivery
 * 
 * Measures:
 * - Event publishing latency (Worker -> Redis) (ms)
 * - End-to-end delivery latency (Worker -> Redis -> Socket.IO -> Client) (ms)
 * - Maximum sustained throughput (chunks/sec)
 * - Payload size scaling: 128B, 1KB, 16KB, 64KB
 * - Multi-client fanout scaling (1, 5, 20 connected clients)
 * - Process memory & CPU usage under sustained log bursts
 */

const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const { io: ClientSocket } = require(path.join(__dirname, '../frontend/node_modules/socket.io-client'));
const Redis = require('ioredis');
const { performance } = require('perf_hooks');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

const REDIS_CONFIG = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: parseInt(process.env.REDIS_PORT || '6379', 10)
};

function generateLogChunk(bytes) {
  const line = `[BUILD-LOG-STREAM] Compiling module chunk at ${new Date().toISOString()} -- OK\n`;
  let str = line;
  while (Buffer.byteLength(str, 'utf8') < bytes) {
    str += line;
  }
  return str.slice(0, bytes);
}

async function setupGatewayAndBridge(port = 5999) {
  const app = express();
  const server = http.createServer(app);
  const ioServer = new Server(server, { cors: { origin: '*' } });

  const subRedis = new Redis(REDIS_CONFIG);
  await subRedis.subscribe('magnus:build-log');

  subRedis.on('message', (channel, message) => {
    if (channel === 'magnus:build-log') {
      try {
        const data = JSON.parse(message);
        if (data && data.buildId) {
          ioServer.to(`build-${data.buildId}`).emit('build-log', data);
        }
      } catch {}
    }
  });

  ioServer.on('connection', (socket) => {
    socket.on('join-build', (buildId, callback) => {
      socket.join(`build-${buildId}`);
      if (typeof callback === 'function') callback();
    });
  });

  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));

  return {
    server,
    ioServer,
    subRedis,
    url: `http://127.0.0.1:${port}`
  };
}

async function connectMockClients(gatewayUrl, buildId, clientCount = 1) {
  const clients = [];
  for (let i = 0; i < clientCount; i++) {
    const socket = ClientSocket(gatewayUrl, { reconnection: false, transports: ['websocket'] });
    await new Promise((resolve) => {
      socket.on('connect', () => {
        socket.emit('join-build', buildId, () => {
          resolve();
        });
      });
    });
    clients.push(socket);
  }
  // Brief pause to ensure socket room registration is completely propagated
  await new Promise(r => setTimeout(r, 50));
  return clients;
}

async function benchmarkLogStreaming({
  gateway,
  pubRedis,
  buildId = 9999,
  payloadBytes = 1024,
  eventCount = 1000,
  clientCount = 1
}) {
  const clients = await connectMockClients(gateway.url, buildId, clientCount);
  const payloadChunk = generateLogChunk(payloadBytes);

  const publishLatencies = [];
  const deliveryLatencies = [];

  let receivedTotal = 0;
  const expectedTotal = eventCount * clientCount;
  let resolveStream;
  const streamDonePromise = new Promise(resolve => { resolveStream = resolve; });

  // Listen on all clients
  for (const client of clients) {
    client.on('build-log', (data) => {
      const receiveTime = performance.now();
      const sendTime = data.sentAt;
      deliveryLatencies.push(receiveTime - sendTime);
      receivedTotal++;
      if (receivedTotal === expectedTotal) {
        resolveStream();
      }
    });
  }

  const memBefore = process.memoryUsage().heapUsed / (1024 * 1024);
  const tStartStream = performance.now();

  for (let i = 0; i < eventCount; i++) {
    const t0 = performance.now();
    const packet = JSON.stringify({
      buildId: String(buildId),
      seq: i,
      sentAt: performance.now(),
      log: payloadChunk
    });
    await pubRedis.publish('magnus:build-log', packet);
    publishLatencies.push(performance.now() - t0);
  }

  await streamDonePromise;
  const tEndStream = performance.now();
  const memAfter = process.memoryUsage().heapUsed / (1024 * 1024);

  const totalStreamDurationSec = (tEndStream - tStartStream) / 1000;
  const throughputChunksSec = Number((eventCount / totalStreamDurationSec).toFixed(2));
  const throughputClientEventsSec = Number((expectedTotal / totalStreamDurationSec).toFixed(2));
  const throughputMBPerSec = Number(((eventCount * payloadBytes) / (1024 * 1024 * totalStreamDurationSec)).toFixed(2));

  // Disconnect clients
  for (const client of clients) client.disconnect();

  return {
    payloadBytes,
    clientCount,
    eventCount,
    throughputChunksSec,
    throughputClientEventsSec,
    throughputMBPerSec,
    memoryDeltaMB: Number((memAfter - memBefore).toFixed(2)),
    publishStats: calcStats(publishLatencies),
    deliveryStats: calcStats(deliveryLatencies)
  };
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI REAL-TIME LOG STREAMING BENCHMARKS');
  console.log('================================================================');

  const gateway = await setupGatewayAndBridge(5999);
  const pubRedis = new Redis(REDIS_CONFIG);

  const payloadSizes = [128, 1024, 16384, 65536]; // 128B, 1KB, 16KB, 64KB
  const clientCounts = [1, 5, 20];
  const results = [];
  const csvRows = [];

  // 1. Scaling Payload Sizes (Single Client)
  console.log('\n--- 1. Payload Size Scaling (1 Client, 1000 Events) ---');
  for (const bytes of payloadSizes) {
    const label = `${bytes < 1024 ? bytes + 'B' : (bytes / 1024) + 'KB'}`;
    console.log(`Testing payload size ${label}...`);
    const res = await benchmarkLogStreaming({
      gateway,
      pubRedis,
      buildId: 1000 + bytes,
      payloadBytes: bytes,
      eventCount: 1000,
      clientCount: 1
    });
    results.push({ test: 'PayloadSizeScaling', label, ...res });
    csvRows.push([
      'PayloadScaling',
      label,
      1,
      res.throughputChunksSec,
      res.throughputClientEventsSec,
      res.throughputMBPerSec,
      res.publishStats.median,
      res.publishStats.p95,
      res.deliveryStats.median,
      res.deliveryStats.p95
    ]);

    console.log(`  Throughput: ${res.throughputChunksSec} chunks/sec (${res.throughputMBPerSec} MB/s) | Publish Median: ${res.publishStats.median} ms | Delivery Median: ${res.deliveryStats.median} ms (p95: ${res.deliveryStats.p95} ms)`);
  }

  // 2. Client Fanout Scaling (Fixed 1KB Payload, 500 Events)
  console.log('\n--- 2. Multi-Client Fanout Scaling (1KB Payload, 500 Events) ---');
  for (const clients of clientCounts) {
    console.log(`Testing fanout with ${clients} connected WebSocket client(s)...`);
    const res = await benchmarkLogStreaming({
      gateway,
      pubRedis,
      buildId: 2000 + clients,
      payloadBytes: 1024,
      eventCount: 500,
      clientCount: clients
    });
    results.push({ test: 'ClientFanoutScaling', label: `${clients} Clients`, ...res });
    csvRows.push([
      'ClientFanout',
      '1KB',
      clients,
      res.throughputChunksSec,
      res.throughputClientEventsSec,
      res.throughputMBPerSec,
      res.publishStats.median,
      res.publishStats.p95,
      res.deliveryStats.median,
      res.deliveryStats.p95
    ]);

    console.log(`  Fanout ${clients} Clients: ${res.throughputChunksSec} unique published chunks/sec -> ${res.throughputClientEventsSec} aggregate client deliveries/sec | Delivery Median: ${res.deliveryStats.median} ms, p95: ${res.deliveryStats.p95} ms, p99: ${res.deliveryStats.p99} ms`);
  }

  // Cleanup
  pubRedis.disconnect();
  gateway.subRedis.disconnect();
  gateway.ioServer.close();
  await new Promise(r => gateway.server.close(r));

  saveResultsJson('06_logging_realtime_bench', {
    methodologyNote: 'Synthetic local benchmark of worker Redis Pub/Sub to Socket.IO bridge with mock WebSocket clients on loopback interface.',
    results
  });

  saveResultsCsv('06_logging_realtime_bench', [
    'TestCategory',
    'PayloadSize',
    'Clients',
    'UniqueChunksPublishedSec',
    'AggregateClientDeliveriesSec',
    'ThroughputMBPerSec',
    'PublishMedianMs',
    'PublishP95Ms',
    'DeliveryMedianMs',
    'DeliveryP95Ms'
  ], csvRows);

  console.log('\nLogging benchmark completed successfully.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('Logging benchmark failed:', err);
    process.exit(1);
  });
}

module.exports = { benchmarkLogStreaming };
