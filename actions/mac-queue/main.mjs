import { tick, readConfig, emptyState, drain, shouldRelay, devReceiptPresent } from './controller.mjs';
import { parsePinnedDevReceipt } from './archive-payload.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { GITHUB_REPOSITORY: repository, GITHUB_SHA: initialCommit,
  GITHUB_TOKEN: stateToken, MAC_QUEUE_TOKEN: runnerToken, MAC_QUEUE_TARGETS: raw,
  REQUEST_REPO: requestRepo, REQUEST_TASK: requestTask, REQUEST_VERSION: requestVersion, GITHUB_RUN_ID: runId }=process.env;
if (!stateToken || !runnerToken) throw new Error('Queue credentials are missing; nothing will be admitted.');
const owner=repository.split('/')[0];
const projects=readConfig(raw,owner);
const base='https://api.github.com';
async function request(token,path,{method='GET',body,allow404=false}={}) {
  const r=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),
    Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',
    'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),
    signal:AbortSignal.timeout(30000)});
  if (r.status===404 && allow404) return null;
  if (!r.ok) throw new Error(method+' '+path+' returned '+r.status);
  const result=await r.text();
  return result?JSON.parse(result):null;
}
const remote=(path,opts)=>request(runnerToken,path,opts);
const own=(path,opts)=>request(stateToken,path,opts);
const wf=(repo,file)=>'/repos/'+repo+'/actions/workflows/'+encodeURIComponent(file);
const runPath=(repo,id)=>'/repos/'+repo+'/actions/runs/'+id;
const exec=promisify(execFile);
const oid=value=>typeof value==='string' && /^[a-f0-9]{40}$/.test(value);
const pinScript=fileURLToPath(new URL('../pin-dev-receipt/pin.sh',import.meta.url));
const api={
  // Reuse the existing receipt verifier; a green workflow alone is not a signed binary.
  signedReceipt: async(repo,workflow)=>{
    const dir=await mkdtemp(join(tmpdir(),'macq-receipt-'));
    const out=join(dir,'output');
    try {
      await exec('bash',[pinScript],{env:{...process.env,GH_TOKEN:runnerToken,
        WORKFLOW:workflow,VALIDATION_WORKFLOW:'',GITHUB_REPOSITORY:repo,GITHUB_OUTPUT:out},
        timeout:120000,maxBuffer:65536});
      const receipt=parsePinnedDevReceipt(await readFile(out,'utf8').catch(e=>{
        if(e.code==='ENOENT') return '';
        throw e;
      }));
      if(!receipt) return null;
      const run=await remote(runPath(repo,receipt.runId));
      if(run.status!=='completed'||run.conclusion!=='success'||run.head_sha!==receipt.sha||
         run.head_branch!=='main'||run.head_repository?.full_name!==repo||
         run.event!=='workflow_dispatch'||!/^macq:/.test(run.display_title??'')) return null;
      return devReceiptPresent(await remote(runPath(repo,receipt.runId)+'/artifacts?name=dev-receipt&per_page=100'),receipt.runId,receipt.sha)
        ?receipt:null;
    } finally {await rm(dir,{recursive:true,force:true});}
  },
  tree: async(repo,sha)=>{
    if(!oid(sha)) throw new Error('Invalid source SHA');
    const commit=await remote('/repos/'+repo+'/git/commits/'+sha);
    if(commit.sha!==sha||!oid(commit.tree?.sha)) throw new Error('Source tree mismatch');
    const tree=await remote('/repos/'+repo+'/git/trees/'+commit.tree.sha+'?recursive=1');
    if(tree.sha!==commit.tree.sha) throw new Error('Recursive tree mismatch');
    return tree;
  },
  head: async(repo,branch)=>(await remote('/repos/'+repo+'/commits/'+encodeURIComponent(branch))).sha,
  run: (repo,id)=>remote(runPath(repo,id)),
  devReceipt: async(repo,id,sha)=>devReceiptPresent(
    await remote(runPath(repo,id)+'/artifacts?name=dev-receipt&per_page=100'),id,sha),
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
    const r=await remote(wf(repo,file)+'/dispatches',{method:'POST',body:{ref,inputs}});
    return r?.workflow_run_id ?? null;
  },
  find: async(repo,file,id)=>{
    const data=await remote(wf(repo,file)+'/runs?event=workflow_dispatch&per_page=100');
    return data.workflow_runs.filter(r=>r.display_title==='macq:'+id);
  },
  hasActive: async(repo,files)=>{
    const metadata=await remote('/repos/'+repo);
    if(metadata.private!==false) throw new Error('Public queue cannot register a private repository');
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
  if (!ref) {
    // Publish the initial state branch atomically: if interrupted before create-ref,
    // there is no branch and no admitted child; the next poll may safely bootstrap.
    const state=emptyState();
    const commit=await own('/repos/'+repository+'/git/commits/'+initialCommit);
    const tree=await own('/repos/'+repository+'/git/trees',{method:'POST',body:{base_tree:commit.tree.sha,tree:[{path:'mac-queue-state.json',mode:'100644',type:'blob',content:JSON.stringify(state,null,2)+'\n'}]}});
    const created=await own('/repos/'+repository+'/git/commits',{method:'POST',body:{message:'Initialize macOS queue state [skip ci]',tree:tree.sha,parents:[initialCommit]}});
    await own('/repos/'+repository+'/git/refs',{method:'POST',body:{ref:'refs/heads/'+branch,sha:created.sha}});
  }
  const data=await own(filePath+'?ref='+branch);
  blob=data.sha; 
  const state=JSON.parse(Buffer.from(data.content,'base64').toString('utf8'));
  if (!state.completed || !Array.isArray(state.manual) || !Object.hasOwn(state,'active')) throw new Error('Queue state invalid; refusing to admit any job.');
  return state;
}
const state=await load();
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
const result=await drain({step: manual=>tick({state,projects,api,save,manual}),
  manual, shouldYield: manualWaiting, watchIdle: true, report: status=>console.log(JSON.stringify(status))});
if(result.status.endsWith('uncertain')) throw new Error('Admission state is uncertain; fail closed. Inspect the recorded request before attempting recovery.');
// Hand over to the next controller run ourselves: cron alone has left the queue unattended for hours.
if (shouldRelay(result, await manualWaiting())) {
  await own(wf(repository,'mac-queue.yml')+'/dispatches',{method:'POST',body:{ref:'main'}});
  console.log(JSON.stringify({status:'relayed'}));
}
