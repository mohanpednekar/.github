import { tick, drain, shouldRelay, devReceiptPresent, devReceiptIdentity, exactDevGreen, devEvidenceReader } from './controller.mjs';
import { verifyRepositoryIdentity } from './project-contracts.mjs';
import { assertControllerIdentity, readControlConfig, parseMigratedState, readFrozenPredecessor } from './studio-authority.mjs';
import { nonNativePanchaReader } from './pancha-observed-head.mjs';
import { retryRead } from './read-transport.mjs';

const { GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: repositoryId,
  MAC_QUEUE_PREDECESSOR_SHA: predecessorSha, MAC_QUEUE_DRAIN_ONLY: drainOnly,
  GITHUB_TOKEN: stateToken, MAC_QUEUE_TOKEN: runnerToken, MAC_QUEUE_TARGETS: raw,
  REQUEST_REPO: requestRepo, REQUEST_TASK: requestTask, REQUEST_VERSION: requestVersion, GITHUB_RUN_ID: runId }=process.env;
if (!stateToken || !runnerToken) throw new Error('Queue credentials are missing; nothing will be admitted.');
assertControllerIdentity(repository, repositoryId);
const projects=readControlConfig(raw);
const base='https://api.github.com';
async function request(token,path,{method='GET',body,allow404=false,redirect='follow',cache='default'}={}) {
  return retryRead(async()=>{
    const r=await fetch(base+path,{method,redirect,cache,headers:{...(token?{Authorization:'Bearer '+token}:{}),
      Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',
      'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),
      signal:AbortSignal.timeout(30000)});
    if (r.status===404 && allow404) return null;
    if (!r.ok) throw Object.assign(new Error(method+' '+path+' returned '+r.status),{status:r.status});
    const result=await r.text();
    return result?JSON.parse(result):null;
  },{method,pathname:path,report:event=>console.warn(JSON.stringify({status:'provider-read-retry',...event}))});
}
const remote=(path,opts)=>request(runnerToken,path,opts);
const own=(path,opts)=>request(stateToken,path,opts);
const wf=(repo,file)=>'/repos/'+repo+'/actions/workflows/'+encodeURIComponent(file);
const runPath=(repo,id)=>'/repos/'+repo+'/actions/runs/'+id;
const head=async(repo,branch)=>(await remote('/repos/'+repo+'/commits/'+encodeURIComponent(branch))).sha;
const api={
  head,
  nonNativeDev: nonNativePanchaReader(remote,{head,report:event=>console.log(JSON.stringify(event))}),
  run: (repo,id)=>remote(runPath(repo,id)),
  green: async(repo,branch,sha)=>{
    try {
      return await exactDevGreen(repo,branch,sha,devEvidenceReader(remote));
    } catch (e) {
      // Read-only provider uncertainty defers this repository, not another's
      // verified green build. No credential values are ever logged.
      console.warn('Dev proof unavailable for '+repo+': '+e.message);
      return false;
    }
  },
  devReceipt: async(repo,id,sha)=>devReceiptPresent(
    await remote(runPath(repo,id)+'/artifacts?name=dev-receipt&per_page=100'),id,sha),
  receiptIdentity: async(repo,id,sha)=>devReceiptIdentity(
    await remote(runPath(repo,id)+'/artifacts?name=dev-receipt&per_page=100'),id,sha),
  // Only this recovery API needs a complete exact attempt page; refuse a
  // truncated result in the controller rather than blending latest attempts.
  recoveryAttempt: (repo,id,attempt)=>remote(runPath(repo,id)+'/attempts/'+attempt),
  recoveryJobs: (repo,id,attempt)=>remote(runPath(repo,id)+'/attempts/'+attempt+'/jobs?per_page=100'),
  jobs: async(repo,id)=>{
    const jobs=[];
    for(let page=1;;page++) {
      const data=await remote(runPath(repo,id)+'/jobs?filter=latest&per_page=100&page='+page);
      jobs.push(...data.jobs); if(data.jobs.length<100) break;
    }
    for(const j of jobs) if(j.conclusion==='cancelled' && !j.runner_name && !(j.steps||[]).length && (j.labels||[]).some(l=>/macos|xcode/i.test(l))) {
      // Public check-run annotations provide evidence of infrastructure failure;
      // an ordinary user cancellation is not permission to restart.
      // Read them with this workflow's own token (public data, 1,000 requests an hour): without
      // one, GitHub allows 60 an hour per shared runner address, and a refused read counted the
      // drop as a real failure, which ended Logiverse's retries on 2026-12-24.
      try { const path='/repos/'+repo+'/check-runs/'+j.id+'/annotations?per_page=100';
        const notes=await own(path).catch(()=>request(null,path));
        j.runnerDropConfirmed=notes.some(n=>/was not acquired by Runner/i.test(n.message??''));
      } catch { j.runnerDropConfirmed=false; }
    }
    return jobs;
  },
  retry: (repo,id)=>remote(runPath(repo,id)+'/rerun',{method:'POST'}),
  dispatch: async(repo,file,ref,inputs)=>{
    // Recheck immediately before dispatch; an old URL may now redirect.
    verifyRepositoryIdentity(repo,await remote('/repos/'+repo));
    const r=await remote(wf(repo,file)+'/dispatches',{method:'POST',body:{ref,inputs}});
    return r?.workflow_run_id ?? null;
  },
  find: async(repo,file,id)=>{
    const data=await remote(wf(repo,file)+'/runs?event=workflow_dispatch&per_page=100');
    return data.workflow_runs.filter(r=>r.display_title==='macq:'+id);
  },
  hasActive: async(repo,files)=>{
    const metadata=await remote('/repos/'+repo);
    verifyRepositoryIdentity(repo,metadata);
    // Use explicit non-completed statuses instead of assuming the newest page
    // includes an older suspended/queued run.
    for (const file of files) for (const status of ['queued','in_progress','waiting','pending','requested']) {
      const data=await remote(wf(repo,file)+'/runs?status='+status+'&per_page=1');
      if (data.total_count>0) return true;
    }
    return false;
  }
};

const branch='mac-queue-state';
const refPath='/repos/'+repository+'/git/ref/heads/'+branch;
const filePath='/repos/'+repository+'/contents/mac-queue-state.json';
let blob;
async function save(state) {
  const content=Buffer.from(JSON.stringify(state,null,2)+'\n').toString('base64');
  const data=await own(filePath,{method:'PUT',body:{branch,message:'Update macOS queue state [skip ci]',content,...(blob?{sha:blob}:{})}});
  blob=data.content.sha;
}
async function load() {
  const ref=await own(refPath,{allow404:true});
  if (!ref) throw new Error('Migrated queue state branch missing; refusing to initialize a new authority.');
  const data=await own(filePath+'?ref='+branch);
  blob=data.sha; 
  return parseMigratedState(data);
}
const predecessor=await readFrozenPredecessor({own,anonymous:(path,opts)=>request(null,path,opts)},predecessorSha);
const state=await load();
if (state.startedAt!==predecessor.startedAt) throw new Error('Migrated state has a different history origin; refusing admission');
const manual=requestRepo||requestTask||requestVersion?{id:runId,repository:requestRepo,task:requestTask,version:requestVersion||'',at:Date.now()}:null;
// A terminal outcome is durably recorded before the next admission is considered.
// A single bounded Linux process bridges cron delays without a second Mac runner.
async function manualWaiting() {
  // Workflow-level concurrency queues other runs before they can persist
  // manual inputs. Don't starve those behind a long-running Linux poll.
  for (const status of ['queued','pending','waiting','requested']) {
    const pending=await own(wf(repository,'mac-queue.yml')+'/runs?event=workflow_dispatch&status='+status+'&per_page=20');
    if (!Array.isArray(pending?.workflow_runs)) throw new Error('Could not verify waiting controller runs');
    // GitHub can still list this run as queued just after it starts. Yielding to ourselves
    // ended the relay chain on 2026-12-24 (13:40Z), so only another run counts.
    if (pending.workflow_runs.some(r=>String(r.id)!==String(runId))) return true;
  }
  return false;
}
const result=await drain({step: manual=>tick({state,projects,api,save,manual,admitNew:drainOnly!=='true',observeNow:Date.now}),
  manual, shouldYield: manualWaiting, watchIdle: true, report: status=>console.log(JSON.stringify(status))});
if(result.status.endsWith('uncertain')) throw new Error('Admission state is uncertain; fail closed. Inspect the recorded request before attempting recovery.');
// Hand over to the next controller run ourselves: cron alone has left the queue unattended for hours.
if (shouldRelay(result, await manualWaiting())) {
  await own(wf(repository,'mac-queue.yml')+'/dispatches',{method:'POST',body:{ref:'main'}});
  console.log(JSON.stringify({status:'relayed'}));
}
