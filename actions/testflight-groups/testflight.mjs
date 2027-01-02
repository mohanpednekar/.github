// TestFlight group assignment for the shared ios-testflight workflow (run through action.yml beside this file).
// Never uploads, submits for review or touches an external group: it only places an
// already-uploaded build into the app's internal tester groups.
//
//   node testflight.mjs distribute <version> <build>   # after an upload: wait, then add to the dev group
//   node testflight.mjs promote-exact <version> <build>   # only a tested Dev build
//   node testflight.mjs promote-nightly                 # newest dev-group build into the nightly group
//
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, BUNDLE_ID, TESTFLIGHT_DEV_GROUP (internal group name),
// TESTFLIGHT_NIGHTLY_GROUP (for promote-nightly) and optionally
// TESTFLIGHT_WAIT_DEADLINE (epoch ms by which the dev group must list the build).
import { createPrivateKey, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const API = 'https://api.appstoreconnect.apple.com';
const POLL_MS = 30_000;
const versionPattern = /^\d+\.\d+\.\d+$/;
const numberPattern = /^[1-9]\d*$/;

export function groupMatches(groups, name, internal = true) {
  return groups.filter((g) => g.attributes.isInternalGroup === internal && g.attributes.name === name);
}

// Newest processed, unexpired build, by upload time.
export function newestValid(builds) {
  return builds
    .filter((b) => b.attributes.processingState === 'VALID' && b.attributes.expired === false)
    .sort((a, b) => Date.parse(b.attributes.uploadedDate) - Date.parse(a.attributes.uploadedDate))[0] ?? null;
}

export function newestAny(builds) {
  return [...builds].sort((a, b) => Date.parse(b.attributes.uploadedDate) - Date.parse(a.attributes.uploadedDate))[0] ?? null;
}

function token(env) {
  for (const name of ['ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_P8']) {
    if (!env[name]) throw new Error(`Missing ${name}.`);
  }
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'ES256', kid: env.ASC_KEY_ID, typ: 'JWT' });
  const body = b64({ iss: env.ASC_ISSUER_ID, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' });
  const key = createPrivateKey(env.ASC_KEY_P8);
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${signature.toString('base64url')}`;
}

// Preserve a bounded, complete HTTP error witness for the one reviewed
// rejected-write case. Missing/truncated/malformed bodies never qualify.
const ERROR_BYTES = 4096;
class AscHttpError extends Error {
  constructor(method, path, status, text, complete) {
    super(`App Store Connect ${method} ${path} failed: ${status} ${text.slice(0, 300)}`);
    this.method = method;
    this.path = path;
    this.status = status;
    this.responseText = complete ? text : null;
  }
}
async function boundedError(response) {
  if (!response.body) return { text: '', complete: true };
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)), complete: true };
      const remaining = ERROR_BYTES - size;
      if (value.byteLength > remaining) {
        chunks.push(Buffer.from(value.subarray(0, remaining)));
        await reader.cancel();
        return { text: Buffer.concat(chunks).toString('utf8'), complete: false };
      }
      chunks.push(Buffer.from(value)); size += value.byteLength;
    }
  } finally { reader.releaseLock(); }
}
function exactMissingBuild(error, method, path, id) {
  if (!(error instanceof AscHttpError) || error.method !== method || error.path !== path ||
      error.status !== 404 || typeof error.responseText !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return false;
  try {
    const payload = JSON.parse(error.responseText);
    // Match the observed standard ASCII error shape, stripping whitespace
    // outside strings only. This rejects duplicate/escaped keys, noncanonical
    // strings, non-JSON data, extra errors and ambiguous/mixed responses.
    const compact = error.responseText.replace(/"(?:\\.|[^"\\])*"|[ \t\r\n]+/g, m => m.startsWith('"') ? m : '');
    if (compact !== JSON.stringify(payload) || Object.keys(payload).join(',') !== 'errors' ||
        !Array.isArray(payload.errors) || payload.errors.length !== 1) return false;
    const item = payload.errors[0];
    return Object.keys(item).sort().join(',') === 'code,detail,id,status,title' &&
      typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 128 &&
      item.status === '404' && item.code === 'NOT_FOUND' &&
      item.title === 'The specified resource does not exist' &&
      item.detail === `There is no resource of type 'builds' with id '${id}'`;
  } catch { return false; }
}

export function client(env) {
  return async function asc(path, { method = 'GET', body, deadline } = {}) {
    let url = `${API}${path}`;
    const out = [];
    for (;;) {
      const remaining = deadline === undefined ? 30_000 : Math.min(30_000, deadline - Date.now());
      if (!(remaining > 0)) throw new Error('TestFlight distribution deadline reached.');
      const response = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token(env)}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(Math.max(1, Math.floor(remaining))),
      });
      if (!response.ok) {
        const { text, complete } = await boundedError(response);
        throw new AscHttpError(method, path, response.status, text, complete);
      }
      if (response.status === 204) return [];
      const json = await response.json();
      if (!Array.isArray(json.data)) return json.data;
      out.push(...json.data);
      if (method !== 'GET' || !json.links?.next) return out;
      url = json.links.next;
    }
  };
}

async function appId(asc, bundleId) {
  const apps = await asc(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&limit=2`);
  if (apps.length !== 1) throw new Error(`Expected one App Store Connect app for ${bundleId}, found ${apps.length}.`);
  return apps[0].id;
}

function required(env, name) {
  if (!env[name]) throw new Error(`Missing ${name}.`);
  return env[name];
}

async function internalGroup(asc, app, name) {
  const groups = groupMatches(await asc(`/v1/apps/${app}/betaGroups?limit=200`), name, true);
  if (groups.length !== 1) throw new Error(`Expected exactly one internal TestFlight group named "${name}" in App Store Connect.`);
  return groups[0];
}

const groupBuilds = (asc, group) => asc(`/v1/betaGroups/${group.id}/builds?limit=200`);

async function ensureInGroup(asc, group, buildId) {
  const listed = async () => (await groupBuilds(asc, group)).some((b) => b.id === buildId);
  if (await listed()) return true;
  // Apple automatically distributes all eligible builds to these groups. A manual POST
  // can return 422 before the automatic membership becomes visible; poll instead.
  if (group.attributes.hasAccessToAllBuilds === true) return false;
  try {
    await asc(`/v1/betaGroups/${group.id}/relationships/builds`, { method: 'POST', body: { data: [{ type: 'builds', id: buildId }] } });
  } catch (error) {
    if (!await listed()) throw error;
  }
  return listed();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Only distribute uses this recovery; Nightly and exact promotion retain
// their original one-attempt helper and existing admission rules.
const MAX_DISTRIBUTION_POSTS = 3;
export async function distribute(asc, env, version, number, timing = { now: Date.now, sleep }) {
  if (!versionPattern.test(version) || !numberPattern.test(number)) throw new Error('Need an exact version (x.y.z) and build number.');
  const { now, sleep: pause } = timing;
  const deadline = env.TESTFLIGHT_WAIT_DEADLINE === undefined || env.TESTFLIGHT_WAIT_DEADLINE === ''
    ? now() + 55 * 60_000 : Number(env.TESTFLIGHT_WAIT_DEADLINE);
  if (!Number.isSafeInteger(deadline)) throw new Error('Invalid TestFlight distribution deadline.');
  const appName = required(env, 'BUNDLE_ID');
  const groupName = required(env, 'TESTFLIGHT_DEV_GROUP');
  let newestObserved = null;
  const expired = () => now() >= deadline;
  const timeout = () => new Error(`${groupName} did not list ${version} (${number}) in time. ` +
    `Newest build observed in the group: ${newestObserved ? newestObserved.attributes.version : 'none observed'}.`);
  const bounded = async (path, options) => {
    if (expired()) throw timeout();
    const value = await asc(path, { ...options, deadline });
    if (expired()) throw timeout();
    return value;
  };
  const app = await appId(bounded, appName);
  const group = await internalGroup(bounded, app, groupName);
  const query = `/v1/builds?filter[app]=${app}&filter[version]=${number}&filter[preReleaseVersion.version]=${version}&limit=2`;
  const relation = `/v1/betaGroups/${group.id}/relationships/builds`;
  let targetId = null, writes = 0, acknowledged = false;
  let manualAllowed = group.attributes.hasAccessToAllBuilds === false;

  const listed = async () => {
    const builds = await groupBuilds(bounded, group);
    newestObserved = newestAny(builds);
    return builds.some(b => b.id === targetId);
  };
  const finish = () => console.log(`${groupName} lists ${version} (${number}).`);
  const currentGroup = async () => {
    const fresh = await internalGroup(bounded, app, groupName);
    if (fresh.id !== group.id) throw new Error('The internal Dev group identity changed.');
    if (typeof fresh.attributes.hasAccessToAllBuilds !== 'boolean') throw new Error('Internal Dev group distribution mode is unknown.');
    if (fresh.attributes.hasAccessToAllBuilds !== false) manualAllowed = false;
    return fresh;
  };
  function validateItem(b, direct = false) {
    if (direct && (b.type !== 'builds' || b.id !== targetId)) throw new Error('Direct build identity differs from selected build.');
    if (b.attributes?.version !== number || typeof b.id !== 'string' || !b.id)
      throw new Error('Exact App Store Connect build identity mismatch.');
    if (targetId !== null && b.id !== targetId) throw new Error('Exact App Store Connect build ID changed.');
    const state = b.attributes.processingState;
    if (state === 'INVALID' || state === 'FAILED') throw new Error(`Apple marked build ${version} (${number}) ${state}.`);
    if (state === 'VALID' && b.attributes.expired !== false) throw new Error('Exact App Store Connect build is expired or expiry is unknown.');
    return state;
  }
  async function directReady() {
    // Verify the resource itself, not just the list's possibly stale index.
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(targetId))
      throw new Error('Exact build has an invalid resource ID.');
    const path = `/v1/builds/${targetId}`;
    let exact;
    try { exact = await bounded(path); }
    catch (error) {
      if (exactMissingBuild(error, 'GET', path, targetId)) return false;
      throw error;
    }
    if (validateItem(exact, true) !== 'VALID') return false;
    const owner = await bounded(path + '/app');
    if (owner?.type !== 'apps' || owner.id !== app) throw new Error('Exact build belongs to a different app.');
    const prerelease = await bounded(path + '/preReleaseVersion');
    if (prerelease?.type !== 'preReleaseVersions' || typeof prerelease.id !== 'string' ||
        !prerelease.id || prerelease.attributes?.version !== version)
      throw new Error('Exact build belongs to a different prerelease version.');
    return true;
  }

  while (!expired()) {
    const builds = await bounded(query);
    if (builds.length > 1) throw new Error(`Ambiguous build ${version} (${number}) in App Store Connect.`);
    const state = builds[0] ? validateItem(builds[0]) : undefined;
    if (state === 'VALID') {
      if (targetId === null) targetId = builds[0].id;
      await currentGroup();
      if (await listed()) { finish(); return; }
      // A successful write may become visible later. It never authorizes
      // another POST. Automatic/unknown-mode groups are also GET-only.
      if (manualAllowed && !acknowledged && !expired() && await directReady()) {
        // Re-verify the exact app/group and absence immediately before each
        // possible write. No alternate build or group can be substituted.
        if (await appId(bounded, appName) !== app) throw new Error('The App Store Connect app identity changed.');
        await currentGroup();
        if (await listed()) { finish(); return; }
        if (manualAllowed && !expired()) {
          writes += 1;
          try {
            await bounded(relation, { method: 'POST', body: { data: [{ type: 'builds', id: targetId }] } });
            acknowledged = true;
          } catch (error) {
            // Existing lost-response readback remains; absence after an
            // ambiguous write is NOT evidence that it did not happen.
            if (!expired() && await listed()) { finish(); return; }
            if (!exactMissingBuild(error, 'POST', relation, targetId) || writes >= MAX_DISTRIBUTION_POSTS) throw error;
            // Only the exact explicit missing-build rejection may become
            // eligible after a later fresh direct resource and membership read.
          }
          if (acknowledged && !expired() && await listed()) { finish(); return; }
        }
      }
    }
    console.log(`Waiting for ${version} (${number}): ${state ?? 'not listed yet'}.`);
    if (!expired()) await pause(Math.min(POLL_MS, deadline - now()));
  }
  throw timeout();
}

export async function promoteNightly(asc, env) {
  const app = await appId(asc, required(env, 'BUNDLE_ID'));
  const dev = await internalGroup(asc, app, required(env, 'TESTFLIGHT_DEV_GROUP'));
  const nightly = await internalGroup(asc, app, required(env, 'TESTFLIGHT_NIGHTLY_GROUP'));
  if (nightly.attributes.hasAccessToAllBuilds !== false) {
    throw new Error(`Turn off automatic distribution for "${nightly.attributes.name}" so it only gets the nightly build.`);
  }
  const target = newestValid(await groupBuilds(asc, dev));
  if (!target) {
    console.log(`No valid build in ${dev.attributes.name} yet.`);
    return;
  }
  if (!await ensureInGroup(asc, nightly, target.id)) throw new Error(`${nightly.attributes.name} has not listed build ${target.attributes.version}.`);
  console.log(`${nightly.attributes.name} has build ${target.attributes.version}.`);
}


export async function promoteExact(asc, env, version, number) {
  if (!versionPattern.test(version) || !numberPattern.test(number)) throw new Error('Need an exact version (x.y.z) and build number.');
  const app = await appId(asc, required(env, 'BUNDLE_ID'));
  const dev = await internalGroup(asc, app, required(env, 'TESTFLIGHT_DEV_GROUP'));
  const nightly = await internalGroup(asc, app, required(env, 'TESTFLIGHT_NIGHTLY_GROUP'));
  if (dev.id === nightly.id || nightly.attributes.hasAccessToAllBuilds !== false) {
    throw new Error('Nightly must be a different internal group with automatic distribution off.');
  }
  const builds = await asc(`/v1/builds?filter[app]=${app}&filter[preReleaseVersion.platform]=IOS&filter[version]=${number}&filter[preReleaseVersion.version]=${version}&limit=2`);
  if (builds.length !== 1 || builds[0].attributes.version !== number ||
      builds[0].attributes.processingState !== 'VALID' || builds[0].attributes.expired !== false ||
      builds[0].attributes.buildAudienceType !== 'INTERNAL_ONLY')
    throw new Error(`The tested build ${version} (${number}) is not uniquely available and valid.`);
  const target=builds[0];
  if (!(await groupBuilds(asc, dev)).some(b => b.id === target.id))
    throw new Error(`The tested build ${version} (${number}) is not in the Dev group.`);
  if (!await ensureInGroup(asc, nightly, target.id)) throw new Error(`Nightly has not listed ${version} (${number}).`);
  console.log(`${nightly.attributes.name} has tested build ${version} (${number}).`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const asc = client(process.env);
  const run = command === 'distribute' ? distribute(asc, process.env, ...args)
    : command === 'promote-exact' ? promoteExact(asc, process.env, ...args)
    : command === 'promote-nightly' ? promoteNightly(asc, process.env)
    : Promise.reject(new Error(`Unknown command: ${command}`));
  run.catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
