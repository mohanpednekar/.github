import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {CONTROLLER_ID,CONTROLLER_REPO,assertControllerIdentity,readControlConfig,parseMigratedState,verifyFrozenPredecessor,PREDECESSOR_PATH} from './studio-authority.mjs';
const repos=['tens','puzzall','panchatarka'].map(name=>({repository:'Mohan-Pednekar-Studio/'+name,tasks:[{id:'dev',workflow:'dev.yml',trigger:'change'}]}));
test('authority matches only the actual reviewed Studio repository name and numeric ID',()=>{
  assert.equal(CONTROLLER_ID,'1518468066');assert.equal(CONTROLLER_REPO,'Mohan-Pednekar-Studio/ci-orchestrator');
  assert.doesNotThrow(()=>assertControllerIdentity(CONTROLLER_REPO,CONTROLLER_ID));
  for(const [r,id] of [['Mohan-Pednekar-Studio/ci-control',CONTROLLER_ID],['mohanpednekar/.github',CONTROLLER_ID],[CONTROLLER_REPO,'1'],['Mohan-Pednekar-Studio/CI-orchestrator',CONTROLLER_ID],[CONTROLLER_REPO,undefined]])
    assert.throws(()=>assertControllerIdentity(r,id),/refusing/);
});
test('registry cannot widen to unrelated target, old alias, duplicate or branch',()=>{
  assert.equal(readControlConfig(JSON.stringify(repos)).length,3);
  for(const bad of [repos.slice(0,2),[...repos,{...repos[0],repository:'Mohan-Pednekar-Studio/ci-orchestrator'}],
    [repos[0],repos[1],{...repos[2],repository:'mohanpednekar/panchatarka'}],[repos[0],repos[1],{...repos[2],branch:'dev'}],
    [repos[0],repos[1],repos[1]]])
    assert.throws(()=>readControlConfig(JSON.stringify(bad)));
});
test('existing migrated state roundtrips historical evidence only; malformed or missing data fails closed',()=>{
  const state={startedAt:123,active:null,completed:{'personal/old:dev':{runId:12,sha:'old',at:123,conclusion:'success'}},manual:[{id:'3'}],cooldowns:{x:9}};
  const encode=s=>{const bytes=Buffer.from(JSON.stringify(s));return {encoding:'base64',sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),content:bytes.toString('base64')};};
  assert.deepEqual(parseMigratedState(encode(state)),state);
  const active={...state,active:{repository:'Mohan-Pednekar-Studio/tens',runId:13}};
  assert.deepEqual(parseMigratedState(encode(active)),active);
  assert.deepEqual(verifyFrozenPredecessor(encode(state),encode(state).sha),state);
  assert.throws(()=>verifyFrozenPredecessor(encode(active),encode(active).sha),/active grant/);
  assert.throws(()=>verifyFrozenPredecessor(encode(state),'b'.repeat(40)),/snapshot/);
  assert.throws(()=>parseMigratedState({...encode(state),content:encode(active).content}),/blob hash/);
  assert.equal(PREDECESSOR_PATH,'/repos/mohanpednekar/.github/contents/mac-queue-state.json?ref=mac-queue-state');
  for(const bad of [null,{...encode(state),sha:'bad'}, {...encode(state),encoding:'raw'},encode({...state,completed:[]}),encode({...state,manual:null}),encode({...state,startedAt:null})])
    assert.throws(()=>parseMigratedState(bad),/Migrated/);
});
