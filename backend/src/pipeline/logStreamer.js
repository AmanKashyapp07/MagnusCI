/**
 * Creates Redis Pub/Sub publisher and throttled DB log streaming helpers for build jobs.
 */
function createLogStreamer({ pubRedis, saveLogs, logError }) {
  const publishLog = (buildId, chunk) => {
    try {
      pubRedis.publish('magnus:build-log', JSON.stringify({ buildId: String(buildId), log: chunk }))
        .catch(error => logError('Could not publish live log:', error));
    } catch {
      // Non-fatal — log still persisted to DB
    }
  };

  const publishStatus = (buildId, status) => {
    try {
      pubRedis.publish('magnus:build-status', JSON.stringify({ buildId: String(buildId), status }))
        .catch(error => logError('Could not publish build status:', error));
    } catch {
      // Non-fatal
    }
  };

  const startThrottledFlusher = (buildId, getLogs) => {
    let lastSavedLogs = '';
    const timer = setInterval(async () => {
      const current = getLogs();
      if (current !== lastSavedLogs) {
        const newChunk = current.slice(lastSavedLogs.length);
        if (newChunk) publishLog(buildId, newChunk);
        lastSavedLogs = current;
        await saveLogs(buildId, current);
      }
    }, 1000);
    if (typeof timer.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  };

  return { publishLog, publishStatus, startThrottledFlusher };
}

module.exports = { createLogStreamer };
