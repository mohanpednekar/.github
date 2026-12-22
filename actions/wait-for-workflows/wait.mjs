// Post-merge gate for publishing (run through action.yml beside this file).
// Waits until the named workflows have finished on one commit and fails unless each one passed,
// so a build can be made alongside the slower post-merge checks but only published after them.
//
//   node wait.mjs
//
// Env: GH_TOKEN, GITHUB_REPOSITORY, SHA, WORKFLOWS (names or file names, one per line or comma-separated),
// optional GITHUB_API_URL, EVENT (default push), TIMEOUT_MINUTES (default 60),
// MISSING_GRACE_MINUTES (default 5: a workflow with no run on the commit by then didn't trigger, so it
// doesn't block), FAILURE_GRACE_MINUTES (default 0: how long a failed run may still be re-run before
// it counts as failed).
import { pathToFileURL } from 'node:url';

const POLL_MS = 30_000;
const PASSING = new Set(['success', 'skipped', 'neutral']);

export function parseNames(text) {
  return [...new Set(String(text ?? '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];
}

// A run belongs to `name` when its workflow name matches, or its file name does (ci.yml).
export function matches(run, name) {
  return run.name === name || (run.path ?? '').split('/').pop() === name;
}

// Newest attempt of the newest run for the workflow.
export function newestRun(runs, name) {
  return runs
    .filter((r) => matches(r, name))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || (b.run_attempt ?? 1) - (a.run_attempt ?? 1))[0] ?? null;
}

// pass: every workflow passed or never ran; fail: one finished without passing; wait: otherwise.
export function evaluate(runs, names, { now, startedAt, missingGraceMs, failureGraceMs }) {
  const lines = [];
  let waiting = false;
  let failed = false;
  for (const name of names) {
    const run = newestRun(runs, name);
    if (!run) {
      if (now - startedAt >= missingGraceMs) {
        lines.push(`${name}: didn't run on this commit, not blocking`);
      } else {
        waiting = true;
        lines.push(`${name}: not started yet`);
      }
      continue;
    }
    if (run.status !== 'completed') {
      waiting = true;
      lines.push(`${name}: ${run.status} (${run.html_url})`);
    } else if (PASSING.has(run.conclusion)) {
      lines.push(`${name}: ${run.conclusion}`);
    } else if (now - Date.parse(run.updated_at) < failureGraceMs) {
      waiting = true;
      lines.push(`${name}: ${run.conclusion}, waiting in case it is re-run (${run.html_url})`);
    } else {
      failed = true;
      lines.push(`${name}: ${run.conclusion} (${run.html_url})`);
    }
  }
  return { state: failed ? 'fail' : waiting ? 'wait' : 'pass', lines };
}

async function fetchRuns(env) {
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const event = env.EVENT || 'push';
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const url = `${api}/repos/${env.GITHUB_REPOSITORY}/actions/runs?head_sha=${env.SHA}&event=${encodeURIComponent(event)}&per_page=100&page=${page}`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub ${url} failed: ${response.status} ${(await response.text()).slice(0, 300)}`);
    const body = await response.json();
    out.push(...body.workflow_runs);
    if (body.workflow_runs.length < 100) break;
  }
  return out;
}

export async function main(env = process.env, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = Date.now, getRuns = fetchRuns, log = console.log } = {}) {
  const names = parseNames(env.WORKFLOWS);
  if (!names.length) throw new Error('No workflows to wait for.');
  if (!/^[0-9a-f]{40}$/.test(env.SHA ?? '')) throw new Error(`SHA must be a full commit hash, got "${env.SHA}".`);
  const minutes = (value, fallback) => (value === undefined || value === '' ? fallback : Number(value)) * 60_000;
  const startedAt = clock();
  const deadline = startedAt + minutes(env.TIMEOUT_MINUTES, 60);
  const options = { startedAt, missingGraceMs: minutes(env.MISSING_GRACE_MINUTES, 5), failureGraceMs: minutes(env.FAILURE_GRACE_MINUTES, 0) };
  let last = '';
  for (;;) {
    const result = evaluate(await getRuns(env), names, { ...options, now: clock() });
    const text = result.lines.join('\n');
    if (text !== last) { log(text); last = text; }
    if (result.state !== 'wait') return result;
    if (clock() >= deadline) return { state: 'timeout', lines: result.lines };
    await sleep(POLL_MS);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const result = await main();
    if (result.state === 'pass') {
      console.log('Post-merge checks passed; publishing can go ahead.');
    } else {
      const why = result.state === 'timeout' ? 'did not finish in time' : 'did not pass';
      console.log(`::error::Post-merge checks ${why}, so this build is not published:%0A${result.lines.join('%0A')}`);
      process.exit(1);
    }
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exit(1);
  }
}
