import {test} from 'node:test';
import assert from 'node:assert/strict';
import {admitted,waitForAdmission,readQueueState} from './admission.mjs';
const identity={repository:'owner/app',workflow:'dev.yml',sha:'abc',queueId:'unique',runId:'12',runAttempt:'1'};
const state={active:{...identity,runId:12}};
test('exact repository, workflow, SHA, request ID and run ID bind admission',()=>{
  assert.equal(admitted(state,identity),true);
  for(const k of Object.keys(identity)) assert.equal(admitted(state,{...identity,[k]:'wrong'}),false,k);
  assert.equal(admitted({active:null},identity),false);
});
test('waits for dispatch acknowledgment then grants only the exact run',async()=>{
  let count=0;
  await waitForAdmission({identity,read:async()=>++count===1?{active:{...identity,runId:undefined}}:state,sleep:async()=>{}});
  assert.equal(count,2);
});
test('wrong run, deleted lease, missing ID, and failed API cannot admit',async()=>{
  for(const s of [{active:null},{active:{...state.active,runId:13}}])
    await assert.rejects(waitForAdmission({identity,read:async()=>s,sleep:async()=>{}}),/No matching/);
  await assert.rejects(waitForAdmission({identity:{...identity,queueId:''},read:async()=>state}),/Use the shared/);
  await assert.rejects(waitForAdmission({identity,read:async()=>{throw Error('API failure')}}),/API failure/);
});

test('retained successful admission from an older attempt never grants a manual rerun',()=>{
  assert.equal(admitted(state,{...identity,runAttempt:'2'}),false);
  assert.equal(admitted({active:{...state.active,retryAttempt:2}},{...identity,runAttempt:'2'}),true);
});


test('Studio caller reads only the Studio authoritative state, with scoped public fallback',async()=>{
  const calls=[];const fetcher=async(url,init)=>{
    calls.push([url,init.headers.Authorization]);
    return calls.length===1?{ok:false,status:403}:{ok:true,json:async()=>({encoding:'base64',content:Buffer.from(JSON.stringify(state)).toString('base64')})};
  };
  assert.deepEqual(await readQueueState('Mohan-Pednekar-Studio/pentastellar','test-only',fetcher),state);
  const url='https://api.github.com/repos/Mohan-Pednekar-Studio/ci-orchestrator/contents/mac-queue-state.json?ref=mac-queue-state';
  assert.deepEqual(calls,[[url,'Bearer test-only'],[url,undefined]]);
  await assert.rejects(readQueueState('Mohan-Pednekar-Studio/unreviewed','test-only',fetcher),/Unregistered/);
  assert.equal(calls.length,2);
  await assert.rejects(readQueueState('Mohan-Pednekar-Studio/tens','test-only',async()=>({ok:false,status:503})),/503/);
});

test('prospective Puzzall caller cannot acquire a predecessor lease or another registered identity',async()=>{
  const previous='mohanpednekar/pentastellar',next='mohanpednekar/puzzall';
  const oldIdentity={...identity,repository:previous};
  const oldState={active:{...oldIdentity,runId:12}};
  const newIdentity={...oldIdentity,repository:next};
  assert.equal(admitted(oldState,oldIdentity),true);
  assert.equal(admitted(oldState,newIdentity),false);
  await assert.rejects(waitForAdmission({identity:newIdentity,read:async()=>oldState,attempts:1,sleep:async()=>{}}),/No matching/);
  const newState={active:{...newIdentity,runId:12}};
  assert.equal(admitted(newState,oldIdentity),false);
  assert.equal(admitted(newState,newIdentity),true);
});

test('Studio Puzzall reads the same central state and cannot consume a personal Puzzall grant',async()=>{
  const prior='mohanpednekar/puzzall',repo='Mohan-Pednekar-Studio/puzzall';
  const oldIdentity={...identity,repository:prior},newIdentity={...identity,repository:repo};
  const oldState={active:{...oldIdentity,runId:12}},newState={active:{...newIdentity,runId:12}};
  const calls=[];
  const fetcher=async url=>{calls.push(url);return {ok:true,json:async()=>({encoding:'base64',content:Buffer.from(JSON.stringify(newState)).toString('base64')})}};
  assert.deepEqual(await readQueueState(repo,'test-only',fetcher),newState);
  assert.deepEqual(calls,['https://api.github.com/repos/Mohan-Pednekar-Studio/ci-orchestrator/contents/mac-queue-state.json?ref=mac-queue-state']);
  assert.equal(admitted(oldState,newIdentity),false);
  assert.equal(admitted(newState,oldIdentity),false);
  assert.equal(admitted(newState,newIdentity),true);
  await assert.rejects(waitForAdmission({identity:newIdentity,read:async()=>oldState,attempts:1,sleep:async()=>{}}),/No matching/);
});

test('optional Nightly recovery binds receipt token to exact registered daily lease; ordinary claims cannot omit or invent it',()=>{
  const token='42:1:123:'+ 'a'.repeat(64)+':1798810000000';
  const registered={...identity,repository:'Mohan-Pednekar-Studio/tens',workflow:'native-validation.yml'};
  const canonical={active:{...registered,runId:12,key:registered.repository+':nightly'}};
  const recovery={active:{...canonical.active,recoveryDevReceipt:token}};
  const claim={...registered,recoveryDevReceipt:token};
  assert.equal(admitted(recovery,claim),true);
  assert.equal(admitted(recovery,registered),false);
  assert.equal(admitted(recovery,{...claim,recoveryDevReceipt:'43:1:123:'+ 'a'.repeat(64)}),false);
  assert.equal(admitted(canonical,claim),false);
  assert.equal(admitted({active:{...recovery.active,recoveryDevReceipt:'42'}},{...claim,recoveryDevReceipt:'42'}),false);
  for(const change of [{key:registered.repository+':manual'},{manual:{id:'manual'}},{workflow:'diagnostic.yml'},
    {repository:'Mohan-Pednekar-Studio/panchatarka',key:'Mohan-Pednekar-Studio/panchatarka:nightly'},
    {repository:'mohanpednekar/tens',key:'mohanpednekar/tens:nightly'},
    {repository:'untrusted/example',key:'untrusted/example:nightly'}]) {
    const modified={...recovery.active,...change};
    assert.equal(admitted({active:modified},{...claim,repository:modified.repository,workflow:modified.workflow}),false);
  }
});
