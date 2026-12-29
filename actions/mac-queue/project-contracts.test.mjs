import test from 'node:test';
import assert from 'node:assert/strict';
import { projectContract, devGates, deferralContract } from './project-contracts.mjs';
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
