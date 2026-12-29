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
const contracts = freeze({
  'mohanpednekar/tens': {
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
    devGates: [
      {id:473225668,path:'.github/workflows/ci.yml',event:'push',jobs:['scaffold']},
    ],
    deferral: {marker:'testflight / dev-deferred',prerequisite:'testflight / plan',archive:'testflight / upload'},
    archiveExclusions: [...instructions],
  },
});
export const projectContract = repo =>
  typeof repo === 'string' && Object.hasOwn(contracts, repo) ? contracts[repo] : undefined;
export const devGates = Object.freeze(Object.fromEntries(
  Object.entries(contracts).map(([repo, contract]) => [repo, contract.devGates])
));
// Preserve the historical marker names for an already recorded legacy grant.
// This fallback does not confer proof or automatic admission on unknown repos.
const legacyDeferral = freeze({marker:'dev-deferred',prerequisite:'dev-current',archive:'ios'});
export const deferralContract = repo => projectContract(repo)?.deferral ?? legacyDeferral;
