const fs = require('fs');
const path = require('path');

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
    stdDev: Number(stdDev.toFixed(3))
  };
}

function saveResultsJson(basename, data) {
  const dir = path.join(__dirname, 'results');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${basename}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  console.log(`Saved JSON results to: ${filePath}`);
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
  calcStats,
  saveResultsJson,
  saveResultsCsv,
  printStatsTable
};
