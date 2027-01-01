import { recoveryCallerContract } from '../mac-queue/project-contracts.mjs';

// Generic pin consumer shares the reviewed project adapter with the controller;
// caller inputs cannot supply or replace either provider workflow identity.
export function resolveRecoveryIdentity(e) {
  const {project,contract}=recoveryCallerContract(e,e.RECOVERY_EXPECTED_SHA);
  if (e.VALIDATION_WORKFLOW!==contract.nightlyWorkflow || e.WORKFLOW!==contract.devWorkflow)
    throw new Error('No exact registered Nightly recovery workflow pair');
  return {repositoryId:project.repositoryId,workflowId:contract.devId};
}
if (process.argv[1] && import.meta.url===new URL('file:'+process.argv[1]).href) {
  const {repositoryId,workflowId}=resolveRecoveryIdentity(process.env);
  console.log(repositoryId+':'+workflowId);
}
