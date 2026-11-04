const fs = require('fs').promises;
const os = require('os');
const path = require('path');

async function createDemoWorkspace({ fail = false } = {}) {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), 'magnus-demo-'));
  try {
    await fs.cp(path.join(__dirname, '../../../demo'), workspacePath, { recursive: true });
    if (fail) {
      const configPath = path.join(workspacePath, 'magnus-ci.json');
      const pipeline = JSON.parse(await fs.readFile(configPath, 'utf8'));
      pipeline.stages.test.run = 'echo "Demonstrating a failing test stage"; exit 1';
      await fs.writeFile(configPath, JSON.stringify(pipeline, null, 2));
    }
    return workspacePath;
  } catch (error) {
    await fs.rm(workspacePath, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { createDemoWorkspace };
