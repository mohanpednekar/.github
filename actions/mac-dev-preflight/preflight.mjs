import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { admitted } from '../mac-admission/admission.mjs';
import { exactDevGreen, devEvidenceReader } from '../mac-queue/controller.mjs';

const validSHA=s=>typeof s==='string' && /^[a-f0-9]{40}$/.test(s);
function checkedGrant(state,identity) {
  if (!admitted(state,identity)) throw new Error('No exact active admission for final Dev check');
  const a=state.active;
  if (a.manual && a.key==='manual:'+a.manual.id && a.manual.repository===a.repository)
    return 'manual';
  if (!a.manual && a.key===a.repository+':dev' && a.slot===a.sha)
    return 'dev';
  throw new Error('Unrecognized grant for final Dev check');
}
export async function finalDevCheck({identity,readState,head,green}) {
  if (!validSHA(identity.sha)) throw new Error('Invalid admitted SHA');
  const kind=checkedGrant(await readState(),identity);
  if (kind==='manual') return {ship:true,reason:'manual'};
  let reason='unverified';
  try {
    const first=await head(identity.repository);
    if (validSHA(first) && first!==identity.sha) reason='superseded';
    else if (first===identity.sha && await green(identity.repository,'main',identity.sha)===true) {
      const latest=await head(identity.repository);
      reason=latest===identity.sha?'ready':validSHA(latest)?'superseded':'unverified';
    }
  } catch {
    // Read-only provider unavailability is never permission to archive.
  }
  if (checkedGrant(await readState(),identity)!=='dev')
    throw new Error('Final Dev grant changed');
  return {ship:reason==='ready',reason};
}
export async function cli(env=process.env) {
  if (env.EXPECTED_SHA!==env.GITHUB_SHA || env.GITHUB_REF!=='refs/heads/main')
    throw new Error('Final check source does not match admitted main');
  const workflow=env.GITHUB_WORKFLOW_REF?.split('/.github/workflows/')[1]?.split('@')[0];
  if (!env.GITHUB_TOKEN || !workflow || !env.QUEUE_ID || !env.GITHUB_RUN_ID ||
      !env.GITHUB_RUN_ATTEMPT || !env.GITHUB_REPOSITORY || !env.GITHUB_OUTPUT)
    throw new Error('Missing final Dev check identity');
  const owner=env.GITHUB_REPOSITORY.split('/')[0];
  const request=async path=>{
    const response=await fetch('https://api.github.com'+path,{
      headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',
        Authorization:'Bearer '+env.GITHUB_TOKEN},signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw new Error('Provider read unavailable: '+response.status);
    return response.json();
  };
  const result=await finalDevCheck({
    identity:{repository:env.GITHUB_REPOSITORY,workflow,queueId:env.QUEUE_ID,sha:env.GITHUB_SHA,
      runId:env.GITHUB_RUN_ID,runAttempt:env.GITHUB_RUN_ATTEMPT},
    readState:async()=>{
      const data=await request('/repos/'+owner+'/.github/contents/mac-queue-state.json?ref=mac-queue-state');
      return JSON.parse(Buffer.from(data.content,'base64').toString('utf8'));
    },
    head:async repo=>(await request('/repos/'+repo+'/commits/main')).sha,
    green:(repo,branch,sha)=>exactDevGreen(repo,branch,sha,devEvidenceReader(request)),
  });
  appendFileSync(env.GITHUB_OUTPUT,'ship='+result.ship+'\nreason='+result.reason+'\n');
  console.log('Final Dev check: '+result.reason);
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await cli();
