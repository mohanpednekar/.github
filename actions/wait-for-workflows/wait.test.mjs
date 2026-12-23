import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNames, matches, runOf, newest, unknownNames, evaluate, github, main } from './wait.mjs';

const T0 = Date.parse('2026-12-22T01:00:00Z');
const SHA = 'a'.repeat(40);
const run = (name, status, conclusion, extra = {}) => ({
  id: Math.floor(Math.random() * 1e9), name, path: `.github/workflows/${name.toLowerCase().replace(/ /g, '-')}.yml`,
  status, conclusion, head_sha: SHA, created_at: '2026-12-22T01:00:00Z', updated_at: '2026-12-22T01:00:00Z',
  html_url: `https://example.test/${name}`, ...extra,
});
const opts = (now, extra = {}) => ({ now, failureGraceMs: 0, cutoff: T0, ...extra });

test('parseNames splits lines and commas and drops blanks and repeats', () => {
  assert.deepEqual(parseNames('CI\n CodeQL ,\n\nCI'), ['CI', 'CodeQL']);
  assert.deepEqual(parseNames(''), []);
});

test('matches by name or file name', () => {
  const r = run('Mobile build', 'completed', 'success');
  assert.ok(matches(r, 'Mobile build'));
  assert.ok(matches(r, 'mobile-build.yml'));
  assert.ok(!matches(r, 'mobile'));
});

test('newest prefers the latest run, then the latest attempt', () => {
  const runs = [
    run('CI', 'completed', 'failure', { run_attempt: 1 }),
    run('CI', 'completed', 'success', { run_attempt: 2 }),
    run('CI', 'completed', 'cancelled', { created_at: '2026-12-21T23:00:00Z' }),
  ];
  assert.equal(newest(runs).conclusion, 'success');
});

test('unknownNames rejects typos and disabled workflows', () => {
  const workflows = [
    { name: 'CI', path: '.github/workflows/ci.yml', state: 'active' },
    { name: 'Old', path: '.github/workflows/old.yml', state: 'disabled_manually' },
  ];
  assert.deepEqual(unknownNames(workflows, ['CI', 'ci.yml', 'Tests', 'Old']), ['Tests', 'Old']);
});

test('passes when every workflow passed or was skipped', () => {
  const r = evaluate([run('CI', 'completed', 'success'), run('CodeQL', 'completed', 'skipped')], ['CI', 'CodeQL'], opts(T0));
  assert.equal(r.state, 'pass');
});

test('waits while a run is in progress, fails once one fails or is cancelled', () => {
  assert.equal(evaluate([run('CI', 'in_progress', null)], ['CI'], opts(T0)).state, 'wait');
  assert.equal(evaluate([run('CI', 'completed', 'failure'), run('CodeQL', 'queued', null)], ['CI', 'CodeQL'], opts(T0)).state, 'fail');
  assert.equal(evaluate([run('CI', 'completed', 'cancelled')], ['CI'], opts(T0)).state, 'fail');
});

test('a workflow skipped on this commit is judged by its newest earlier run on the branch', () => {
  const prior = (conclusion, status = 'completed', created_at = '2026-12-22T00:30:00Z') =>
    run('Mobile build', status, conclusion, { head_sha: 'b'.repeat(40), created_at, updated_at: created_at });
  const later = run('Mobile build', 'completed', 'success', { head_sha: 'c'.repeat(40), created_at: '2026-12-22T01:10:00Z' });
  const at = (earlier) => evaluate([], ['Mobile build'], opts(T0, { earlier: { 'Mobile build': earlier } }));
  assert.equal(at([prior('failure')]).state, 'fail');
  assert.equal(at([prior(null, 'in_progress')]).state, 'wait');
  assert.equal(at([prior('success')]).state, 'pass');
  // A run from after this commit doesn't vouch for it.
  assert.equal(at([prior('failure'), later]).state, 'fail');
  const never = at([]);
  assert.equal(never.state, 'pass');
  assert.match(never.lines[0], /never run/);
});

test('a failed run inside the failure grace keeps waiting for a re-run', () => {
  const failed = [run('Mobile build', 'completed', 'failure')];
  const o = opts(T0 + 60_000, { failureGraceMs: 10 * 60_000 });
  assert.equal(evaluate(failed, ['Mobile build'], o).state, 'wait');
  assert.equal(evaluate(failed, ['Mobile build'], { ...o, now: T0 + 11 * 60_000 }).state, 'fail');
});

// A fake GitHub for main(): head, workflows, this commit's runs, and per-workflow branch runs.
function fakeGitHub({ heads, workflows, commitRuns, branchRuns = {} }) {
  return async (path) => {
    if (path.startsWith('/actions/runs/')) return { created_at: '2026-12-22T01:05:00Z' };
    if (path.startsWith('/commits/')) return { sha: heads.length > 1 ? heads.shift() : heads[0] };
    if (path.startsWith('/actions/workflows?')) return { workflows };
    const id = path.match(/^\/actions\/workflows\/(\d+)\/runs/)?.[1];
    if (id) return { workflow_runs: branchRuns[id] ?? [] };
    if (path.startsWith('/actions/runs?')) return { workflow_runs: commitRuns.length > 1 ? commitRuns.shift() : commitRuns[0] };
    throw new Error(`unexpected ${path}`);
  };
}
const workflows = [{ id: 1, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }, { id: 2, name: 'Mobile build', path: '.github/workflows/mobile-build.yml', state: 'active' }];

test('main polls until done, ignores its own run and times out', async () => {
  let now = T0;
  const env = { WORKFLOWS: 'CI', SHA, BRANCH: 'main', TIMEOUT_MINUTES: '2', GITHUB_RUN_ID: '42' };
  const tools = () => ({ clock: () => now, sleep: async (ms) => { now += ms; }, log() {} });
  const ok = await main(env, { ...tools(), gh: fakeGitHub({ heads: [SHA], workflows, commitRuns: [[run('CI', 'queued', null)], [run('CI', 'completed', 'success'), run('CI', 'in_progress', null, { id: 42, created_at: '2026-12-22T02:00:00Z' })]] }) });
  assert.equal(ok.state, 'pass');
  now = T0;
  const slow = await main(env, { ...tools(), gh: fakeGitHub({ heads: [SHA], workflows, commitRuns: [[run('CI', 'in_progress', null)]] }) });
  assert.equal(slow.state, 'timeout');
});

test('main ends early when the branch moves on', async () => {
  let now = T0;
  const env = { WORKFLOWS: 'CI', SHA, BRANCH: 'main' };
  const r = await main(env, { clock: () => now, sleep: async (ms) => { now += ms; }, log() {}, gh: fakeGitHub({ heads: [SHA, 'd'.repeat(40)], workflows, commitRuns: [[run('CI', 'in_progress', null)]] }) });
  assert.equal(r.state, 'superseded');
});

test('main uses the earlier branch run for a workflow that skipped this commit', async () => {
  const env = { WORKFLOWS: 'CI\nMobile build', SHA, BRANCH: 'main', DISCOVERY_GRACE_MINUTES: '0' };
  const branchRuns = { 2: [run('Mobile build', 'completed', 'failure', { head_sha: 'b'.repeat(40), created_at: '2026-12-22T00:30:00Z', updated_at: '2026-12-22T00:40:00Z' })] };
  const r = await main(env, { clock: () => T0 + 60_000, sleep: async () => {}, log() {}, gh: fakeGitHub({ heads: [SHA], workflows, commitRuns: [[run('CI', 'completed', 'success')]], branchRuns }) });
  assert.equal(r.state, 'fail');
});

test('main rejects bad input and unknown workflows', async () => {
  const gh = fakeGitHub({ heads: [SHA], workflows, commitRuns: [[]] });
  await assert.rejects(main({ WORKFLOWS: '', SHA, BRANCH: 'main' }, { gh }), /No workflows/);
  await assert.rejects(main({ WORKFLOWS: 'CI', SHA: 'abc', BRANCH: 'main' }, { gh }), /full commit hash/);
  await assert.rejects(main({ WORKFLOWS: 'Tests', SHA, BRANCH: 'main' }, { gh }), /No active workflow named "Tests"/);
});

test('github retries server errors but not client errors', async () => {
  let calls = 0;
  const flaky = async () => { calls++; return calls < 3 ? { ok: false, status: 502, text: async () => 'bad gateway' } : { ok: true, json: async () => ({ ok: 1 }) }; };
  assert.deepEqual(await github({ GITHUB_REPOSITORY: 'o/r' }, { fetchImpl: flaky, sleep: async () => {} })('/x'), { ok: 1 });
  calls = 0;
  const denied = async () => { calls++; return { ok: false, status: 403, text: async () => 'no' }; };
  await assert.rejects(github({ GITHUB_REPOSITORY: 'o/r' }, { fetchImpl: denied, sleep: async () => {} })('/x'), /403/);
  assert.equal(calls, 1);
});

test('runOf matches runs through their workflow id, whatever the run-name', () => {
  const wf = [{ id: 7, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }];
  assert.ok(runOf({ workflow_id: 7, name: 'CI for abc123' }, 'CI', wf));
  assert.ok(!runOf({ workflow_id: 8, name: 'CI' }, 'CI', wf));
  assert.ok(runOf({ name: 'CI' }, 'CI', undefined));
});

test('a missing run waits out the discovery grace before the fallback applies', () => {
  const prior = run('Mobile build', 'completed', 'success', { head_sha: 'b'.repeat(40), created_at: '2026-12-22T00:30:00Z' });
  const o = { failureGraceMs: 0, cutoff: T0, earlier: { 'Mobile build': [prior] }, discoveryGraceMs: 2 * 60_000 };
  assert.equal(evaluate([], ['Mobile build'], { ...o, now: T0 + 60_000 }).state, 'wait');
  assert.equal(evaluate([], ['Mobile build'], { ...o, now: T0 + 3 * 60_000 }).state, 'pass');
});

test('a pinned chain continues exact checks after main moves; no skipped or earlier result can pass', async () => {
  let now = T0;
  const env = { WORKFLOWS: 'CI', SHA, BRANCH: 'main', ON_SUPERSEDED: 'continue-exact', TIMEOUT_MINUTES: '1' };
  const tools = { clock: () => now, sleep: async ms => { now += ms; }, log() {} };
  const r = await main(env, { ...tools, gh: fakeGitHub({ heads: ['b'.repeat(40)], workflows, commitRuns: [[run('CI','queued',null)],[run('CI','completed','success')]] }) });
  assert.equal(r.state,'pass');
  assert.equal(evaluate([run('CI','completed','skipped')],['CI'],opts(T0,{exact:true})).state,'fail');
  now=T0;
  const missing=await main(env,{...tools,gh:fakeGitHub({heads:['b'.repeat(40)],workflows,commitRuns:[[]],branchRuns:{1:[run('CI','completed','success',{head_sha:'b'.repeat(40)})]}})});
  assert.equal(missing.state,'timeout');
});
