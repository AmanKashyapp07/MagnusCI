const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

function getSystemProvenance() {
  let gitCommit = 'unknown';
  // Tracks whether source tree is clean (excluding active benchmark results generation)
  let gitWorkingTreeClean = false;
  try {
    gitCommit = execSync('git rev-parse HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const status = execSync('git status --porcelain', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const nonResultChanges = status.split('\n').filter(line => line && !line.includes('benchmarks/results/'));
    gitWorkingTreeClean = nonResultChanges.length === 0;
  } catch {}

  let redisVersion = 'unknown';
  try {
    const raw = execSync('export PATH=/usr/local/bin:/opt/homebrew/bin:$PATH; redis-server --version', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const match = raw.match(/v=([\d.]+)/);
    if (match) redisVersion = match[1];
  } catch {}

  let pgVersion = 'unknown';
  try {
    const raw = execSync('export PATH=/usr/local/bin:/opt/homebrew/bin:$PATH; psql --version', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const match = raw.match(/(\d+\.[\d.]+)/);
    if (match) pgVersion = match[1];
  } catch {}

  let dockerVersion = 'unknown';
  try {
    const raw = execSync('export PATH=/usr/local/bin:/opt/homebrew/bin:$PATH; docker --version', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const match = raw.match(/version ([\d.]+)/);
    if (match) dockerVersion = match[1];
  } catch {}

  return {
    gitCommit,
    gitWorkingTreeClean,
    timestamp: new Date().toISOString(),
    os: `${os.type()} ${os.release()} (${os.platform()})`,
    arch: os.arch(),
    cpu: os.cpus()[0]?.model || 'Unknown CPU',
    cpuCores: os.cpus().length,
    totalMemoryGB: Number((os.totalmem() / (1024 ** 3)).toFixed(2)),
    nodeVersion: process.version,
    redisVersion,
    postgresVersion: pgVersion,
    dockerVersion
  };
}

function calcStats(numbers) {
  if (!numbers || numbers.length === 0) {
    return { count: 0, min: 0, max: 0, mean: 0, median: 0, p90: 0, p95: 0, p99: 0, stdDev: 0 };
  }
  const sorted = [...numbers].sort((a, b) => a - b);
  const count = sorted.length;
  const min = sorted[0];
  const max = sorted[count - 1];
  const sum = sorted.reduce((acc, val) => acc + val, 0);
  const mean = sum / count;

  const percentile = (p) => {
    if (count === 1) return sorted[0];
    const index = (p / 100) * (count - 1);
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    const weight = index - lower;
    return sorted[lower] * (1 - weight) + sorted[upper] * weight;
  };

  const median = percentile(50);
  const p90 = percentile(90);
  const p95 = percentile(95);
  const p99 = percentile(99);

  const variance = sorted.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / count;
  const stdDev = Math.sqrt(variance);

  return {
    count,
    min: Number(min.toFixed(3)),
    max: Number(max.toFixed(3)),
    mean: Number(mean.toFixed(3)),
    median: Number(median.toFixed(3)),
    p90: Number(p90.toFixed(3)),
    p95: Number(p95.toFixed(3)),
    p99: Number(p99.toFixed(3)),
    stdDev: Number(stdDev.toFixed(3)),
    // Minimum sample size engineering heuristics (not mathematical asymptotic tail guarantees)
    reliableMedian: count >= 10,
    reliableP95: count >= 30,
    reliableP99: count >= 100
  };
}

function saveResultsJson(basename, data) {
  const dir = path.join(__dirname, 'results');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${basename}.json`);
  
  const payloadWithProvenance = {
    metadata: getSystemProvenance(),
    ...data
  };

  fs.writeFileSync(filePath, JSON.stringify(payloadWithProvenance, null, 2), 'utf8');
  console.log(`Saved JSON results with system provenance to: ${filePath}`);
}

function saveResultsCsv(basename, headers, rows) {
  const dir = path.join(__dirname, 'results');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${basename}.csv`);
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(row.map(val => (typeof val === 'string' && val.includes(',')) ? `"${val}"` : val).join(','));
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
  console.log(`Saved CSV results to: ${filePath}`);
}

function printStatsTable(title, statsMap) {
  console.log(`\n======================================================`);
  console.log(`  ${title}`);
  console.log(`======================================================`);
  console.table(statsMap);
}

module.exports = {
  getSystemProvenance,
  calcStats,
  saveResultsJson,
  saveResultsCsv,
  printStatsTable
};
