import { Buffer } from 'node:buffer';
export function admitted(state,{repository,workflow,queueId,sha,runId,runAttempt}) {
  const a=state?.active;
  return Boolean(a && a.repository===repository && a.workflow===workflow &&
    a.queueId===queueId && a.sha===sha && String(a.runId)===String(runId) &&
    Number(a.retryAttempt??a.runAttempt??1)===Number(runAttempt));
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
  const workflow=e.GITHUB_WORKFLOW_REF.split('/.github/workflows/')[1]?.split('@')[0];
  const owner=e.GITHUB_REPOSITORY.split('/')[0];
  await waitForAdmission({
    identity:{repository:e.GITHUB_REPOSITORY,workflow,queueId:e.QUEUE_ID,sha:e.GITHUB_SHA,runId:e.GITHUB_RUN_ID,runAttempt:e.GITHUB_RUN_ATTEMPT},
    read:async()=>{
      const r=await fetch('https://api.github.com/repos/'+owner+'/.github/contents/mac-queue-state.json?ref=mac-queue-state',
        {headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',Authorization:'Bearer '+e.GITHUB_TOKEN},
        signal:AbortSignal.timeout(15000)});
      if(!r.ok) throw new Error('Unable to read central admission: '+r.status);
      const data=await r.json();
      return JSON.parse(Buffer.from(data.content,'base64').toString('utf8'));
    }
  });
  console.log('Exact run has central macOS admission.');
}
