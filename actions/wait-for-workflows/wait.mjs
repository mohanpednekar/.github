// Post-merge gate for publishing (run through action.yml beside this file).
// Waits until the named workflows have passed for one commit and fails otherwise, so a build can be
// made alongside the slower post-merge checks but only published after them.
//
//   node wait.mjs
//
// Env: GH_TOKEN, GITHUB_REPOSITORY, SHA, WORKFLOWS (names or file names, one per line or comma-separated),
// BRANCH (the branch that ships), optional GITHUB_API_URL, GITHUB_RUN_ID (never waits on itself),
// GITHUB_OUTPUT, EVENT (default push), TIMEOUT_MINUTES (default 60), FAILURE_GRACE_MINUTES (default 0:
// how long a failed run may still be re-run before it counts as failed), DISCOVERY_GRACE_MINUTES
// (default 2: how long after the commit's first run a missing run may still be on its way).
//
// A workflow with no run on the commit (a path filter skipped it) is judged by its newest run on BRANCH
// from before this commit: that run covers this commit's code, so it has to have passed too. A listed
// name that matches no active workflow fails the gate, so a typo or a rename can't publish unchecked.
// When BRANCH moves past the commit, the wait ends early with result=superseded: the newer commit's
// run ships instead. That fails the step unless ON_SUPERSEDED=skip, for callers that read `result`.
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const POLL_MS = 30_000;
const PASSING = new Set(['success', 'skipped', 'neutral']);

export function parseNames(text) {
  return [...new Set(String(text ?? '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];
}

// A workflow belongs to `name` when its name matches, or its file name does (ci.yml).
export function matches(item, name) {
  return item.name === name || (item.path ?? '').split('/').pop() === name;
}

// A run belongs to `name` through its workflow (so a custom run-name still matches).
export function runOf(run, name, workflows) {
  const workflow = workflows?.find((w) => w.state === 'active' && matches(w, name));
  return workflow && run.workflow_id !== undefined ? run.workflow_id === workflow.id : matches(run, name);
}

const created = (r) => Date.parse(r.created_at);

// Newest attempt of the newest run.
export function newest(runs) {
  return [...runs].sort((a, b) => created(b) - created(a) || (b.run_attempt ?? 1) - (a.run_attempt ?? 1))[0] ?? null;
}

// Names that match no active workflow.
export function unknownNames(workflows, names) {
  const active = workflows.filter((w) => w.state === 'active');
  return names.filter((name) => !active.some((w) => matches(w, name)));
}

function judge(name, run, { now, failureGraceMs, exact = false }, via = '') {
  if (run.status !== 'completed') return { state: 'wait', line: `${name}${via}: ${run.status} (${run.html_url})` };
  if (exact ? run.conclusion === 'success' : PASSING.has(run.conclusion)) return { state: 'pass', line: `${name}${via}: ${run.conclusion}` };
  if (now - Date.parse(run.updated_at) < failureGraceMs) {
    return { state: 'wait', line: `${name}${via}: ${run.conclusion}, waiting in case it is re-run (${run.html_url})` };
  }
  return { state: 'fail', line: `${name}${via}: ${run.conclusion} (${run.html_url})` };
}

// runs: this commit's runs. earlier(name): the workflow's runs on the branch, for a name with none here.
// cutoff: when this commit's runs were created; an earlier run is one created before it.
// discoveryGraceMs: how long after the commit's first run (cutoff) a missing run may still appear.
export function evaluate(runs, names, { now, failureGraceMs, earlier = {}, cutoff = now, workflows, discoveryGraceMs = 0, exact = false }) {
  const lines = [];
  let waiting = false;
  let failed = false;
  for (const name of names) {
    const own = newest(runs.filter((r) => runOf(r, name, workflows)));
    let result;
    if (own) {
      result = judge(name, own, { now, failureGraceMs, exact });
    } else if (exact || now - cutoff < discoveryGraceMs) {
      result = { state: 'wait', line: `${name}: no run on this commit yet` };
    } else {
      const before = newest((earlier[name] ?? []).filter((r) => created(r) <= cutoff));
      result = before
        ? judge(name, before, { now, failureGraceMs }, ` (didn't run on this commit; newest earlier run, ${String(before.head_sha).slice(0, 7)})`)
        : { state: 'pass', line: `${name}: has never run on this branch, not blocking` };
    }
    if (result.state === 'wait') waiting = true;
    if (result.state === 'fail') failed = true;
    lines.push(result.line);
  }
  return { state: failed ? 'fail' : waiting ? 'wait' : 'pass', lines };
}

export function github(env, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  return async function gh(path) {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetchImpl(`${api}/repos/${env.GITHUB_REPOSITORY}${path}`, {
          headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(30_000),
        });
        if (response.ok) return await response.json();
        const error = new Error(`GitHub ${path} failed: ${response.status} ${(await response.text()).slice(0, 300)}`);
        if (response.status < 500 && response.status !== 429) throw Object.assign(error, { final: true });
        throw error;
      } catch (error) {
        if (error.final || attempt >= 4) throw error;
        await sleep(5_000 * attempt);
      }
    }
  };
}

async function allPages(gh, path, key) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const body = await gh(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    out.push(...body[key]);
    if (body[key].length < 100) break;
  }
  return out;
}

export async function main(env = process.env, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = Date.now, gh = github(env), log = console.log } = {}) {
  const names = parseNames(env.WORKFLOWS);
  if (!names.length) throw new Error('No workflows to wait for.');
  if (!/^[0-9a-f]{40}$/.test(env.SHA ?? '')) throw new Error(`SHA must be a full commit hash, got "${env.SHA}".`);
  if (!env.BRANCH) throw new Error('BRANCH is required.');
  const event = encodeURIComponent(env.EVENT || 'push');
  const branch = encodeURIComponent(env.BRANCH);
  const workflows = await allPages(gh, '/actions/workflows', 'workflows');
  const unknown = unknownNames(workflows, names);
  if (unknown.length) throw new Error(`No active workflow named ${unknown.map((n) => `"${n}"`).join(', ')}.`);
  const minutes = (value, fallback) => (value === undefined || value === '' ? fallback : Number(value)) * 60_000;
  const deadline = clock() + minutes(env.TIMEOUT_MINUTES, 60);
  const failureGraceMs = minutes(env.FAILURE_GRACE_MINUTES, 0);
  const discoveryGraceMs = minutes(env.DISCOVERY_GRACE_MINUTES, 2);
  const self = String(env.GITHUB_RUN_ID ?? '');
  // With no other run on the commit, this run's own start bounds what counts as earlier.
  const selfCreated = self ? created(await gh(`/actions/runs/${self}`)) : clock();
  const exact = env.ON_SUPERSEDED === 'continue-exact';
  let last = '';
  for (;;) {
    if (!exact) {
      const head = await gh(`/commits/${branch}`);
      if (head.sha !== env.SHA) {
        return { state: 'superseded', lines: [`${env.BRANCH} moved on to ${head.sha}; that commit's run ships instead.`] };
      }
    }
    const runs = (await allPages(gh, `/actions/runs?head_sha=${env.SHA}&event=${event}&branch=${branch}`, 'workflow_runs'))
      .filter((r) => String(r.id) !== self);
    const cutoff = runs.length ? Math.min(...runs.map(created)) : selfCreated;
    const earlier = {};
    for (const name of names) {
      if (exact || runs.some((r) => runOf(r, name, workflows))) continue;
      const workflow = workflows.find((w) => w.state === 'active' && matches(w, name));
      earlier[name] = (await gh(`/actions/workflows/${workflow.id}/runs?branch=${branch}&event=${event}&per_page=30`)).workflow_runs
        .filter((r) => String(r.id) !== self && r.head_sha !== env.SHA);
    }
    const result = evaluate(runs, names, { now: clock(), failureGraceMs, earlier, cutoff, workflows, discoveryGraceMs, exact });
    const text = result.lines.join('\n');
    if (text !== last) { log(text); last = text; }
    if (result.state !== 'wait') return result;
    if (clock() >= deadline) return { state: 'timeout', lines: result.lines };
    await sleep(POLL_MS);
  }
}

export async function cli(env = process.env) {
  try {
    const result = await main(env);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `result=${result.state}\n`);
    if (result.state === 'pass') {
      console.log('Post-merge checks passed; publishing can go ahead.');
    } else if (result.state === 'superseded' && env.ON_SUPERSEDED === 'skip') {
      console.log(`::notice::${result.lines.join(' ')} Skip publishing (result=superseded).`);
    } else if (result.state === 'superseded') {
      console.log(`::error::${result.lines.join(' ')} This build is not published.`);
      process.exitCode = 1;
    } else {
      const why = result.state === 'timeout' ? 'did not finish in time' : 'did not pass';
      console.log(`::error::Post-merge checks ${why}, so this build is not published:%0A${result.lines.join('%0A')}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await cli();
