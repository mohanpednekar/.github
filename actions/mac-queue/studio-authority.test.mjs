import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {CONTROLLER_ID,CONTROLLER_REPO,assertControllerIdentity,readControlConfig,parseMigratedState,verifyFrozenPredecessor,readFrozenPredecessor,PREDECESSOR_PATH} from './studio-authority.mjs';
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

const frozen = {startedAt:123,active:null,completed:{},manual:[]};
const frozenBytes=s=>{const bytes=Buffer.from(JSON.stringify(s));return {encoding:'base64',sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),content:bytes.toString('base64')};};
const frozenData=frozenBytes(frozen);
function assertLiveRead(path,opts){
  assert.equal(path,PREDECESSOR_PATH);
  assert.deepEqual(opts,{redirect:'error',cache:'no-store'});
}
test('frozen predecessor read first uses the existing workflow token and exact live ref', async()=>{
  const reads=[];
  const result=await readFrozenPredecessor({
    own:async(path,opts)=>{assertLiveRead(path,opts);reads.push('own');return frozenData;},
    anonymous:async()=>{assert.fail('Must not read anonymously after successful authenticated read');}
  },frozenData.sha);
  assert.deepEqual(result,frozen);assert.deepEqual(reads,['own']);
});
test('cross-public token denial or quota gets exactly one anonymous attempt, never an App token or alternate ref',async()=>{
  for(const status of [401,403,404,429]){
    const reads=[];
    const result=await readFrozenPredecessor({
      own:async(path,opts)=>{assertLiveRead(path,opts);reads.push('own');throw Object.assign(new Error('provider denied read'),{status});},
      anonymous:async(path,opts)=>{assertLiveRead(path,opts);reads.push('anonymous');return frozenData;}
    },frozenData.sha);
    assert.deepEqual(result,frozen);
    assert.deepEqual(reads,['own','anonymous']);
  }
});
test('unknown transport errors, provider outages, or malformed successful reads fail closed without fallback',async()=>{
  const unavailable=()=>{assert.fail('Unexpected anonymous retry');};
  for(const error of [new Error('network'),Object.assign(new Error('server error'),{status:500}),Object.assign(new Error('invalid request'),{status:400})]){
    await assert.rejects(readFrozenPredecessor({own:async()=>{throw error;},anonymous:unavailable},frozenData.sha),e=>e===error);
  }
  for(const data of [null,{...frozenData,content:'bad'},frozenBytes({...frozen,active:{runId:1}}),{...frozenData,sha:'a'.repeat(40)}]){
    await assert.rejects(readFrozenPredecessor({own:async()=>data,anonymous:unavailable},frozenData.sha),/Frozen predecessor|Migrated queue/);
  }
});
test('anonymous denial or inconsistent live state fails closed after only one read',async()=>{
  for(const fail of [true,false]){
    let count=0;
    await assert.rejects(readFrozenPredecessor({
      own:async()=>{throw Object.assign(new Error('denied'),{status:404});},
      anonymous:async(path,opts)=>{assertLiveRead(path,opts);count++;if(fail)throw Object.assign(new Error('anonymous unavailable'),{status:403});return frozenBytes({...frozen,startedAt:99});}
    },frozenData.sha),/anonymous unavailable|Frozen predecessor/);
    assert.equal(count,1);
  }
});
