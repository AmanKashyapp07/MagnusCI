/**
 * MagnusCI - Component E: Webhook Signature Verification Benchmark
 * 
 * Inspects:
 * - backend/src/middleware/webhookSignature.js
 * 
 * Measures:
 * - HMAC-SHA256 computation time (microseconds)
 * - Timing-safe vs non-timing-safe comparison
 * - Verification throughput (ops/sec)
 * - Valid signature processing
 * - Invalid / tampered signature rejection
 * - Missing secret behavior (fail-closed 500)
 * - Missing header behavior (401)
 * - Missing rawBody behavior (400)
 * - Payload size scaling: 1KB, 10KB, 50KB, 250KB
 * - Isolated middleware invocation overhead
 */

const crypto = require('crypto');
const { performance } = require('perf_hooks');
require('./config');
const config = require('../backend/src/config/env');
const verifyGithubSignature = require('../backend/src/middleware/webhookSignature');
const { calcStats, saveResultsJson, saveResultsCsv, printStatsTable } = require('./utils');

const TEST_SECRET = 'magnus_super_secret_webhook_key_2026';

function generateWebhookPayload(targetBytes) {
  const base = {
    ref: 'refs/heads/main',
    before: '0000000000000000000000000000000000000000',
    after: crypto.randomBytes(20).toString('hex'),
    repository: {
      id: 12345678,
      name: 'ci-cd-engine',
      full_name: 'AmanKashyapp07/ci-cd-engine',
      clone_url: 'https://github.com/AmanKashyapp07/ci-cd-engine.git'
    },
    commits: []
  };

  const dummyCommit = {
    id: crypto.randomBytes(20).toString('hex'),
    message: 'Add benchmark payload padding commit',
    timestamp: new Date().toISOString(),
    author: { name: 'Benchmark Engineer', email: 'bench@magnus.local' }
  };

  let str = JSON.stringify(base);
  while (Buffer.byteLength(str, 'utf8') < targetBytes) {
    base.commits.push(dummyCommit);
    str = JSON.stringify(base);
  }
  return Buffer.from(str, 'utf8');
}

function computeSignature(payloadBuffer, secret = TEST_SECRET) {
  const hmac = crypto.createHmac('sha256', secret);
  return 'sha256=' + hmac.update(payloadBuffer).digest('hex');
}

async function benchmarkMiddlewareInvocation(req, res) {
  return new Promise((resolve) => {
    let nextCalled = false;
    const next = () => {
      nextCalled = true;
      resolve({ status: 200, nextCalled: true });
    };

    res.status = (code) => {
      return {
        json: (body) => resolve({ status: code, nextCalled: false, body })
      };
    };

    verifyGithubSignature(req, res, next);
  });
}

async function main() {
  console.log('================================================================');
  console.log('  RUNNING MAGNUSCI WEBHOOK SIGNATURE BENCHMARKS');
  console.log('================================================================');

  process.env.GITHUB_WEBHOOK_SECRET = TEST_SECRET;
  config.GITHUB_WEBHOOK_SECRET = TEST_SECRET;

  const payloadSizes = [
    { label: '1 KB', bytes: 1024 },
    { label: '10 KB', bytes: 10 * 1024 },
    { label: '50 KB', bytes: 50 * 1024 },
    { label: '250 KB', bytes: 250 * 1024 }
  ];

  const throughputResults = [];
  const latencyMapMicroseconds = {};
  const csvRows = [];

  // 1. Raw HMAC-SHA256 Digest Computation Across Sizes
  console.log('\n--- 1. HMAC-SHA256 Cryptographic Computation Latency ---');
  for (const { label, bytes } of payloadSizes) {
    const payload = generateWebhookPayload(bytes);
    const iters = 5000;
    const timesUs = [];

    for (let i = 0; i < iters; i++) {
      const t0 = performance.now();
      const hmac = crypto.createHmac('sha256', TEST_SECRET);
      hmac.update(payload).digest('hex');
      const t1 = performance.now();
      timesUs.push((t1 - t0) * 1000); // Microseconds
    }

    const stats = calcStats(timesUs);
    latencyMapMicroseconds[label] = stats;
    const opsSec = Number((1000000 / stats.mean).toFixed(0));

    throughputResults.push({
      size: label,
      bytes,
      opsSec,
      statsUs: stats
    });

    csvRows.push([label, bytes, opsSec, stats.median, stats.p95, stats.p99]);
    console.log(`Payload ${label}: Median = ${stats.median} µs, p95 = ${stats.p95} µs | Throughput = ${opsSec.toLocaleString()} ops/sec`);
  }
  printStatsTable('HMAC-SHA256 Computation Latency (µs)', latencyMapMicroseconds);

  // 2. Full Middleware Execution Overhead (Valid Request)
  console.log('\n--- 2. Webhook Signature Middleware Execution Overhead ---');
  const validPayload = generateWebhookPayload(5000);
  const validSig = computeSignature(validPayload);

  const validReq = {
    headers: { 'x-hub-signature-256': validSig },
    rawBody: validPayload
  };

  const mwTimesUs = [];
  for (let i = 0; i < 2000; i++) {
    const t0 = performance.now();
    await benchmarkMiddlewareInvocation(validReq, {});
    const t1 = performance.now();
    mwTimesUs.push((t1 - t0) * 1000);
  }
  const mwStats = calcStats(mwTimesUs);
  const mwOpsSec = Number((1000000 / mwStats.mean).toFixed(0));
  console.log(`Valid Middleware Call: Median = ${mwStats.median} µs, p95 = ${mwStats.p95} µs | Throughput = ${mwOpsSec.toLocaleString()} ops/sec`);

  // 3. Fail-Closed Security Invariant Tests
  console.log('\n--- 3. Fail-Closed Security Policy Verification ---');

  // Test A: Missing Secret (Should fail-closed with 500)
  delete process.env.GITHUB_WEBHOOK_SECRET;
  config.GITHUB_WEBHOOK_SECRET = '';
  const resMissingSecret = await benchmarkMiddlewareInvocation(validReq, {});
  console.log(`A. Missing Secret Policy: HTTP ${resMissingSecret.status} (Body: ${JSON.stringify(resMissingSecret.body)}) -> ${resMissingSecret.status === 500 ? 'PASSED (Fail-Closed)' : 'FAILED'}`);

  // Restore secret
  process.env.GITHUB_WEBHOOK_SECRET = TEST_SECRET;
  config.GITHUB_WEBHOOK_SECRET = TEST_SECRET;

  // Test B: Missing Header (401)
  const resMissingHeader = await benchmarkMiddlewareInvocation({ headers: {}, rawBody: validPayload }, {});
  console.log(`B. Missing Header Policy: HTTP ${resMissingHeader.status} -> ${resMissingHeader.status === 401 ? 'PASSED' : 'FAILED'}`);

  // Test C: Missing rawBody (400)
  const resMissingBody = await benchmarkMiddlewareInvocation({ headers: { 'x-hub-signature-256': validSig } }, {});
  console.log(`C. Missing Raw Body Policy: HTTP ${resMissingBody.status} -> ${resMissingBody.status === 400 ? 'PASSED' : 'FAILED'}`);

  // Test D: Tampered Payload (Invalid Signature) (401)
  const tamperedPayload = Buffer.from(validPayload.toString('utf8') + ' ', 'utf8');
  const resTampered = await benchmarkMiddlewareInvocation({ headers: { 'x-hub-signature-256': validSig }, rawBody: tamperedPayload }, {});
  console.log(`D. Tampered Payload Rejection: HTTP ${resTampered.status} -> ${resTampered.status === 401 ? 'PASSED' : 'FAILED'}`);

  // Test E: Timing-Safe Comparison Sanity Check
  console.log('\n--- 4. Constant-Time TimingSafeEqual Comparison (Empirical Sanity Check) ---');
  console.log('NOTE: Evaluates whether crypto.timingSafeEqual exhibits observable median latency differences');
  console.log('between identical, early-differing, and late-differing digests under local runtime execution.');
  const digest1 = Buffer.from('sha256=' + crypto.createHmac('sha256', TEST_SECRET).update(validPayload).digest('hex'));
  const digest2Match = Buffer.from(digest1);
  const digest3DiffFirstByte = Buffer.from(digest1);
  digest3DiffFirstByte[7] = digest3DiffFirstByte[7] === 48 ? 49 : 48; // Alter first hex char
  const digest4DiffLastByte = Buffer.from(digest1);
  digest4DiffLastByte[digest4DiffLastByte.length - 1] = digest4DiffLastByte[digest4DiffLastByte.length - 1] === 48 ? 49 : 48;

  const compareTimesMatch = [];
  const compareTimesDiffEarly = [];
  const compareTimesDiffLate = [];

  for (let i = 0; i < 50000; i++) {
    let t0 = performance.now();
    crypto.timingSafeEqual(digest1, digest2Match);
    compareTimesMatch.push((performance.now() - t0) * 1000);

    t0 = performance.now();
    crypto.timingSafeEqual(digest1, digest3DiffFirstByte);
    compareTimesDiffEarly.push((performance.now() - t0) * 1000);

    t0 = performance.now();
    crypto.timingSafeEqual(digest1, digest4DiffLastByte);
    compareTimesDiffLate.push((performance.now() - t0) * 1000);
  }

  printStatsTable('Constant-Time Comparison Timing Sanity Check (µs)', {
    'Matching Digest (µs)': calcStats(compareTimesMatch),
    'Early Diff Digest (µs)': calcStats(compareTimesDiffEarly),
    'Late Diff Digest (µs)': calcStats(compareTimesDiffLate)
  });

  const securityInvariants = {
    missingSecretFailClosed500: resMissingSecret.status === 500,
    missingHeader401: resMissingHeader.status === 401,
    missingRawBody400: resMissingBody.status === 400,
    tamperedPayload401: resTampered.status === 401
  };

  const results = {
    hmacScaling: throughputResults,
    middlewareOverhead: {
      statsUs: mwStats,
      throughputOpsSec: mwOpsSec
    },
    securityInvariants,
    timingSafeComparison: {
      matchUs: calcStats(compareTimesMatch),
      diffEarlyUs: calcStats(compareTimesDiffEarly),
      diffLateUs: calcStats(compareTimesDiffLate)
    }
  };

  saveResultsJson('05_webhook_signature_bench', results);
  saveResultsCsv('05_webhook_signature_bench', [
    'PayloadSize',
    'Bytes',
    'ThroughputOpsSec',
    'MedianUs',
    'P95Us',
    'P99Us'
  ], csvRows);

  console.log('\nWebhook signature benchmark completed successfully.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('Webhook benchmark failed:', err);
    process.exit(1);
  });
}

module.exports = { computeSignature, benchmarkMiddlewareInvocation };
