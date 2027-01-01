import { Buffer } from 'node:buffer';
import { queueStatePath, recoveryContract, recoveryCallerContract } from '../mac-queue/project-contracts.mjs';

// The state is public and immutable for an admitted run. Cross-owner
// GitHub workflow tokens may lack access; only the one reviewed public
// state URL can be retried anonymously, never evidence or dispatch reads.
export async function readQueueState(repository, token, fetcher=fetch) {
  const url='https://api.github.com'+queueStatePath(repository);
  const headers={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'};
  let r=await fetcher(url,{headers:{...headers,Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});
  if (r.status===403 || r.status===404) r=await fetcher(url,{headers,signal:AbortSignal.timeout(15000)});
  if (!r.ok) throw new Error('Unable to read central admission: '+r.status);
  const data=await r.json();
  if (data.encoding && data.encoding!=='base64') throw new Error('Unexpected central admission encoding');
  return JSON.parse(Buffer.from(data.content,'base64').toString('utf8'));
}
export function admitted(state,{repository,workflow,queueId,sha,runId,runAttempt,recoveryDevReceipt}) {
  const a=state?.active;
  return Boolean(a && a.repository===repository && a.workflow===workflow &&
    a.queueId===queueId && a.sha===sha && String(a.runId)===String(runId) &&
    Number(a.retryAttempt??a.runAttempt??1)===Number(runAttempt) &&
    (a.recoveryDevReceipt===undefined ? (recoveryDevReceipt??'')==='' :
      recoveryContract(repository)?.nightlyWorkflow===workflow &&
      a.key===repository+':nightly' && !a.manual &&
      typeof a.recoveryDevReceipt==='string' &&
      /^[1-9][0-9]*:[1-9][0-9]*:[1-9][0-9]*:[a-f0-9]{64}:[1-9][0-9]*$/.test(a.recoveryDevReceipt) &&
      a.recoveryDevReceipt===recoveryDevReceipt));
}
export async function waitForAdmission({read,identity,attempts=18,sleep=ms=>new Promise(r=>setTimeout(r,ms))}) {
  if (!identity.queueId || !identity.sha || !identity.runId || !identity.runAttempt) throw new Error('Use the shared macOS queue to request this workflow');
  for (let i=0;i<attempts;i++) {
    const state=await read(); // API failures never grant admission.
    if(admitted(state,identity)) return;
    // A matching request may be running before the controller records the new run ID.
    // A different request or previously revoked grant cannot become this run.
    const a=state?.active;
    if (!a || a.queueId!==identity.queueId || (a.runId && String(a.runId)!==String(identity.runId)) ||
      Number(a.retryAttempt??a.runAttempt??1)!==Number(identity.runAttempt)) break;
    await sleep(5000);
  }
  throw new Error('No matching active central macOS admission; refusing to request a Mac');
}
if (process.argv[1] && import.meta.url===new URL('file:'+process.argv[1]).href) {
  const e=process.env;
  if(e.EXPECTED_SHA!==e.GITHUB_SHA) throw new Error('Branch changed during dispatch; retry newest commit through queue');
  if(e.RECOVERY_DEV_RECEIPT) recoveryCallerContract(e,e.EXPECTED_SHA);
  const workflow=e.GITHUB_WORKFLOW_REF.split('/.github/workflows/')[1]?.split('@')[0];
  await waitForAdmission({
    identity:{repository:e.GITHUB_REPOSITORY,workflow,queueId:e.QUEUE_ID,sha:e.GITHUB_SHA,runId:e.GITHUB_RUN_ID,runAttempt:e.GITHUB_RUN_ATTEMPT,recoveryDevReceipt:e.RECOVERY_DEV_RECEIPT??''},
    read:()=>readQueueState(e.GITHUB_REPOSITORY,e.GITHUB_TOKEN)
  });
  console.log('Exact run has central macOS admission.');
}
