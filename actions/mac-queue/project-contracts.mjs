// Reviewed per-project adapters, not dynamically trusted caller metadata.
// Keep these exact contracts alongside the shared scheduler until a future
// versioned configuration migration can preserve every existing admission pin.
// Archive exclusions are advisory only; unknown paths always participate.
// Updating gate identities, labels or exclusions is a reviewed source change;
// never accept an untrusted caller's new proof definition. Web gates stay separate.
const instructions = ['.github/copilot-instructions.md', 'AGENTS.md', 'CLAUDE.md', 'README.md'];
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const personalContracts = {
  'mohanpednekar/tens': {
    repositoryId: 342028987,
    devGates: [
      {id:303675744,path:'.github/workflows/ci.yml',event:'push',jobs:['test']},
      {id:303309088,path:'dynamic/github-code-scanning/codeql',event:'dynamic',
        jobs:['Analyze (actions)','Analyze (c-cpp)','Analyze (java-kotlin)','Analyze (javascript-typescript)','Analyze (ruby)']},
    ],
    deferral: {marker:'dev-deferred',prerequisite:'dev-current',archive:'ios'},
    archiveExclusions: [...instructions,
      '.github/workflows/ios-native-tests.yml',
      '.github/workflows/native-validation.yml',
      'graphify-out/.graphify_labels.json',
      'graphify-out/.graphify_labels.json.sig',
      'graphify-out/.graphify_labels.pending.json',
      'graphify-out/.graphify_partition_cache.json',
      'graphify-out/GRAPH_REPORT.md',
      'graphify-out/graph.html',
      'graphify-out/graph.json',
    ],
  },
  'mohanpednekar/sutark': {
    repositoryId: 1504612837,
    devGates: [
      {id:461589360,path:'.github/workflows/ci.yml',event:'push',jobs:['Puzzle engine tests','Script tests']},
      {id:462143716,path:'.github/workflows/codeql.yml',event:'push',jobs:['Analyze (actions)','Analyze (javascript-typescript)','Analyze (python)']},
    ],
    deferral: {marker:'testflight / dev-deferred',prerequisite:'testflight / plan',archive:'testflight / upload'},
    archiveExclusions: [...instructions,
      '.github/workflows/native-tests.yml',
      '.github/workflows/native-validation.yml',
      'tools/native-queue.test.mjs',
    ],
  },
  // The renamed repository has the same independently verified workflow IDs.
  // Keep the old reviewed contract until its final grant and receipt drain.
  'mohanpednekar/pentastellar': {
    repositoryId: 1504612837,
    devGates: [
      {id:461589360,path:'.github/workflows/ci.yml',event:'push',jobs:['Puzzle engine tests','Script tests']},
      {id:462143716,path:'.github/workflows/codeql.yml',event:'push',jobs:['Analyze (actions)','Analyze (javascript-typescript)','Analyze (python)']},
    ],
    deferral: {marker:'testflight / dev-deferred',prerequisite:'testflight / plan',archive:'testflight / upload'},
    archiveExclusions: [...instructions,
      '.github/workflows/native-tests.yml',
      '.github/workflows/native-validation.yml',
      'tools/native-queue.test.mjs',
    ],
  },
  'mohanpednekar/panchatarka': {
    repositoryId: 1516889559,
    devGates: [
      {id:473225668,path:'.github/workflows/ci.yml',event:'push',jobs:['scaffold']},
    ],
    deferral: {marker:'testflight / dev-deferred',prerequisite:'testflight / plan',archive:'testflight / upload'},
    archiveExclusions: [...instructions],
  },
};
// Prospective exact identities are dormant until an actual rename or owner
// transfer has been verified and the single controller's target list is
// changed. Workflow IDs must still match GitHub; redirects cannot supply proof.
const contracts = freeze({
  ...personalContracts,
  // Exact prospective rename only. No second repository or grant: keep the
  // predecessor contract until its receipts drain; verify the actual canonical
  // owner/name, stable ID and workflow evidence before activating this alias.
  'mohanpednekar/puzzall': personalContracts['mohanpednekar/pentastellar'],
  'Mohan-Pednekar-Studio/tens': personalContracts['mohanpednekar/tens'],
  'Mohan-Pednekar-Studio/pentastellar': personalContracts['mohanpednekar/pentastellar'],
  'Mohan-Pednekar-Studio/puzzall': personalContracts['mohanpednekar/pentastellar'],
  'Mohan-Pednekar-Studio/panchatarka': personalContracts['mohanpednekar/panchatarka'],
});
export const projectContract = repo =>
  typeof repo === 'string' && Object.hasOwn(contracts, repo) ? contracts[repo] : undefined;
// The recovery lane is another per-project adapter, not generic caller metadata.
// Canonical identities only: a predecessor alias never inherits this opt-in.
const recoveryContracts = freeze({
  'Mohan-Pednekar-Studio/tens': {nightlyId:465894241,nightlyWorkflow:'native-validation.yml',devId:426982575,devWorkflow:'store-release.yml',nativeJob:'native / ios'},
  'Mohan-Pednekar-Studio/puzzall': {nightlyId:465893325,nightlyWorkflow:'native-validation.yml',devId:461997965,devWorkflow:'testflight.yml',nativeJob:'native-tests / iPhone and Apple Watch simulator tests'},
});
export const recoveryContract = repo =>
  typeof repo === 'string' && Object.hasOwn(recoveryContracts, repo) ? recoveryContracts[repo] : undefined;

// Both recovery admission and consumer check the actual GitHub runtime caller.
// A configuration file, workflow input, or mutable alias cannot supply identity.
export function recoveryCallerContract(e, expectedSha) {
  const repo=e.GITHUB_REPOSITORY;
  const project=projectContract(repo), contract=recoveryContract(repo);
  if (!project || !contract ||
      e.GITHUB_REPOSITORY_ID!==String(project.repositoryId) ||
      e.GITHUB_EVENT_NAME!=='workflow_dispatch' || e.GITHUB_REF!=='refs/heads/main' ||
      e.GITHUB_WORKFLOW_REF!==repo+'/.github/workflows/'+contract.nightlyWorkflow+'@refs/heads/main' ||
      !/^[1-9][0-9]*$/.test(e.GITHUB_RUN_ID??'') || !/^[1-9][0-9]*$/.test(e.GITHUB_RUN_ATTEMPT??'') ||
      !/^[a-f0-9]{40}$/.test(e.GITHUB_SHA??'') || expectedSha!==e.GITHUB_SHA)
    throw new Error('No exact registered Nightly recovery caller identity');
  return {project,contract};
}

export const devGates = Object.freeze(Object.fromEntries(
  Object.entries(contracts).map(([repo, contract]) => [repo, contract.devGates])
));
// Preserve the historical marker names for an already recorded legacy grant.
// This fallback does not confer proof or automatic admission on unknown repos.
const legacyDeferral = freeze({marker:'dev-deferred',prerequisite:'dev-current',archive:'ios'});
export const deferralContract = repo => projectContract(repo)?.deferral ?? legacyDeferral;

// One authoritative lease location regardless of the approved caller's owner.
// Neither workflow inputs nor repository variables can substitute a controller.
export function queueStatePath(repo) {
  if (!projectContract(repo)) throw new Error('Unregistered central queue caller');
  return '/repos/Mohan-Pednekar-Studio/ci-orchestrator/contents/mac-queue-state.json?ref=mac-queue-state';
}
export function verifyRepositoryIdentity(repo, metadata) {
  const contract = projectContract(repo);
  if (metadata?.private !== false || metadata?.full_name !== repo ||
      (contract && metadata?.id !== contract.repositoryId))
    throw new Error('Unverified registered repository identity: '+repo);
}
