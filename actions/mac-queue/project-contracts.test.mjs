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
  assert.deepEqual(projectContract('mohanpednekar/panchatarka').devGates,[{id:473225668,path:'.github/workflows/ci.yml',event:'push',jobs:['scaffold','engine-practice']}]);
  assert.equal(projectContract('other/panchatarka'),undefined);
});


test('known callers use the same central state and stable identity',()=>{
  const owner='Mohan-Pednekar-Studio';
  for(const name of ['tens','pentastellar','panchatarka']){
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
