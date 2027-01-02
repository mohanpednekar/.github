// One durable admission controller for every registered macOS workflow.
// No signing secrets leave the application repositories.
import { randomUUID } from 'node:crypto';
import { ExhaustedTransientRead } from './read-transport.mjs';
import { projectContract, deferralContract, recoveryContract } from './project-contracts.mjs';
export { devGates } from './project-contracts.mjs';

// Artifact existence is scheduling evidence only. The consumer downloads
// and validates the receipt contents before any Mac or promotion.
export function devReceiptPresent(data,runId,sha,now=Date.now()) {
  if (!Array.isArray(data?.artifacts) || data.total_count!==data.artifacts.length)
    throw new Error('Cannot verify complete Dev receipt metadata');
  const live=data.artifacts.filter(a=>a.name==='dev-receipt' && a.expired===false);
  if (live.length>1) throw new Error('Ambiguous Dev receipt metadata');
  if (!live.length) return false;
  const a=live[0];
  if (String(a.workflow_run?.id)!==String(runId) || a.workflow_run?.head_sha!==sha ||
      a.workflow_run?.head_branch!=='main' || !Number.isFinite(Date.parse(a.expires_at)))
    throw new Error('Mismatched Dev receipt metadata');
  return Date.parse(a.expires_at)>now;
}
const completeList = (data,key)=>Array.isArray(data?.[key]) && data.total_count===data[key].length;
const exactRun = (r,repo,branch,sha,gate)=>r?.workflow_id===gate.id && r.path===gate.path &&
  r.event===gate.event && r.head_sha===sha && r.head_branch===branch &&
  r.repository?.full_name===repo && r.head_repository?.full_name===repo &&
  r.repository?.id===projectContract(repo)?.repositoryId && r.head_repository?.id===projectContract(repo)?.repositoryId &&
  Number.isSafeInteger(r.id) && r.id>0 && Number.isSafeInteger(r.run_attempt) && r.run_attempt>0;
const greenRun = r=>r.status==='completed' && r.conclusion==='success';
// Run and required-job checks are strictly exact, complete and latest. A
// newer pending/rerun or unknown provider is never replaced by old success.
export async function exactDevGreen(repo,branch,sha,{runs,jobs,run}) {
  const gates=projectContract(repo)?.devGates;
  if (!gates || branch!=='main' || !/^[a-f0-9]{40}$/.test(sha)) return false;
  for (const gate of gates) {
    const list=await runs(repo,gate,branch,sha);
    if (!completeList(list,'workflow_runs')) return false;
    const matching=list.workflow_runs.filter(r=>r.workflow_id===gate.id && r.event===gate.event);
    if (!matching.length || matching.some(r=>!exactRun(r,repo,branch,sha,gate) ||
        !Number.isFinite(Date.parse(r.created_at)))) return false;
    const latest=matching.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id)[0];
    if (!greenRun(latest)) return false;
    const result=await jobs(repo,latest.id,latest.run_attempt);
    if (!completeList(result,'jobs') || result.jobs.some(j=>j.run_id!==latest.id ||
        j.head_sha!==sha || j.head_branch!==branch || !Number.isSafeInteger(j.run_attempt) ||
        j.run_attempt<1 || j.run_attempt>latest.run_attempt)) return false;
    if (!gate.jobs.every(name=>{
      const required=result.jobs.filter(j=>j.name===name);
      return required.length===1 && greenRun(required[0]) &&
        required[0].labels?.some(label=>/^ubuntu(?:-|$)/i.test(label));
    })) return false;
    // A rerun may have begun during the job read. Never use a prior attempt's
    // success as evidence for the new attempt.
    const current=await run(repo,latest.id);
    if (!exactRun(current,repo,branch,sha,gate) || current.id!==latest.id ||
        current.run_attempt!==latest.run_attempt || !greenRun(current)) return false;
  }
  return true;
}
// The controller and the caller's last Linux job use the same provider proof.
export const devEvidenceReader = request => ({
  runs:(repo,gate,branch,sha)=>request('/repos/'+repo+'/actions/runs?branch='+encodeURIComponent(branch)+
    '&head_sha='+sha+'&event='+encodeURIComponent(gate.event)+'&per_page=100'),
  jobs:(repo,id)=>request('/repos/'+repo+'/actions/runs/'+id+'/jobs?filter=latest&per_page=100'),
  run:(repo,id)=>request('/repos/'+repo+'/actions/runs/'+id),
});
const terminal = r => r.status === 'completed';
const mac = j => (j.labels || []).some(l => /macos|xcode/i.test(l));
const dropped = j => mac(j) && j.conclusion === 'cancelled' &&
  !j.runner_name && !(j.steps || []).length && j.runnerDropConfirmed===true;
// A normal run has an absent or skipped marker. A successful explicit marker
// is trusted only on the exact terminal automatic Dev grant, with no Mac work.
export function devDeferred(run,jobs,a) {
  const {marker: name, prerequisite, archive}=deferralContract(a.repository);
  const rows=jobs.filter(j=>j.name===name);
  if (!rows.length) return false;
  if (rows.length===1 && rows[0].conclusion==='skipped') return false;
  const marker=rows[0];
  const before=jobs.filter(j=>j.name===prerequisite);
  const upload=jobs.filter(j=>j.name===archive);
  const skipped=j=>j.conclusion==='skipped' && !j.runner_name && !j.runner_id && !j.steps?.length;
  const exact=j=>j.run_id===a.runId && j.head_sha===a.sha && j.head_branch==='main';
  if (rows.length!==1 || run.id!==a.runId || run.head_sha!==a.sha || run.head_branch!=='main' ||
      run.repository?.full_name!==a.repository || run.head_repository?.full_name!==a.repository ||
      run.event!=='workflow_dispatch' || run.display_title!=='macq:'+a.queueId ||
      run.run_attempt!==(a.runAttempt??1) || !terminal(run) || run.conclusion!=='success' ||
      a.key!==a.repository+':dev' || a.slot!==a.sha || a.manual ||
      !jobs.every(exact) || marker.run_attempt!==run.run_attempt ||
      before.length!==1 || before[0].run_attempt!==run.run_attempt ||
      before[0].status!=='completed' || before[0].conclusion!=='success' ||
      !before[0].labels?.some(label=>/^ubuntu(?:-|$)/i.test(label)) ||
      upload.length!==1 || !skipped(upload[0]) ||
      marker.status!=='completed' || marker.conclusion!=='success' ||
      !marker.labels?.some(label=>/^ubuntu(?:-|$)/i.test(label)) ||
      jobs.some(j=>mac(j) && !skipped(j))) {
    throw new Error('Ambiguous Dev deferral marker; retain durable grant');
  }
  return true;
}
const realFailure = j => ['failure', 'timed_out', 'startup_failure'].includes(j.conclusion)
  || (j.conclusion === 'cancelled' && !dropped(j));
// Every Mac job was dropped by GitHub for want of a Mac (or skipped), and nothing really failed.
export const onlyMissedMac = jobs => jobs.some(dropped) && !jobs.some(realFailure) &&
  jobs.every(j=>!mac(j)||dropped(j)||j.conclusion==='skipped');
export function canRetry(run, jobs) {
  return run.run_attempt < 8 && run.conclusion !== 'success' &&
    jobs.some(dropped) && !jobs.some(realFailure) &&
    // A full retry must not repeat any Mac job that already ran. In particular, never repeat an archive or successful native validation.
    jobs.every(j=>!mac(j)||dropped(j)||j.conclusion==='skipped');
}
// Only the exact reviewed per-project adapter may authorize recovery.
const validRecoveryOptIn=(p,t)=>Boolean(recoveryContract(p.repository)) &&
  (p.branch??'main')==='main' && t.id==='nightly' && t.trigger==='daily' &&
  t.workflow===recoveryContract(p.repository).nightlyWorkflow && !Object.keys(t.inputs??{}).length &&
  p.tasks.filter(x=>x.id==='dev' && x.trigger==='change' && x.workflow===recoveryContract(p.repository).devWorkflow).length===1;
const validId=n=>Number.isSafeInteger(n) && n>0;
export function devReceiptIdentity(data,runId,sha,now=Date.now()) {
  if (!devReceiptPresent(data,runId,sha,now)) return null;
  const a=data.artifacts.find(a=>a.name==='dev-receipt' && a.expired===false);
  if (!validId(a.id) || !/^sha256:[a-f0-9]{64}$/.test(a.digest??'') || !validId(a.size_in_bytes) ||
      a.size_in_bytes>65536 || !Number.isSafeInteger(Date.parse(a.created_at))) return null;
  return {id:a.id,digest:a.digest,createdAt:Date.parse(a.created_at)};
}
const receiptToken=(record)=>validId(record?.runId) && validId(record.runAttempt) &&
  validId(record.receiptIdentity?.id) && /^sha256:[a-f0-9]{64}$/.test(record.receiptIdentity?.digest??'') &&
  validId(record.receiptIdentity?.createdAt)
    ? [record.runId,record.runAttempt,record.receiptIdentity.id,record.receiptIdentity.digest.slice(7),record.receiptIdentity.createdAt].join(':') : null;
export function readConfig(raw, owner) {
  const value = JSON.parse(raw);
  if (!Array.isArray(value) || !value.length) throw new Error('Configure registered projects first');
  const ids = new Set(), repositoryIds = new Set();
  return value.map(p => {
    if (typeof p.repository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(p.repository) ||
        (!p.repository?.startsWith(owner + '/') && !(owner === 'mohanpednekar' &&
          p.repository.startsWith('Mohan-Pednekar-Studio/') && projectContract(p.repository))) ||
        !Array.isArray(p.tasks) || !p.tasks.length) throw new Error('Invalid registered project');
    const repositoryId=projectContract(p.repository)?.repositoryId;
    if (repositoryId && repositoryIds.has(repositoryId)) throw new Error('Duplicate repository identity (old/new alias)');
    if (repositoryId) repositoryIds.add(repositoryId);
    const workflow = w => typeof w === 'string' && /^[\w.-]+\.ya?ml$/.test(w);
    for (const t of p.tasks) {
      if (!/^[\w-]+$/.test(t.id) || !workflow(t.workflow) ||
          !['change','daily','weekly','manual'].includes(t.trigger) ||
          ids.has(p.repository + ':' + t.id)) throw new Error('Invalid or duplicate task');
      ids.add(p.repository + ':' + t.id);
      if (t.recoverNightly === true && !validRecoveryOptIn(p,t))
        throw new Error('Nightly recovery requires an exact registered Studio main daily caller');
      if (t.recoverNightly !== undefined && typeof t.recoverNightly!=='boolean')
        throw new Error('Invalid Nightly recovery opt-in');
      if (t.inputs && Object.keys(t.inputs).some(k => ['queue_id','expected_sha','recovery_dev_receipt','recovery_dev_run_id'].includes(k)))
        throw new Error('Reserved dispatch inputs');
      if (t.inputs && Object.values(t.inputs).some(v => typeof v !== 'string'))
        throw new Error('Task inputs must be strings');
    }
    if (p.watchWorkflows && (!Array.isArray(p.watchWorkflows) || !p.watchWorkflows.every(workflow)))
      throw new Error('Invalid legacy workflow list');
    return {...p, branch: p.branch || 'main'};
  });
}
export const emptyState = (now=Date.now()) => ({active:null, completed:{}, manual:[], startedAt:now});
const day = n => Math.floor(n / 86400000);
const week = n => Math.floor((day(n) + 3) / 7); // UTC week starts Monday
const idOf = (p,t) => p.repository + ':' + t.id;
// A repository transfer retains historical records under the old exact key.
// For the new Studio Pancha Dev key, even a mistakenly copied legacy record
// is not completion evidence. Only finalization of an actually admitted
// Studio Dev grant writes its canonical provenance, never a migration.
const studioPanchaDev = (repository,task)=>repository==='Mohan-Pednekar-Studio/panchatarka' && task==='dev';
function completionFor(p,t,state) {
  const last=state.completed[idOf(p,t)];
  if (studioPanchaDev(p.repository,t.id) && t.trigger==='change' &&
      last?.admittedRepository!==p.repository) return undefined;
  return last;
}

const coolingDown = (state,key,slot,now) => state.cooldowns?.[key]?.slot===slot &&
  Number.isFinite(state.cooldowns[key].until) && now<state.cooldowns[key].until;
// Share the exact build-eligibility rule with terminal deferral. This
// reader never changes completed history or releases an admitted grant.
async function changeDue(p,t,sha,state,api,now) {
  const key=idOf(p,t);
  if (coolingDown(state,key,sha,now)) return false;
  const last=completionFor(p,t,state);
  if (last?.slot!==sha) return true;
  if (last.conclusion!=='failure' || last.checked || !last.runId) return false;
  return onlyMissedMac(await api.jobs(p.repository,last.runId));
}
// An unavailable gate is not eligible. It must not starve other projects.
async function greenChange(p,sha,api) {
  try { return await api.green(p.repository,p.branch,sha)===true; }
  catch { return false; }
}
// Opt-in only after an exact protected consumer binds the complete immutable
// Dev receipt token (run, attempt, artifact ID, digest) before any Mac job.
async function nightlyRecovery(p,t,sha,last,slot,state,api,now) {
  const key=idOf(p,t), validSha=value=>typeof value==='string' && /^[a-f0-9]{40}$/.test(value);
  if (t.recoverNightly!==true || !validRecoveryOptIn(p,t) ||
      last?.slot!==slot || last.conclusion!=='failure' ||
      !validSha(sha) || !validSha(last.sha) || sha===last.sha ||
      !validId(last.runId) || !validId(last.runAttempt) || !Number.isFinite(last.at) ||
      !validId(last.runObservedAt) || day(last.runObservedAt)!==day(now) ||
      (Object.hasOwn(state.nightlyRecovery??{},key) &&
        (!/^\d+$/.test(String(state.nightlyRecovery[key])) || Number(state.nightlyRecovery[key])>=Number(slot))))
    return null;
  const contract=recoveryContract(p.repository);
  const devTask=p.tasks.find(x=>x.id==='dev' && x.trigger==='change');
  const dev=devTask && completionFor(p,devTask,state);
  if (!dev || dev.slot!==sha || dev.sha!==sha || dev.conclusion!=='success' || dev.devReceipt!==true ||
      !receiptToken(dev) || !validId(dev.runObservedAt) || dev.runObservedAt<=last.runObservedAt || dev.runObservedAt>now ||
      dev.receiptIdentity.createdAt<=last.runObservedAt)
    return null;
  const repoId=projectContract(p.repository).repositoryId;
  const exact=(r,record,workflow,id)=>r?.id===record.runId && r.head_sha===record.sha &&
    r.head_branch===p.branch && r.event==='workflow_dispatch' && r.path==='.github/workflows/'+workflow &&
    r.workflow_id===id && r.repository?.full_name===p.repository && r.repository?.id===repoId &&
    r.head_repository?.full_name===p.repository && r.head_repository?.id===repoId &&
    /^macq:.+/.test(r.display_title??'') && r.run_attempt===record.runAttempt && r.status==='completed' &&
    r.conclusion===record.conclusion && Number.isFinite(Date.parse(r.updated_at)) &&
    r.updated_at===record.runUpdatedAt && Date.parse(r.updated_at)<=record.runObservedAt;
  // GitHub's artifact relationship does not name a run attempt. Require
  // the exact attempt endpoint and a creation timestamp strictly inside the
  // attempt. For a rerun, prove the preceding attempt ended before this
  // attempt started; overlapping/unknown clocks cannot establish ownership.
  const attemptWindow=async(record,workflow,id)=>{
    const r=await api.recoveryAttempt(p.repository,record.runId,record.runAttempt);
    if (!exact(r,record,workflow,id) || !Number.isFinite(Date.parse(r.run_started_at))) return false;
    const start=Date.parse(r.run_started_at), end=Date.parse(r.updated_at);
    if (start>=end || r.run_started_at!==record.runStartedAt) return false;
    if(record.runAttempt>1) {
      const prior=await api.recoveryAttempt(p.repository,record.runId,record.runAttempt-1);
      if (prior?.id!==record.runId || prior.workflow_id!==id || prior.head_sha!==record.sha ||
          prior.head_branch!==p.branch || prior.event!=='workflow_dispatch' || prior.path!=='.github/workflows/'+workflow ||
          prior.repository?.id!==repoId || prior.repository?.full_name!==p.repository ||
          prior.head_repository?.id!==repoId || prior.head_repository?.full_name!==p.repository ||
          prior.run_attempt!==record.runAttempt-1 || prior.status!=='completed' ||
          !Number.isFinite(Date.parse(prior.updated_at)) || Date.parse(prior.updated_at)>=start) return false;
    }
    return !record.receiptIdentity || (record.receiptIdentity.createdAt>start &&
      record.receiptIdentity.createdAt<=end);
  };
  const runs=async()=>{
    const failed=await api.run(p.repository,last.runId);
    const signed=await api.run(p.repository,dev.runId);
    if (!(exact(failed,last,t.workflow,contract.nightlyId) && exact(signed,dev,devTask.workflow,contract.devId) &&
      Date.parse(signed.updated_at)>last.runObservedAt &&
      await attemptWindow(last,t.workflow,contract.nightlyId) &&
      await attemptWindow(dev,devTask.workflow,contract.devId))) return false;
    // The exact old attempt endpoint can remain completed after a retry
    // begins; check the latest provider attempts again AFTER all reads.
    return exact(await api.run(p.repository,last.runId),last,t.workflow,contract.nightlyId) &&
      exact(await api.run(p.repository,dev.runId),dev,devTask.workflow,contract.devId);
  };
  try {
    if (!await runs()) return null;
    const data=await api.recoveryJobs(p.repository,last.runId,last.runAttempt);
    if (!completeList(data,'jobs') || data.jobs.length!==4 ||
        new Set(data.jobs.map(j=>j.id)).size!==4 ||
        data.jobs.some(j=>!validId(j.id) || j.run_id!==last.runId || j.head_sha!==last.sha ||
          j.head_branch!==p.branch || j.run_attempt!==last.runAttempt || j.status!=='completed')) return null;
    const named=name=>data.jobs.filter(j=>j.name===name);
    const [native]=named(contract.nativeJob);
    if (named(contract.nativeJob).length!==1 || !['failure','timed_out'].includes(native.conclusion) ||
        !native.labels?.includes('xcode-27') || !validId(native.runner_id) || !native.runner_name ||
        !Array.isArray(native.steps) || !native.steps.some(s=>s.status==='completed' &&
          ['failure','timed_out'].includes(s.conclusion)) ||
        !['admission','pin'].every(name=>named(name).length===1 && named(name)[0].conclusion==='success' &&
          named(name)[0].labels?.some(label=>/^ubuntu(?:-|$)/i.test(label))) ||
        named('promote').length!==1 || named('promote')[0].conclusion!=='skipped') return null;
    const artifact=await api.receiptIdentity(p.repository,dev.runId,sha);
    if (artifact?.id!==dev.receiptIdentity.id || artifact?.digest!==dev.receiptIdentity.digest || artifact?.createdAt!==dev.receiptIdentity.createdAt ||
        !await greenChange(p,sha,api) || await api.head(p.repository,p.branch)!==sha ||
        !await runs()) return null;
    const finalArtifact=await api.receiptIdentity(p.repository,dev.runId,sha);
    if (finalArtifact?.id!==artifact.id || finalArtifact?.digest!==artifact.digest || finalArtifact?.createdAt!==artifact.createdAt || !await runs() ||
        await api.head(p.repository,p.branch)!==sha) return null;
    return receiptToken(dev);
  } catch { return null; }
}

// Polling steps never select another item while the admitted child is not terminal.
export async function tick({state, projects, api, save, now=Date.now(), manual, uuid=randomUUID, admitNew=true, observeNow=()=>now}) {
  if (manual) {
    const project = projects.find(p => p.repository === manual.repository);
    const task = project?.tasks.find(t => t.id === manual.task && t.trigger === 'manual');
    if (!task) throw new Error('Not a registered manual task');
    if (task.allowVersion ? !/^[0-9]{2}\.[1-9][0-9]?\.[1-9][0-9]?$/.test(manual.version??'') : Boolean(manual.version)) throw new Error('Manual version is required for the registered candidate only');
    if (!state.manual.some(r => r.id === manual.id) && !state.completed['manual:'+manual.id] && state.active?.key !== 'manual:'+manual.id) {
      state.manual.push(manual);
      await save(state);
    }
  }
  let a=state.active;
  if (a) {
    if (!a.runId) {
      // Dispatch may have succeeded even if the response was lost. Never dispatch again blindly.
      const matches=await api.find(a.repository,a.workflow,a.queueId);
      if (matches.length !== 1) return {status:'dispatch-uncertain',id:a.queueId,matches:matches.length};
      a.runId=matches[0].id;
      await save(state);
    }
    const run=await api.run(a.repository,a.runId);
    if (a.retryAttempt && run.run_attempt < a.retryAttempt)
      return {status:'retry-uncertain',runId:a.runId};
    if (a.retryAttempt) { a.runAttempt=a.retryAttempt; delete a.retryAttempt; await save(state); }
    if (!terminal(run)) return {status:'active',runId:a.runId};
    // Unexpected terminal attempt metadata cannot release the durable lease.
    // Only the exact currently admitted attempt is ours to finalize.
    if (run.run_attempt!==(a.runAttempt??1)) return {status:'retry-uncertain',runId:a.runId};
    const jobs=await api.jobs(a.repository,a.runId);
    // A main-branch move between selection and dispatch is rejected by the Linux guard.
    // No Mac ran, so a daily/weekly slot is still due (and a manual request is restored).
    if (run.head_sha && run.head_sha !== a.sha && !jobs.some(j=>mac(j) && j.runner_name)) {
      if (a.manual) state.manual.unshift(a.manual);
      state.active=null;
      await save(state);
      return {status:'finished',runId:a.runId,conclusion:'stale-before-admission'};
    }
    // A confirmed unacquired automatic check has not consumed a Mac or
    // validated anything. Yield its terminal grant once to waiting Dev
    // builds, rather than retrying an older run while a reviewed fix waits.
    // Never inspect pending work while the admitted run is nonterminal,
    // a dispatch/rerun is ambiguous, or an actual Mac job ran.
    const admittedProject=projects.find(p=>p.repository===a.repository);
    const admittedTask=admittedProject?.tasks.find(t=>idOf(admittedProject,t)===a.key);
    if (admittedTask?.trigger==='change' && devDeferred(run,jobs,a)) {
      if (await api.devReceipt(a.repository,a.runId,a.sha)!==false)
        throw new Error('Deferred Dev has unexpected receipt; retain durable grant');
      // Never close the slot: a transient proof outage can recover on this
      // exact SHA. A short cooldown avoids dispatch churn during that outage.
      state.cooldowns??={};
      state.cooldowns[a.key]={slot:a.slot,until:now+2*60000};
      state.active=null;
      await save(state);
      return {status:'finished',runId:a.runId,conclusion:'deferred-before-mac'};
    }
    if (run.conclusion!=='success' && onlyMissedMac(jobs) &&
        ['daily','weekly'].includes(admittedTask?.trigger)) {
      let waitingBuild=false;
      for (const p of projects) {
        const builds=p.tasks.filter(t=>t.trigger==='change');
        if (!builds.length) continue;
        const head=await api.head(p.repository,p.branch);
        if (typeof head!=='string' || !head) throw new Error('Cannot verify pending Dev HEAD');
        for (const t of builds) if (await changeDue(p,t,head,state,api,now) && await greenChange(p,head,api)) waitingBuild=true;
      }
      if (waitingBuild) {
        // This is one *terminal* defer, not cancellation or a completed
        // validation. Persist the build turn before releasing the grant.
        state.buildTurn=true;
        state.active=null;
        await save(state);
        return {status:'finished',runId:a.runId,conclusion:'deferred-for-dev'};
      }
    }
    // Only a terminal, confirmed never-acquired automatic Dev can be
    // superseded. Active runs and every real Mac step remain untouched.
    if (admittedTask?.trigger==='change' && run.conclusion!=='success' && onlyMissedMac(jobs)) {
      const head=await api.head(admittedProject.repository,admittedProject.branch);
      if (typeof head!=='string' || !head) throw new Error('Cannot verify current Dev HEAD');
      const green=await greenChange(admittedProject,head,api);
      const current=await api.head(admittedProject.repository,admittedProject.branch);
      if (head!==a.sha || !green || current!==head) {
        state.active=null;
        await save(state);
        return {status:'finished',runId:a.runId,conclusion:head!==a.sha && green && current===head
          ? 'superseded-before-retry' : 'deferred-for-current-green'};
      }
    }
    if (run.run_attempt === (a.runAttempt??1) && canRetry(run,jobs)) {
      if (now-Date.parse(run.updated_at) < Math.min(run.run_attempt*120000,600000))
        return {status:'retry-backoff',runId:a.runId};
      // Persist before the request; a lost response must not cause duplicate reruns.
      a.retryAttempt=run.run_attempt+1;
      await save(state);
      await api.retry(a.repository,a.runId);
      return {status:'retry-requested',runId:a.runId};
    }
    // A run that used up its retries only because GitHub never found a Mac didn't test or build
    // anything: it doesn't close the slot. The item goes back in line for a fresh run, so a long
    // Mac shortage can't leave the newest build unbuilt until the next commit.
    if (run.conclusion !== 'success' && onlyMissedMac(jobs)) {
      if (a.manual) state.manual.unshift(a.manual);
      // Bounded backoff after exhausted acquisition retries. A new change
      // SHA or daily window stays independently eligible.
      state.cooldowns??={};
      state.cooldowns[a.key]={slot:a.slot,until:now+15*60000};
      state.active=null;
      await save(state);
      return {status:'finished',runId:a.runId,conclusion:'no-mac'};
    }
    const receipt=admittedTask?.trigger==='change' && run.conclusion==='success'
      ? {devReceipt:await api.devReceipt(a.repository,a.runId,a.sha)} : {};
    // Recovery evidence is additive, never inferred for old records or required
    // to release an ordinary completed lease. An unavailable artifact proof
    // simply leaves this Dev ineligible for same-day recovery.
    let receiptIdentity, runStartedAt;
    const recoveryAdapter=recoveryContract(a.repository);
    if (recoveryAdapter && (a.key===a.repository+':dev' || a.key===a.repository+':nightly')) {
      try {
        const attempt=await api.recoveryAttempt(a.repository,a.runId,run.run_attempt);
        const expectedId=a.key.endsWith(':dev')?recoveryAdapter.devId:recoveryAdapter.nightlyId;
        if (attempt?.id===run.id && attempt.workflow_id===expectedId && attempt.run_attempt===run.run_attempt &&
            attempt.head_sha===a.sha && attempt.status==='completed' && attempt.conclusion===run.conclusion &&
            attempt.updated_at===run.updated_at && Number.isFinite(Date.parse(attempt.run_started_at)) &&
            Date.parse(attempt.run_started_at)<Date.parse(attempt.updated_at)) {
          runStartedAt=attempt.run_started_at;
          if (receipt.devReceipt===true && a.key===a.repository+':dev') {
            const proof=await api.receiptIdentity(a.repository,a.runId,a.sha);
            const again=await api.run(a.repository,a.runId);
            const attemptAgain=await api.recoveryAttempt(a.repository,a.runId,run.run_attempt);
            if (proof && proof.createdAt>Date.parse(runStartedAt) && proof.createdAt<=Date.parse(run.updated_at) &&
                again.id===run.id && again.run_attempt===run.run_attempt && again.updated_at===run.updated_at &&
                again.status==='completed' && again.conclusion==='success' &&
                attemptAgain.id===attempt.id && attemptAgain.run_attempt===attempt.run_attempt &&
                attemptAgain.updated_at===attempt.updated_at && attemptAgain.run_started_at===runStartedAt &&
                attemptAgain.status==='completed' && attemptAgain.conclusion==='success') receiptIdentity=proof;
          }
        }
      } catch { /* ordinary completion remains valid */ }
    }
    const observed=observeNow();
    const runObservedAt=Number.isFinite(observed) && observed>=now &&
      Date.parse(run.updated_at)<=observed ? observed : undefined;
    const canonicalProvenance=admittedTask?.trigger==='change' &&
      studioPanchaDev(a.repository,admittedTask.id) && a.key===a.repository+':dev'
      ? {admittedRepository:a.repository} : {};
    state.completed[a.key]={slot:a.slot, sha:a.sha, at:now, runId:a.runId, runAttempt:run.run_attempt, runUpdatedAt:run.updated_at,runStartedAt,runObservedAt, conclusion:run.conclusion,...receipt,...(receiptIdentity?{receiptIdentity}:{}),...canonicalProvenance};
    if (state.cooldowns) delete state.cooldowns[a.key];
    state.active=null;
    await save(state);
    // Report this exact outcome before looking at other work on the next tick.
    return {status:'finished',runId:a.runId,conclusion:run.conclusion};
  }
  // Migration drain: finalize only the existing active grant. A pending manual
  // request can be recorded above and copied unchanged; never admit a new one.
  if (!admitNew) return {status:'drained'};
  // Initial migration and recovery: bail out if any tracked legacy or manually
  // started Mac-bearing workflow is still running. No job is ever cancelled.
  for (const p of projects) {
    const workflows=[...new Set([...p.tasks.map(t=>t.workflow),...(p.watchWorkflows||[])])];
    try {
      if (await api.hasActive(p.repository,workflows)) return {status:'legacy-active',repository:p.repository};
    } catch (error) {
      // An explicitly idle automatic tick has not acquired a lease or written
      // any state. Exhausted transient GETs cannot prove the global Mac guard,
      // so admit nobody, preserve the slot, and let the existing bounded drain
      // poll (or relay at its budget). Never handle writes, identity/auth errors,
      // active settlement, or the initial registration of a manual request here.
      if (!manual && state.active===null && error instanceof ExhaustedTransientRead)
        return {status:'provider-read-unavailable',repository:p.repository,phase:'idle-active-check'};
      throw error;
    }
  }
  let candidates=[];
  for (const p of projects) {
    const sha=await api.head(p.repository,p.branch);
    for (const t of p.tasks) {
      const key=idOf(p,t);
      if (t.trigger==='manual') {
        for (const m of state.manual.filter(m=>m.repository===p.repository && m.task===t.id)) {
          if (!coolingDown(state,'manual:'+m.id,m.id,now)) candidates.push({p,t,sha,key:'manual:'+m.id,slot:m.id,manual:m,priority:1.2,age:m.at});
        }
        continue;
      }
      const slot=t.trigger==='change'?sha:t.trigger==='daily'?String(day(now)):String(week(now));
      const last=completionFor(p,t,state);
      if (coolingDown(state,key,slot,now)) continue;
      // Preserve the previous verified Nightly. Only an explicitly enabled
      // caller can receive one recovery grant for a real same-day failure,
      // backed by a strictly newer exact green signed Dev receipt.
      let recoveryDevReceipt=null;
      if (t.trigger==='daily' && last && /^\d+$/.test(String(last.slot)) && Number(last.slot)>=Number(slot)) {
        recoveryDevReceipt=await nightlyRecovery(p,t,sha,last,slot,state,api,now);
        if (!recoveryDevReceipt) continue;
      }
      if (last?.slot===slot && !recoveryDevReceipt) {
        if (last.conclusion!=='failure' || t.trigger==='daily') continue;
        if (t.trigger==='change') {
          if (last.checked || !last.runId) continue;
          if (!await changeDue(p,t,sha,state,api,now)) { last.checked=true; await save(state); continue; }
        } else {
          // The weekly review repair policy is unchanged.
          const previous=last.sha || (last.runId ? (await api.run(p.repository,last.runId)).head_sha : null);
          if (!previous || previous===sha) continue;
        }
      }
      // No automatic Dev grant until this exact latest main revision has
      // passed all its registered Linux CI/security checks.
      if (t.trigger==='change' && !await greenChange(p,sha,api)) continue;
      // Narrow, optional observed-head scheduling filter. Never close the
      // slot, synthesize a receipt, or alter active/manual/Nightly behavior.
      // A missing or failed proof retains normal archive admission.
      if (t.trigger==='change' && t.id==='dev' && projectContract(p.repository)?.repositoryId===1516889559 &&
          typeof api.nonNativeDev==='function') {
        let noNative=false;
        try { noNative=await api.nonNativeDev({repository:p.repository,branch:p.branch,sha,
          workflow:t.workflow,task:t.id,last})===true; } catch { /* normal archive */ }
        if (noNative) continue;
      }
      // Builds go first: nothing else on the Mac may hold back a TestFlight build (Mohan,
      // 2026-12-23: "No amount of parallel work should eternally hold back testflight").
      // Then manual requests, overdue checks and on-time checks.
      // A daily/weekly check still cannot starve in a constant stream of commits: once a
      // full day late it goes ahead of builds, once.
      // Age from the first missed slot rather than today's midnight; a
      // continually deferred daily must eventually become overdue. A
      // completed slot (including failure) is already accounted for.
      const firstDay=last && /^\d+$/.test(last.slot)
        ? Math.min(day(now),Number(last.slot)+1) : day(state.startedAt??now);
      const due=t.trigger==='daily'?firstDay*86400000:(week(now)*7-3)*86400000;
      const late=t.trigger==='change'?0:now-Math.max(due,state.startedAt??now);
      const priority=t.trigger==='change'?1:late>=24*3600000?0:late>=12*3600000?1.5:3;
      candidates.push({p,t,sha,key,slot,priority:recoveryDevReceipt?1.1:priority,age:last?.at||0,recoveryDevReceipt});
    }
  }
  // A terminal stale check that yielded gets exactly one build grant
  // before applying normal deadline fairness again. Do not perpetually
  // demote a fresh daily when commits arrive continuously.
  const preferBuild=state.buildTurn===true && candidates.some(c=>c.t.trigger==='change');
  candidates.sort((a,b)=>(preferBuild?Number(b.t.trigger==='change')-Number(a.t.trigger==='change'):0)||
    a.priority-b.priority||a.age-b.age||a.key.localeCompare(b.key));
  // Recheck the evidence and HEAD immediately before a grant. A revision
  // superseded during preflight is never dispatched; the other repo can
  // still progress. The consumer's existing exact-SHA admission guard
  // remains the final protection against a move during dispatch itself.
  let next;
  for (const candidate of candidates) {
    if (candidate.t.trigger==='change') {
      const {p,sha}=candidate;
      if (!await greenChange(p,sha,api) || await api.head(p.repository,p.branch)!==sha) continue;
    }
    if (candidate.recoveryDevReceipt) {
      const {p,t,sha,slot}=candidate;
      if (await nightlyRecovery(p,t,sha,completionFor(p,t,state),slot,state,api,now)!==candidate.recoveryDevReceipt)
        continue;
    }
    next=candidate; break;
  }
  if (!next) return {status:'idle'};
  const {p,t,sha,key,slot}=next;
  const queueId=uuid();
  delete state.buildTurn;
  state.active={repository:p.repository,workflow:t.workflow,queueId,key,slot,sha,runAttempt:1,...(next.manual?{manual:next.manual}:{})};
  if (next.recoveryDevReceipt) {
    state.nightlyRecovery??={};
    state.nightlyRecovery[key]=slot; // save before dispatch; never grant twice in the UTC slot
    state.active.recoveryDevReceipt=next.recoveryDevReceipt;
  }
  if (next.manual) state.manual=state.manual.filter(m=>m.id!==next.manual.id);
  await save(state);
  const runId=await api.dispatch(p.repository,t.workflow,p.branch,{...t.inputs,...(next.manual?.version?{ios_app_store_version:next.manual.version}:{}),queue_id:queueId,expected_sha:sha,...(next.recoveryDevReceipt?{recovery_dev_receipt:next.recoveryDevReceipt}:{})});
  if (runId) { state.active.runId=runId; await save(state); }
  return {status:runId?'dispatched':'dispatch-uncertain',runId,queueId,repository:p.repository,task:t.id};
}

// Keep a bounded Linux coordinator alive while it owns or observes work; GitHub's
// cron delivery is best-effort. Every iteration still uses the durable tick guard.
// No Mac runner is reserved while this process sleeps. Exit promptly when ambiguous,
// and leave the active grant untouched if the time budget ends. With watchIdle, an
// idle queue keeps looking for new commits until the budget ends instead of exiting,
// so a merge doesn't wait for a cron wake that GitHub may deliver hours late.
export async function drain({step, manual=null, now=Date.now, pause=ms=>new Promise(r=>setTimeout(r,ms)),
  budgetMs=25*60*1000, pollMs=60000, report=()=>{}, shouldYield=async()=>false, watchIdle=false}) {
  const expires=now()+budgetMs;
  let result;
  do {
    // A queued workflow_dispatch cannot register until it starts. Yield any
    // automatic poll to it before the next admission or wait. An actual manual
    // input must first durably register even when another manual is queued.
    if (!manual && await shouldYield()) {
      const yielded={status:'yielded-to-manual'};
      report(yielded);
      return yielded;
    }
    result=await step(manual);
    manual=null;
    report(result);
    if (result.status.endsWith('uncertain') || result.status==='drained') return result;
    if (result.status==='idle' && !watchIdle) return result;
    if (result.status==='finished') continue;
    const delay=Math.min(pollMs,expires-now());
    if (delay>0) await pause(delay);
  } while (now()<expires);
  return result;
}

// What a controller run does when its budget ends. GitHub's cron for this workflow can go
// hours without firing, so a run that ended without ambiguity starts the next one itself
// (one at a time: the workflow's concurrency group queues it), unless a dispatched run is
// already waiting to take over. An uncertain result fails closed and starts nothing.
export function shouldRelay(result, waiting) {
  return !result.status.endsWith('uncertain') && result.status!=='yielded-to-manual' && result.status!=='drained' && !waiting;
}
