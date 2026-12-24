import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('signed export entitlement validation fails closed', () => {
  const cwd = fileURLToPath(new URL('.', import.meta.url));
  const result = spawnSync('python3', ['-m', 'unittest', 'test_verify.py'], {cwd, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || String(result.error));
});
