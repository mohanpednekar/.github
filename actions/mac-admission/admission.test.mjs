import {test} from 'node:test';
import assert from 'node:assert/strict';
import {admitted,waitForAdmission} from './admission.mjs';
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
