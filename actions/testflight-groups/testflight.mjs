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

export function client(env) {
  return async function asc(path, { method = 'GET', body } = {}) {
    let url = `${API}${path}`;
    const out = [];
    for (;;) {
      const response = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token(env)}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        throw new Error(`App Store Connect ${method} ${path} failed: ${response.status} ${(await response.text()).slice(0, 300)}`);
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

export async function distribute(asc, env, version, number) {
  if (!versionPattern.test(version) || !numberPattern.test(number)) throw new Error('Need an exact version (x.y.z) and build number.');
  const deadline = Number(env.TESTFLIGHT_WAIT_DEADLINE) || Date.now() + 55 * 60_000;
  const app = await appId(asc, required(env, 'BUNDLE_ID'));
  const group = await internalGroup(asc, app, required(env, 'TESTFLIGHT_DEV_GROUP'));
  const query = `/v1/builds?filter[app]=${app}&filter[version]=${number}&filter[preReleaseVersion.version]=${version}&limit=2`;
  while (Date.now() < deadline) {
    const builds = await asc(query);
    if (builds.length > 1) throw new Error(`Ambiguous build ${version} (${number}) in App Store Connect.`);
    const state = builds[0]?.attributes.processingState;
    if (state === 'FAILED' || state === 'INVALID') throw new Error(`Apple marked build ${version} (${number}) ${state}.`);
    if (state === 'VALID' && await ensureInGroup(asc, group, builds[0].id)) {
      console.log(`${group.attributes.name} lists ${version} (${number}).`);
      return;
    }
    console.log(`Waiting for ${version} (${number}): ${state ?? 'not listed yet'}.`);
    await sleep(POLL_MS);
  }
  const newest = newestAny(await groupBuilds(asc, group));
  throw new Error(`${group.attributes.name} did not list ${version} (${number}) in time. ` +
    `Newest build in the group: ${newest ? newest.attributes.version : 'none'}.`);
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
