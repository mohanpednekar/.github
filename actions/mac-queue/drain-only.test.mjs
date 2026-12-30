import test from 'node:test';
import assert from 'node:assert/strict';
import {tick,drain,shouldRelay,emptyState} from './controller.mjs';
test('drain-only with no active grant performs no provider read, saves or new dispatch', async()=>{
  const state=emptyState(100), old=structuredClone(state);
  const api=new Proxy({}, {get(){throw new Error('unexpected provider read');}});
  const save=()=>{throw new Error('unexpected save');};
  const result=await tick({state,projects:[],api,save,admitNew:false});
  assert.deepEqual(result,{status:'drained'}); assert.deepEqual(state,old);
  assert.equal(shouldRelay(result,false),false);
  let steps=0;
  const ended=await drain({step:async()=>{steps++; return result;},watchIdle:true});
  assert.deepEqual(ended,result);assert.equal(steps,1);
});
test('drain-only preserves queued manual requests but does not select them',async()=>{
  const state=emptyState(100), manual={id:'7',repository:'Mohan-Pednekar-Studio/tens',task:'release',version:'',at:100};
  const projects=[{repository:manual.repository,tasks:[{id:'release',trigger:'manual'}]}];
  const snapshots=[];
  const api=new Proxy({}, {get(){throw new Error('unexpected provider read');}});
  const result=await tick({state,projects,api,save:async s=>snapshots.push(structuredClone(s)),manual,admitNew:false});
  assert.equal(result.status,'drained');assert.deepEqual(state.manual,[manual]);
  assert.equal(snapshots.length,1);assert.deepEqual(snapshots[0].manual,[manual]);assert.equal(state.active,null);
});
test('drain-only polls exact active grant without dispatching competitors',async()=>{
  const state=emptyState(100);
  state.active={repository:'Mohan-Pednekar-Studio/tens',runId:12,runAttempt:1,queueId:'x'};
  const result=await tick({state,projects:[],api:{run:async(r,id)=>{assert.equal(id,12);return {status:'in_progress',run_attempt:1};}},save:async()=>{throw new Error('unexpected save');},admitNew:false});
  assert.deepEqual(result,{status:'active',runId:12});assert.equal(state.active.runId,12);
  assert.equal(shouldRelay(result,false),true);
});
test('drain-only records exact terminal receipt and ends before considering new candidates',async()=>{
  const state=emptyState(100);
  const repo='owner/alpha', task={id:'dev',workflow:'dev.yml',trigger:'change'};
  const projects=[{repository:repo,tasks:[task],branch:'main'}];
  state.active={repository:repo,workflow:task.workflow,task:task.id,runId:12,runAttempt:1,queueId:'x',key:repo+':dev',slot:'sha',sha:'sha'};
  const snapshots=[];
  const api={run:async()=>({status:'completed',conclusion:'success',run_attempt:1}),
    jobs:async()=>[],devReceipt:async()=>true,
    head:async()=>{throw new Error('unexpected head');},hasActive:async()=>{throw new Error('unexpected new candidate scan');},
    dispatch:async()=>{throw new Error('unexpected new dispatch');}};
  const step=()=>tick({state,projects,api,save:async s=>snapshots.push(structuredClone(s)),now:200,admitNew:false});
  assert.equal((await step()).status,'finished');
  assert.equal(state.active,null); assert.equal(snapshots.at(-1).completed[repo+':dev'].runId,12);
  assert.equal((await step()).status,'drained');assert.equal(snapshots.length,1);
});
