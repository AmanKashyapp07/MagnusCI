import test from 'node:test';
import assert from 'node:assert/strict';
import { stripAnsi, parseLogsIntoSteps } from '../../frontend/src/utils/logParser.js';
import { getStatusBadgeClass } from '../../frontend/src/config/constants.js';

test('stripAnsi removes ANSI color sequences and preserves text', () => {
  const colored = '\u001b[36m[ENGINE]\u001b[0m \u001b[32mPASS\u001b[0m';
  assert.equal(stripAnsi(colored), '[ENGINE] PASS');
  assert.equal(stripAnsi(''), '');
});

test('parseLogsIntoSteps groups stages and detects SUCCESS, FAILED, and SKIPPED states', () => {
  const sampleLogs = [
    '[12:00:00] [ENGINE] Job #42 started for repository magnus-ci-demo (main).',
    '[12:00:01] [ENGINE] Detected context: Language=custom, Base Image=alpine:latest',
    '[12:00:01] [ENGINE] Spawning sandbox container for stage: setup',
    '[SETUP] Preparing fixture',
    '[12:00:02] [ENGINE] [SUCCESS] Stage \'setup\' completed successfully.',
    '[12:00:02] [ENGINE] Spawning sandbox container for stage: test',
    '[TEST] Running assertion',
    '[12:00:03] [ENGINE] [FAILED] Stage \'test\' failed.',
    '[12:00:03] [ENGINE] [SKIPPED] Stage \'package\' skipped due to upstream failure.',
    '[12:00:03] [ENGINE] DAG pipeline session finished. Exit Code: 1',
  ].join('\n');

  const steps = parseLogsIntoSteps(sampleLogs, 'FAILED');
  const setup = steps.find(s => s.id === 'stage_setup');
  const testStage = steps.find(s => s.id === 'stage_test');
  const pkgStage = steps.find(s => s.id === 'stage_package');

  assert.ok(setup);
  assert.equal(setup.status, 'success');
  assert.ok(testStage);
  assert.equal(testStage.status, 'failed');
  assert.ok(pkgStage);
  assert.equal(pkgStage.status, 'skipped');
});

test('getStatusBadgeClass returns distinct classes for all build states', () => {
  assert.match(getStatusBadgeClass('PENDING'), /amber/);
  assert.match(getStatusBadgeClass('RUNNING'), /cyan/);
  assert.match(getStatusBadgeClass('SUCCESS'), /emerald/);
  assert.match(getStatusBadgeClass('FAILED'), /rose/);
  assert.match(getStatusBadgeClass('UNKNOWN'), /zinc/);
});
