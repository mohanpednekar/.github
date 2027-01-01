import test from 'node:test';
import assert from 'node:assert/strict';
import { projectContract, devGates, deferralContract, queueStatePath, verifyRepositoryIdentity } from './project-contracts.mjs';
import { exactDevGreen } from './controller.mjs';

test('only reviewed projects have deeply immutable contracts', async () => {
  for (const repo of Object.keys(devGates)) {
    const contract = projectContract(repo);
    assert.equal(contract.devGates, devGates[repo]);
    assert.ok(Object.isFrozen(contract) && Object.isFrozen(contract.devGates[0].jobs));
    assert.ok(Object.isFrozen(contract.archiveExclusions) && Object.isFrozen(contract.deferral));
  }
  for (const repo of ['unknown/app', 'constructor', '__proto__', '', null]) {
    assert.equal(projectContract(repo), undefined);
    assert.equal(await exactDevGreen(repo, 'main', 'a'.repeat(40), {}), false);
  }
});
test('unknown legacy grant retains old marker shape without admission proof', () => {
  assert.deepEqual(deferralContract('unknown/app'), {
    marker:'dev-deferred',prerequisite:'dev-current',archive:'ios'
  });
  assert.ok(Object.isFrozen(deferralContract('unknown/app')));
});

// Renaming the game does not widen exact proof to another repository.
test('new sibling contracts use reviewed exact gates without changing prior identity',()=>{
  assert.deepEqual(projectContract('mohanpednekar/pentastellar').devGates,projectContract('mohanpednekar/sutark').devGates);
  assert.deepEqual(projectContract('mohanpednekar/panchatarka').devGates,[{id:473225668,path:'.github/workflows/ci.yml',event:'push',jobs:['scaffold']}]);
  assert.equal(projectContract('other/panchatarka'),undefined);
});


test('known callers use the same central state and stable identity',()=>{
  const owner='Mohan-Pednekar-Studio';
  for(const name of ['tens','pentastellar','puzzall','panchatarka']){
    const a='mohanpednekar/'+name,b=owner+'/'+name;
    assert.equal(queueStatePath(a),queueStatePath(b));
    assert.equal(projectContract(a).repositoryId,projectContract(b).repositoryId);
    assert.doesNotThrow(()=>verifyRepositoryIdentity(b,{id:projectContract(b).repositoryId,private:false,full_name:b}));
    assert.throws(()=>verifyRepositoryIdentity(b,{id:projectContract(b).repositoryId,private:false,full_name:a}),/Unverified/);
    assert.throws(()=>verifyRepositoryIdentity(b,{id:1,private:false,full_name:b}),/Unverified/);
    assert.throws(()=>verifyRepositoryIdentity(b,{id:projectContract(b).repositoryId,private:true,full_name:b}),/Unverified/);
  }
  assert.throws(()=>queueStatePath(owner+'/unreviewed'),/Unregistered/);
  assert.throws(()=>queueStatePath('other/tens'),/Unregistered/);
});

test('Puzzall personal and prospective Studio aliases share the same independently reviewed repository',()=>{
  const previous='mohanpednekar/pentastellar', next='mohanpednekar/puzzall';
  const contract=projectContract(next);
  assert.equal(contract,projectContract(previous));
  assert.equal(contract.repositoryId,1504612837);
  assert.deepEqual(contract.devGates.map(g=>g.id),[461589360,462143716]);
  assert.equal(queueStatePath(next),queueStatePath(previous));
  assert.deepEqual(deferralContract(next),deferralContract(previous));
  assert.doesNotThrow(()=>verifyRepositoryIdentity(next,{id:1504612837,private:false,full_name:next}));
  for(const metadata of [
    {id:1504612837,private:false,full_name:previous},
    {id:1504612837,private:false,full_name:'mohanpednekar/sutark'},
    {id:1504612837,private:false,full_name:'Mohan-Pednekar-Studio/puzzall'},
    {id:1516889559,private:false,full_name:next},
    {id:1,private:false,full_name:next},
    {id:1504612837,private:true,full_name:next},
    null
  ]) assert.throws(()=>verifyRepositoryIdentity(next,metadata),/Unverified/);
  const studio='Mohan-Pednekar-Studio/puzzall';
  assert.equal(projectContract(studio),contract);
  assert.equal(queueStatePath(studio),queueStatePath(next));
  assert.doesNotThrow(()=>verifyRepositoryIdentity(studio,{id:1504612837,private:false,full_name:studio}));
  for(const full_name of [previous,next,'Mohan-Pednekar-Studio/pentastellar','Mohan-Pednekar-Studio/Puzzall'])
    assert.throws(()=>verifyRepositoryIdentity(studio,{id:1504612837,private:false,full_name}),/Unverified/);
  assert.throws(()=>verifyRepositoryIdentity(studio,{id:1516889559,private:false,full_name:studio}),/Unverified/);
  assert.throws(()=>verifyRepositoryIdentity(studio,{id:1504612837,private:true,full_name:studio}),/Unverified/);
  assert.equal(projectContract('mohanpednekar/Puzzall'),undefined);
  assert.throws(()=>queueStatePath('Mohan-Pednekar-Studio/Puzzall'),/Unregistered/);
  assert.throws(()=>verifyRepositoryIdentity(previous,{id:1504612837,private:false,full_name:next}),/Unverified/);
});

test('recovery adapter is shared, immutable, canonical-only and binds actual caller context',async()=>{
  const {recoveryContract,recoveryCallerContract}=await import('./project-contracts.mjs');
  const {resolveRecoveryIdentity}=await import('../pin-dev-receipt/recovery-contract.mjs');
  const sha='a'.repeat(40);
  for(const [repo,repositoryId,devWorkflow,workflowId,nightlyId] of [
    ['Mohan-Pednekar-Studio/tens',342028987,'store-release.yml',426982575,465894241],
    ['Mohan-Pednekar-Studio/puzzall',1504612837,'testflight.yml',461997965,465893325],
  ]) {
    const contract=recoveryContract(repo);
    assert.ok(Object.isFrozen(contract));
    assert.equal(contract.nightlyId,nightlyId);
    assert.equal(contract.devId,workflowId);
    const e={GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:String(repositoryId),GITHUB_EVENT_NAME:'workflow_dispatch',
      GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:repo+'/.github/workflows/native-validation.yml@refs/heads/main',
      GITHUB_SHA:sha,GITHUB_RUN_ID:'99',GITHUB_RUN_ATTEMPT:'1',RECOVERY_EXPECTED_SHA:sha,
      WORKFLOW:devWorkflow,VALIDATION_WORKFLOW:'native-validation.yml'};
    assert.deepEqual(resolveRecoveryIdentity(e),{repositoryId,workflowId});
    assert.equal(recoveryCallerContract(e,sha).contract,contract);
    for(const [key,value] of [['GITHUB_REPOSITORY_ID','1'],['GITHUB_EVENT_NAME','workflow_call'],
      ['GITHUB_REF','refs/heads/other'],['GITHUB_WORKFLOW_REF',repo+'/.github/workflows/native-validation.yml@refs/heads/other'],
      ['GITHUB_WORKFLOW_REF',repo+'/.github/workflows/diagnostic.yml@refs/heads/main'],
      ['GITHUB_SHA','b'.repeat(40)],['GITHUB_RUN_ID','0'],['GITHUB_RUN_ATTEMPT',''],['WORKFLOW','other.yml'],['VALIDATION_WORKFLOW','other.yml']])
      assert.throws(()=>resolveRecoveryIdentity({...e,[key]:value}),/No exact registered/);
  }
  for(const repo of ['mohanpednekar/tens','mohanpednekar/puzzall','Mohan-Pednekar-Studio/pentastellar',
    'Mohan-Pednekar-Studio/panchatarka','other/tens','constructor','__proto__']) {
    assert.equal(recoveryContract(repo),undefined);
    assert.throws(()=>recoveryCallerContract({GITHUB_REPOSITORY:repo},sha),/No exact registered/);
  }
});
