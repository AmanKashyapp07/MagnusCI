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

////////////////////////////////////////////////////////////////////////////////
// Function: executeDAG
// Purpose: Executes topological stages concurrently based on readiness and optional concurrency limit.
////////////////////////////////////////////////////////////////////////////////
async function executeDAG(stages, runStageFn, maxConcurrency = Infinity) {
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

  const states = {};
  for (const stage of Object.keys(stages)) {
    states[stage] = 'PENDING';
  }

  const activePromises = {};

  while (true) {
    const runningStages = Object.keys(states).filter(s => states[s] === 'RUNNING');
    const pendingStages = Object.keys(states).filter(s => states[s] === 'PENDING');

    if (runningStages.length === 0 && pendingStages.length === 0) {
      break;
    }

    // If currently running stages meet or exceed capacity limit, wait for at least one to complete
    if (runningStages.length >= limit) {
      const activeList = Object.values(activePromises);
      if (activeList.length > 0) {
        await Promise.race(activeList);
      }
      continue;
    }

    // Identify ready stages (pending stages whose dependencies are all SUCCESS)
    const readyStages = pendingStages.filter(stage => {
      const needs = stages[stage]?.needs || [];
      const dependencies = Array.isArray(needs) ? needs : [needs];
      return dependencies.every(dep => states[dep] === 'SUCCESS');
    });

    if (readyStages.length === 0 && runningStages.length > 0) {
      const activeList = Object.values(activePromises);
      if (activeList.length > 0) {
        await Promise.race(activeList);
      }
      continue;
    }

    if (readyStages.length === 0 && runningStages.length === 0 && pendingStages.length > 0) {
      break;
    }

    // Determine how many ready stages can be launched without exceeding limit
    const availableCapacity = limit - runningStages.length;
    const stagesToLaunch = readyStages.slice(0, availableCapacity);

    // Launch ready stages within available capacity
    for (const stage of stagesToLaunch) {
      states[stage] = 'RUNNING';
      activePromises[stage] = (async () => {
        try {
          const success = await runStageFn(stage, stages[stage]);
          states[stage] = success ? 'SUCCESS' : 'FAILED';
        } catch (err) {
          states[stage] = 'FAILED';
        } finally {
          delete activePromises[stage];
        }
      })();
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
