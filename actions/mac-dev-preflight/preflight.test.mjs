import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalDevCheck, cli } from './preflight.mjs';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const sha='a'.repeat(40),other='b'.repeat(40);
const identity={repository:'mohanpednekar/tens',workflow:'store-release.yml',queueId:'test',sha,runId:'10',runAttempt:'2'};
function fixture(){
  const a={repository:identity.repository,workflow:identity.workflow,queueId:'test',sha,
    key:identity.repository+':dev',slot:sha,runId:10,runAttempt:2};
  let state={active:a};
  const reads=[];
  const api={identity,readState:async()=>state,head:async()=>{reads.push('head');return sha},
    green:async()=>{reads.push('green');return true}};
  return {a,api,reads,set state(value){state=value},check:()=>finalDevCheck(api)};
}
test('final automatic check allows exact green and reads main after proof',async()=>{
  const f=fixture();assert.deepEqual(await f.check(),{ship:true,reason:'ready'});
  assert.deepEqual(f.reads,['head','green','head']);
  f.api.head=async()=>other;assert.deepEqual(await f.check(),{ship:false,reason:'superseded'});
});
test('branch move during proof, missing/red proof and API outages defer without archive',async()=>{
  const f=fixture();let count=0;
  f.api.head=async()=>++count===1?sha:other;
  assert.deepEqual(await f.check(),{ship:false,reason:'superseded'});
  f.api.head=async()=>sha;f.api.green=async()=>false;
  assert.deepEqual(await f.check(),{ship:false,reason:'unverified'});
  f.api.green=async()=>{throw Error('provider');};
  assert.deepEqual(await f.check(),{ship:false,reason:'unverified'});
  f.api.head=async()=>{throw Error('provider');};
  assert.deepEqual(await f.check(),{ship:false,reason:'unverified'});
});
test('manual pin bypasses current head and green without bypassing exact admission',async()=>{
  const f=fixture();f.a.key='manual:77';f.a.manual={id:'77',repository:identity.repository,task:'candidate'};
  assert.deepEqual(await f.check(),{ship:true,reason:'manual'});assert.deepEqual(f.reads,[]);
  f.a.runAttempt=1;await assert.rejects(f.check(),/exact active admission/);
});
test('changed grant after proof, malformed key, wrong slot or attempt fail closed',async()=>{
  let f=fixture();f.api.green=async()=>{f.state={active:null};return true};
  await assert.rejects(f.check(),/exact active admission/);
  f=fixture();f.a.slot=other;await assert.rejects(f.check(),/Unrecognized grant/);
  f=fixture();f.a.key='manual:77';await assert.rejects(f.check(),/Unrecognized grant/);
  f=fixture();f.a.runAttempt=1;await assert.rejects(f.check(),/exact active admission/);
});
test('CLI emits explicit no-archive outcome for real admitted automatic source that moved',async()=>{
  const f=fixture(),dir=await mkdtemp(join(tmpdir(),'dev-preflight-')),out=join(dir,'out');
  const original=globalThis.fetch;
  const calls=[];
  globalThis.fetch=async url=>{
    calls.push(url);
    const data=url.includes('mac-queue-state.json')?{content:Buffer.from(JSON.stringify({active:f.a})).toString('base64')}:{sha:other};
    return {ok:true,json:async()=>data};
  };
  try {
    const env={EXPECTED_SHA:sha,GITHUB_SHA:sha,GITHUB_REF:'refs/heads/main',
      GITHUB_WORKFLOW_REF:'mohanpednekar/tens/.github/workflows/store-release.yml@refs/heads/main',
      QUEUE_ID:'test',GITHUB_RUN_ID:'10',GITHUB_RUN_ATTEMPT:'2',GITHUB_REPOSITORY:identity.repository,
      GITHUB_TOKEN:'test-only',GITHUB_OUTPUT:out};
    await cli(env);
    assert.equal(await readFile(out,'utf8'),'ship=false\nreason=superseded\n');
    assert.equal(calls.length,3);assert.ok(calls[1].endsWith('/commits/main'));
    await assert.rejects(cli({...env,EXPECTED_SHA:other}),/source does not match/);
  } finally {globalThis.fetch=original;await rm(dir,{recursive:true,force:true});}
});

test('actual reusable plan gates the archive and emits a separate Linux deferral marker',async()=>{
  const source=await readFile(new URL('../../.github/workflows/ios-testflight.yml',import.meta.url),'utf8');
  const plan=source.split('\n  plan:')[1].split('\n  dev-deferred:')[0];
  const marker=source.split('\n  dev-deferred:')[1].split('\n  upload:')[0];
  const upload=source.split('\n  upload:')[1].split('\n  nightly:')[0];
  assert.match(source,/final-dev-recheck:[\s\S]*?default: false/);
  assert.match(plan,/steps\.plan\.outputs\.upload == 'true' && \(!inputs\.final-dev-recheck \|\| steps\.latest\.outputs\.ship == 'true'\)/);
  assert.match(plan,/if: inputs\.final-dev-recheck && steps\.plan\.outputs\.upload == 'true'\n\s+uses: mohanpednekar\/\.github\/actions\/mac-dev-preflight@c0d77a668d6353e35ab4d1fc9d43cda1a06c0b56/);
  assert.match(marker,/needs: plan\n\s+if: needs\.plan\.outputs\.deferred == 'true'\n\s+runs-on: ubuntu-latest/);
  assert.match(upload,/needs: plan\n\s+if: needs\.plan\.outputs\.upload == 'true'/);
});
