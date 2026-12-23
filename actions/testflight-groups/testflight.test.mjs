import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { groupMatches, newestValid, newestAny, client, distribute, promoteExact } from './testflight.mjs';

const build = (id, state, uploadedDate, expired = false) => ({ id, attributes: { version: id, processingState: state, uploadedDate, expired } });

test('groupMatches picks internal groups by exact name', () => {
  const groups = [
    { attributes: { name: 'Example Dev', isInternalGroup: true } },
    { attributes: { name: 'Example Dev', isInternalGroup: false } },
    { attributes: { name: 'Other', isInternalGroup: true } },
  ];
  assert.equal(groupMatches(groups, 'Example Dev').length, 1);
  assert.equal(groupMatches(groups, 'Example Dev', false).length, 1);
  assert.equal(groupMatches(groups, 'example dev').length, 0);
});

test('newestValid skips processing and expired builds', () => {
  const builds = [
    build('3', 'PROCESSING', '2026-12-21T03:00:00Z'),
    build('2', 'VALID', '2026-12-21T02:00:00Z', true),
    build('1', 'VALID', '2026-12-21T01:00:00Z'),
  ];
  assert.equal(newestValid(builds).id, '1');
  assert.equal(newestAny(builds).id, '3');
  assert.equal(newestValid([]), null);
});

test('client signs an ES256 token App Store Connect accepts', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  let auth;
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    auth = init.headers.Authorization;
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  };
  try {
    const env = { ASC_KEY_ID: 'KEY', ASC_ISSUER_ID: 'ISS', ASC_KEY_P8: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
    await client(env)('/v1/apps');
  } finally {
    globalThis.fetch = original;
  }
  const [head, body, sig] = auth.replace('Bearer ', '').split('.');
  assert.equal(JSON.parse(Buffer.from(head, 'base64url')).kid, 'KEY');
  assert.equal(JSON.parse(Buffer.from(body, 'base64url')).aud, 'appstoreconnect-v1');
  assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('distribute names the newest group build on timeout', async () => {
  const calls = [];
  const asc = async (path, { method = 'GET' } = {}) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith('/v1/apps?')) return [{ id: 'app' }];
    if (path.includes('/betaGroups?')) return [{ id: 'dev', attributes: { name: 'Example Dev', isInternalGroup: true } }];
    if (path.startsWith('/v1/betaGroups/dev/builds')) return [build('7', 'VALID', '2026-12-20T00:00:00Z')];
    return [];
  };
  await assert.rejects(
    distribute(asc, { BUNDLE_ID: 'b', TESTFLIGHT_DEV_GROUP: 'Example Dev', TESTFLIGHT_WAIT_DEADLINE: String(Date.now() - 1) }, '0.1.0', '9'),
    /did not list 0\.1\.0 \(9\) in time\. Newest build in the group: 7/,
  );
  await assert.rejects(distribute(asc, { BUNDLE_ID: 'b' }, '0.1', '9'), /exact version/);
  await assert.rejects(distribute(asc, { BUNDLE_ID: 'b' }, '0.1.0', '9'), /Missing TESTFLIGHT_DEV_GROUP/);
});

test('automatic Dev group waits for Apple membership without manual POST', async () => {
  const calls = [];
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => original(fn, 0);
  let reads = 0;
  const asc = async (path, { method = 'GET' } = {}) => {
    calls.push(method);
    if (path.startsWith('/v1/apps?')) return [{ id: 'app' }];
    if (path.includes('/betaGroups?')) return [{ id: 'dev', attributes: { name: 'Example Dev', isInternalGroup: true, hasAccessToAllBuilds: true } }];
    if (path.startsWith('/v1/betaGroups/dev/builds')) return ++reads === 1 ? [] : [build('9', 'VALID', '2026-12-21T00:00:00Z')];
    return [build('9', 'VALID', '2026-12-21T00:00:00Z')];
  };
  try {
    await distribute(asc, { BUNDLE_ID: 'b', TESTFLIGHT_DEV_GROUP: 'Example Dev' }, '0.1.0', '9');
    assert.equal(reads, 2);
    assert.ok(calls.every(method => method === 'GET'));
  } finally { globalThis.setTimeout = original; }
});

function exactFixture({missing=false,expired=false,automatic=false,external=false}={}) {
  const writes=[], old=build('9','VALID','2026-12-21T00:00:00Z',expired), newer=build('10','VALID','2026-12-22T00:00:00Z');
  old.attributes.buildAudienceType=external?'APP_STORE_ELIGIBLE':'INTERNAL_ONLY';
  let nightly=[];
  const asc=async(path,{method='GET',body}={})=>{
    if(path.startsWith('/v1/apps?')) return [{id:'app'}];
    if(path.includes('/betaGroups?')) return [
      {id:'dev',attributes:{name:'Example Dev',isInternalGroup:true}},
      {id:'night',attributes:{name:'Example Nightly',isInternalGroup:true,hasAccessToAllBuilds:automatic}}];
    if(path.startsWith('/v1/builds?')) {
      assert.match(path,/filter\[version\]=9&filter\[preReleaseVersion.version\]=0\.1\.0/);return [old];
    }
    if(path.startsWith('/v1/betaGroups/dev/builds')) return missing?[newer]:[old,newer];
    if(path.startsWith('/v1/betaGroups/night/builds')) return nightly;
    if(method==='POST') {writes.push(body.data[0].id);nightly=[old];return []}
    throw Error(path);
  };
  return {asc,writes,env:{BUNDLE_ID:'b',TESTFLIGHT_DEV_GROUP:'Example Dev',TESTFLIGHT_NIGHTLY_GROUP:'Example Nightly'}};
}
test('exact promotion never picks newer Dev, is idempotent and verifies membership',async()=>{
  const f=exactFixture();
  await promoteExact(f.asc,f.env,'0.1.0','9');
  await promoteExact(f.asc,f.env,'0.1.0','9');
  assert.deepEqual(f.writes,['9']);
});
test('exact promotion refuses expired, missing Dev membership, or auto-distribution',async()=>{
  for(const opts of [{missing:true},{expired:true},{automatic:true},{external:true}]) {
    const f=exactFixture(opts);
    await assert.rejects(promoteExact(f.asc,f.env,'0.1.0','9'));
    assert.deepEqual(f.writes,[]);
  }
});
