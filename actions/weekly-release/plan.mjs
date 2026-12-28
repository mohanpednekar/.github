// Dry-run, provider-independent weekly candidate selection. No writes, tags,
// API calls, credentials or build dispatches. The caller must obtain real
// provider evidence and verify the artifact bytes before invoking this planner.
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const runID = value => typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
const repoID = value => typeof value === 'string' && /^[\w.-]+\/[\w.-]+$/.test(value);
const version = value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);
const whole = value => Number.isSafeInteger(value) && value >= 0;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value && new Date(value).getUTCDay() === 1;
const deny = reason => ({ status: 'blocked', reason });
const skip = reason => ({ status: 'skip', reason });
function exactRun(run, repository, workflowID, id) {
  return run && String(run.id) === id && Number.isSafeInteger(run.id) && Number.isSafeInteger(run.workflow_id) &&
    run.workflow_id === workflowID && run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository && run.head_branch === 'main' &&
    run.event === 'workflow_dispatch' && /^macq:[\w-]+$/.test(run.display_title ?? '') &&
    run.status === 'completed' && run.conclusion === 'success';
}
function receipt(receipt, repository) {
  return receipt && receipt.repo === repository && sha(receipt.sha) && version(receipt.version) &&
    runID(receipt.build) && runID(receipt.run_id);
}
/**
 * Only metadata already independently obtained from the source-control and
 * Apple APIs belongs in this function. A plan never authorizes an external
 * upload. Keep current Dev/Nightly independent; a tag is proposed only after
 * the corresponding exact nightly receipt and its actual signed Dev receipt.
 */
export function planWeeklyCandidate(input) {
  const { repository, week, source, dev, nightly, previous, tagRef, budget, active } = input ?? {};
  if (!repoID(repository) || !date(week) || !source || !sha(source.mainSHA) || !sha(source.candidateSHA)) return deny('invalid-source');
  if (active !== false) return deny('active-or-unknown');
  if (!dev || !nightly || !receipt(dev.receipt, repository) || !receipt(nightly.receipt, repository)) return deny('missing-receipts');
  const d=dev.receipt, n=nightly.receipt;
  if (!runID(n.validation_run_id) || !exactRun(dev.run, repository, dev.workflowID, d.run_id) ||
      dev.run.head_sha !== d.sha || !exactRun(nightly.run, repository, nightly.workflowID, n.validation_run_id) ||
      !sha(nightly.run.head_sha) || d.sha !== source.candidateSHA || d.sha !== n.sha ||
      d.version !== n.version || d.build !== n.build || d.run_id !== n.run_id) return deny('receipt-provenance-mismatch');
  // A validation workflow may start from a later controller pin; its receipt
  // explicitly binds the previously signed source. Do not mistake run head for
  // the tested source. The caller must prove candidate ancestry and exact CI.
  if (source.candidateOnMain !== true || source.exactGreen !== true) return deny('source-not-eligible');
  if (previous !== null) {
    if (!previous || !sha(previous.sha) || !date(previous.week)) return deny('unknown-prior-candidate');
    if (previous.week > week) return deny('future-prior-candidate');
    if (previous.sha === d.sha) return skip('already-selected-source');
    if (previous.week === week) return skip('weekly-candidate-already-selected');
  }
  const tag = 'weekly-'+week+'-'+d.sha.slice(0,12);
  if (tagRef !== null) {
    if (!tagRef || tagRef.name !== tag || !sha(tagRef.sha)) return deny('unknown-tag-state');
    return tagRef.sha === d.sha ? skip('exact-tag-already-exists') : deny('immutable-tag-conflict');
  }
  // The 25-hour account allowance is shared across apps. No assumptions about
  // a missing measurement, pending build, or unobserved other-product usage.
  if (!budget || !whole(budget.usedMinutes) || !whole(budget.reservedMinutes) ||
      !whole(budget.estimatedMinutes) || budget.estimatedMinutes === 0 || budget.accountWideVerified !== true) return deny('unknown-budget');
  if (budget.usedMinutes + budget.reservedMinutes + budget.estimatedMinutes > 1500) return deny('insufficient-free-compute');
  return { status:'proposed', repository, tag, sha:d.sha, sourceVersion:d.version, devBuild:d.build,
    devRun:d.run_id, validationRun:n.validation_run_id, productionConfiguration:true,
    internalOnly:false, releaseAutomatically:false };
}
