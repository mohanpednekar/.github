import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNames, matches, newestRun, evaluate, main } from './wait.mjs';

const T0 = Date.parse('2026-12-22T00:00:00Z');
const run = (name, status, conclusion, extra = {}) => ({
  name, path: `.github/workflows/${name.toLowerCase().replace(/ /g, '-')}.yml`, status, conclusion,
  created_at: '2026-12-22T00:00:00Z', updated_at: '2026-12-22T00:00:00Z', html_url: `https://example.test/${name}`, ...extra,
});
const opts = (now) => ({ now, startedAt: T0, missingGraceMs: 5 * 60_000, failureGraceMs: 0 });

test('parseNames splits lines and commas and drops blanks and repeats', () => {
  assert.deepEqual(parseNames('CI\n CodeQL ,\n\nCI'), ['CI', 'CodeQL']);
  assert.deepEqual(parseNames(''), []);
});

test('matches by workflow name or file name', () => {
  const r = run('Mobile build', 'completed', 'success');
  assert.ok(matches(r, 'Mobile build'));
  assert.ok(matches(r, 'mobile-build.yml'));
  assert.ok(!matches(r, 'mobile'));
});

test('newestRun prefers the latest run, then the latest attempt', () => {
  const runs = [
    run('CI', 'completed', 'failure', { created_at: '2026-12-22T00:00:00Z', run_attempt: 1 }),
    run('CI', 'completed', 'success', { created_at: '2026-12-22T00:00:00Z', run_attempt: 2 }),
    run('CI', 'completed', 'cancelled', { created_at: '2026-12-21T23:00:00Z' }),
  ];
  assert.equal(newestRun(runs, 'CI').conclusion, 'success');
});

test('passes when every workflow passed or was skipped', () => {
  const r = evaluate([run('CI', 'completed', 'success'), run('CodeQL', 'completed', 'skipped')], ['CI', 'CodeQL'], opts(T0));
  assert.equal(r.state, 'pass');
});

test('waits while a run is in progress, fails once one fails', () => {
  assert.equal(evaluate([run('CI', 'in_progress', null)], ['CI'], opts(T0)).state, 'wait');
  assert.equal(evaluate([run('CI', 'completed', 'failure'), run('CodeQL', 'queued', null)], ['CI', 'CodeQL'], opts(T0)).state, 'fail');
  assert.equal(evaluate([run('CI', 'completed', 'cancelled')], ['CI'], opts(T0)).state, 'fail');
});

test('a workflow with no run waits for the grace period, then stops blocking', () => {
  assert.equal(evaluate([], ['Mobile build'], opts(T0 + 60_000)).state, 'wait');
  const later = evaluate([], ['Mobile build'], opts(T0 + 5 * 60_000));
  assert.equal(later.state, 'pass');
  assert.match(later.lines[0], /didn't run/);
});

test('a failed run inside the failure grace keeps waiting for a re-run', () => {
  const failed = [run('Mobile build', 'completed', 'failure', { updated_at: '2026-12-22T00:00:00Z' })];
  const o = { ...opts(T0 + 60_000), failureGraceMs: 10 * 60_000 };
  assert.equal(evaluate(failed, ['Mobile build'], o).state, 'wait');
  assert.equal(evaluate(failed, ['Mobile build'], { ...o, now: T0 + 11 * 60_000 }).state, 'fail');
});

test('main polls until done and times out', async () => {
  let now = T0;
  const env = { WORKFLOWS: 'CI', SHA: 'a'.repeat(40), TIMEOUT_MINUTES: '2' };
  const seq = [[run('CI', 'queued', null)], [run('CI', 'completed', 'success')]];
  const ok = await main(env, { clock: () => now, sleep: async (ms) => { now += ms; }, getRuns: async () => seq.shift() ?? [], log() {} });
  assert.equal(ok.state, 'pass');
  now = T0;
  const slow = await main(env, { clock: () => now, sleep: async (ms) => { now += ms; }, getRuns: async () => [run('CI', 'in_progress', null)], log() {} });
  assert.equal(slow.state, 'timeout');
});

test('main rejects a missing list or a short SHA', async () => {
  await assert.rejects(main({ WORKFLOWS: '', SHA: 'a'.repeat(40) }), /No workflows/);
  await assert.rejects(main({ WORKFLOWS: 'CI', SHA: 'abc' }), /full commit hash/);
});
