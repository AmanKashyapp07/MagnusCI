////////////////////////////////////////////////////////////////////////////////
// MagnusCI Topological DAG Pipeline Scheduler & Stage Parser
////////////////////////////////////////////////////////////////////////////////

const fs = require('fs');
const path = require('path');

////////////////////////////////////////////////////////////////////////////////
// Function: validatePipelineStages
// Purpose: Validates a parsed stages object before execution.
//   - Rejects empty pipelines.
//   - Rejects stages with unknown dependency names.
//   - Returns null on success, or an error string describing the first problem.
////////////////////////////////////////////////////////////////////////////////
function validatePipelineStages(stages) {
  const stageNames = Object.keys(stages);
  if (stageNames.length === 0) {
    return 'Pipeline has no stages defined.';
  }

  for (const name of stageNames) {
    const needs = stages[name]?.needs;
    if (!needs) continue;
    const deps = Array.isArray(needs) ? needs : [needs];
    for (const dep of deps) {
      if (!stages[dep]) {
        return `Stage '${name}' declares dependency on unknown stage '${dep}'.`;
      }
    }
  }

  return null; // valid
}

////////////////////////////////////////////////////////////////////////////////
// Function: loadPipelineStages
// Purpose: Reads configuration files or generates baseline presets.
// Inputs: workspacePath (string), language (string), defaultImage (string)
// Outputs: Parsed stages object (stages mapped to dependencies, commands, images)
////////////////////////////////////////////////////////////////////////////////
function loadPipelineStages(workspacePath, language, defaultImage = 'node:20-alpine', defaultCmd = '') {
  const configFile = path.join(workspacePath, 'magnus-ci.json');

  if (fs.existsSync(configFile)) {
    try {
      const rawData = fs.readFileSync(configFile, 'utf8');
      const parsed = JSON.parse(rawData);

      if (parsed.stages && typeof parsed.stages === 'object' && Object.keys(parsed.stages).length > 0) {
        return parsed.stages;
      }
    } catch (e) {
      // Fallback to auto-detected baseline
    }
  }

  // Fallback defaults if no magnus-ci.json exists
  return {
    setup: {
      image: defaultImage,
      run: 'echo "Setting up workspace dependencies..."'
    },
    test: {
      needs: ['setup'],
      image: defaultImage,
      run: defaultCmd || 'npm test -- --passWithNoTests'
    },
    build: {
      needs: ['test'],
      image: defaultImage,
      run: 'echo "Build step completed successfully!"'
    }
  };
}

////////////////////////////////////////////////////////////////////////////////
// Function: hasCycle
// Purpose: Detects cyclic dependencies using Depth First Search (DFS).
////////////////////////////////////////////////////////////////////////////////
function hasCycle(stages) {
  const visited = new Set();
  const recStack = new Set();

  function dfs(node) {
    if (recStack.has(node)) return true;
    if (visited.has(node)) return false;

    visited.add(node);
    recStack.add(node);

    const needs = stages[node]?.needs || [];
    const dependencies = Array.isArray(needs) ? needs : [needs];

    for (const dep of dependencies) {
      if (stages[dep]) {
        if (dfs(dep)) return true;
      }
    }

    recStack.delete(node);
    return false;
  }

  for (const node of Object.keys(stages)) {
    if (dfs(node)) return true;
  }
  return false;
}

/**
 * Executes topological stages concurrently via an O(V + E) in-degree readiness queue
 * and optional bounded concurrency. Independent branches continue after sibling failures
 * unless `options.cancelOnFailure` is true (in which case an AbortSignal cancels active work).
 */
async function executeDAG(stages, runStageFn, maxConcurrency = Infinity, options = {}) {
  if (!stages || typeof stages !== 'object') {
    return {};
  }

  if (typeof runStageFn !== 'function') {
    throw new TypeError('runStageFn must be a function.');
  }

  let limit = Infinity;
  if (maxConcurrency !== undefined && maxConcurrency !== null) {
    if (typeof maxConcurrency !== 'number' || Number.isNaN(maxConcurrency) || maxConcurrency < 1) {
      throw new RangeError('maxConcurrency must be a positive number greater than or equal to 1.');
    }
    limit = Math.floor(maxConcurrency);
  }

  const stageNames = Object.keys(stages);
  const states = {};
  const inDegree = {};
  const dependents = {};

  for (const stage of stageNames) {
    states[stage] = 'PENDING';
    inDegree[stage] = 0;
    dependents[stage] = [];
  }

  for (const stage of stageNames) {
    const needs = stages[stage]?.needs || [];
    const deps = Array.isArray(needs) ? needs : [needs];
    for (const dep of deps) {
      if (states[dep] !== undefined) {
        inDegree[stage]++;
        dependents[dep].push(stage);
      }
    }
  }

  const readyQueue = stageNames.filter((s) => inDegree[s] === 0);
  const activePromises = new Map();
  const abortController = new AbortController();
  const cancelOnFailure = Boolean(options?.cancelOnFailure);
  let aborted = false;

  while (readyQueue.length > 0 || activePromises.size > 0) {
    while (!aborted && readyQueue.length > 0 && activePromises.size < limit) {
      const stage = readyQueue.shift();
      states[stage] = 'RUNNING';
      const p = (async () => {
        try {
          const success = await runStageFn(stage, stages[stage], abortController.signal);
          states[stage] = success ? 'SUCCESS' : 'FAILED';
          if (success) {
            for (const child of dependents[stage]) {
              inDegree[child]--;
              if (inDegree[child] === 0 && states[child] === 'PENDING') {
                readyQueue.push(child);
              }
            }
          } else if (cancelOnFailure) {
            aborted = true;
            abortController.abort();
          }
        } catch {
          states[stage] = 'FAILED';
          if (cancelOnFailure) {
            aborted = true;
            abortController.abort();
          }
        } finally {
          activePromises.delete(stage);
        }
      })();
      activePromises.set(stage, p);
    }

    if (activePromises.size > 0) {
      await Promise.race(activePromises.values());
    } else if (aborted || readyQueue.length === 0) {
      break;
    }
  }

  return states;
}

module.exports = {
  loadPipelineStages,
  parseDAG: loadPipelineStages,
  hasCycle,
  validatePipelineStages,
  executeDAG
};
