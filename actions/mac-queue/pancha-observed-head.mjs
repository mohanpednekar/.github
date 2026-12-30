// Scoped scheduling optimization ONLY. Never produces or relabels a receipt.
// Deliberately separate from #44's archive equivalence/attestation proposal.
import { verifyCompleteTree } from './archive-inputs.mjs';
import { devReceiptPresent } from './controller.mjs';

const SHA=/^[a-f0-9]{40}$/;
const PID=1516889559;
const REPOS=new Set(['mohanpednekar/panchatarka','Mohan-Pednekar-Studio/panchatarka']);
const STUDIO='Mohan-Pednekar-Studio/panchatarka';
const STUDIO_TESTFLIGHT_ID=473535141; // verify stable ID after transfer before re-registration
// GitHub may reflect the new owner in historical API metadata after transfer.
// A real new-owner completion, not a relabelled predecessor artifact, is
// required for the Studio Android-only skip. Historic personal entries stay usable.
const canonicalBaseline=(repo,last)=>repo===STUDIO
  ? last?.admittedRepository===repo
  : last?.admittedRepository===undefined || last.admittedRepository===repo;

const CALLER='.github/workflows/testflight.yml';
const CALLER_BLOB='8435f41e59e0857ba468400b387c30e245cb19bf';
const PROJECT='ios/project.yml';
const PROJECT_BLOB='b5b23915810a402bc157981a8ce93f956577feff';
const OPTIONAL='.github/workflows/android-consumer-proof.yml';
const OPTIONAL_BLOB='aeb01941e98e7b5185240e66f30a0ea648d984dc';
const NON_NATIVE=new Set([
  'README.md','AGENTS.md','CLAUDE.md','.github/copilot-instructions.md',
  'android/README.md','android/settings.gradle.kts','android/build.gradle.kts',
  'android/app/build.gradle.kts','android/app/src/main/AndroidManifest.xml',
  'android/app/src/main/res/values/strings.xml',
  'android/app/src/main/java/com/mohanpednekar/panchatarka/MainActivity.java',
  // Exact Android-only durable practice recipe/record/recovery paths.
  // No wildcard: unfamiliar Android or iOS paths require another review.
  'android/app/src/main/java/com/mohanpednekar/panchatarka/PracticeRecord.java',
  'android/app/src/main/java/com/mohanpednekar/panchatarka/PracticeRecovery.java',
  'android/app/src/main/java/com/mohanpednekar/panchatarka/PracticeStore.java',
  'android/app/src/main/java/com/mohanpednekar/panchatarka/SquarePracticeTransport.java',
  'android/tools/NativeSquareSmoke.java','android/tools/PracticeRecordSmoke.java','android/tools/host-fixtures.swift',
  'android/tools/host-practice-smoke.py','android/tools/host-smoke.sh',
  'android/tools/prepare-engine.sh','android/tools/stage-engine.py',
  'android/tools/check-consumer-apk.py',
]);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,repo)=>x?.id===PID&&x.full_name===repo;
const green=x=>x?.status==='completed'&&x.conclusion==='success';
const gitPath=(repo,suffix)=>'/repos/'+repo+suffix;
const same=(a,b)=>a?.sha===b?.sha&&a?.mode===b?.mode;

export function baselineReceipt({repo,last,metadata,run,jobs,artifacts,latest,now=Date.now()}) {
  try {
    if (!REPOS.has(repo)||!exact(metadata,repo)||metadata.private!==false||
      !last||!canonicalBaseline(repo,last)||last.conclusion!=='success'||last.devReceipt!==true||
      !SHA.test(last.sha||'')||last.slot!==last.sha||!positive(last.runId)||
      !run||run.id!==last.runId||!green(run)||!positive(run.run_attempt)||
      run.head_sha!==last.sha||run.head_branch!=='main'||run.event!=='workflow_dispatch'||
      run.path!==CALLER||!/^macq:[\w-]+$/.test(run.display_title||'')||
      !exact(run.repository,repo)||!exact(run.head_repository,repo)||!positive(run.workflow_id)||
      (repo===STUDIO && run.workflow_id!==STUDIO_TESTFLIGHT_ID)) return false;
    // Require the most recent successful workflow run (not an older receipt).
    // A later successful but receiptless/recovery/other attempt makes this
    // conservative pilot archive normally rather than guessing.
    const latestRun=latest?.workflow_runs?.[0];
    if(!positive(latest?.total_count)||latest.workflow_runs.length!==1||
       !latestRun||latestRun.id!==run.id||latestRun.workflow_id!==run.workflow_id||
       latestRun.run_attempt!==run.run_attempt||latestRun.head_sha!==run.head_sha||
       latestRun.path!==CALLER||!green(latestRun)||latestRun.event!=='workflow_dispatch'||
       latestRun.head_branch!=='main'||!exact(latestRun.repository,repo)||
       !exact(latestRun.head_repository,repo)) return false;
    if (!Array.isArray(jobs?.jobs)||jobs.total_count!==jobs.jobs.length||
      jobs.jobs.some(j=>j.run_id!==run.id||j.head_sha!==last.sha||
        j.head_branch!=='main'||!positive(j.run_attempt)||j.run_attempt>run.run_attempt)) return false;
    const archive=jobs.jobs.filter(j=>j.name==='testflight / upload');
    const distribute=jobs.jobs.filter(j=>j.name==='testflight / distribute');
    // No receipt-only or Linux-deferral success qualifies. Require a Mac really acquired,
    // signed/upload job green and confirmed internal distribution job green.
    if (archive.length!==1||distribute.length!==1||!green(archive[0])||!green(distribute[0])||
      archive[0].run_attempt!==run.run_attempt||distribute[0].run_attempt!==run.run_attempt||
      !archive[0].runner_name||!archive[0].labels?.some(l=>/macos|xcode/i.test(l))||
      !distribute[0].labels?.some(l=>/^ubuntu(?:-|$)/i.test(l))) return false;
    if (!devReceiptPresent(artifacts,last.runId,last.sha,now)) return false;
    const artifact=artifacts.artifacts.find(a=>a.name==='dev-receipt'&&a.expired===false);
    return positive(artifact?.id)&&artifact.workflow_run?.repository_id===PID&&
      artifact.workflow_run?.head_repository_id===PID;
  } catch { return false; }
}

function completeDelta(repo,base,head,before,after,comparison) {
  if (!REPOS.has(repo)||!SHA.test(base)||!SHA.test(head)||base===head) return null;
  if (before?.commit?.sha!==base||after?.commit?.sha!==head||
    !SHA.test(before.commit.tree?.sha||'')||!SHA.test(after.commit.tree?.sha||'')) return null;
  // Compare only for independently corroborated ancestry + complete file list.
  // Default API has at most 250 commits and 300 files. Never assume cap means complete.
  if(comparison?.status!=='ahead'||comparison.base_commit?.sha!==base||
    comparison.merge_base_commit?.sha!==base||comparison.behind_by!==0||
    !positive(comparison.ahead_by)||comparison.ahead_by>=250||
    comparison.total_commits!==comparison.ahead_by||
    !Array.isArray(comparison.commits)||comparison.commits.length!==comparison.total_commits||
    comparison.commits.at(-1)?.sha!==head||
    !Array.isArray(comparison.files)||!comparison.files.length||comparison.files.length>=300) return null;
  const read=x=>new Map(verifyCompleteTree(x.commit.tree.sha,x.response).map(n=>[n.path,n]));
  const a=read(before),b=read(after);
  // Pin reviewed iOS caller/project blobs at both ends, not just their unchanged paths.
  // New iOS recipes or additional native resource dependencies require another review.
  for(const [path,sha] of [[CALLER,CALLER_BLOB],[PROJECT,PROJECT_BLOB]]) {
    if(a.get(path)?.sha!==sha||b.get(path)?.sha!==sha||
       a.get(path)?.mode!=='100644'||b.get(path)?.mode!=='100644') return null;
  }
  const delta=[...new Set([...a.keys(),...b.keys()])].sort()
    .filter(p=>!same(a.get(p),b.get(p)));
  if(!delta.length) return null;
  const provider=new Set();
  for(const f of comparison.files) {
    if(!f||typeof f.filename!=='string'||!['added','modified','removed','renamed'].includes(f.status)||
       provider.has(f.filename)) return null;
    provider.add(f.filename);
    if(f.status==='renamed') {
      if(typeof f.previous_filename!=='string'||provider.has(f.previous_filename)) return null;
      provider.add(f.previous_filename);
    } else if(f.previous_filename!==undefined) return null;
  }
  // A truncated compare cannot pass even if its count happens to be below the cap.
  if(provider.size!==delta.length||delta.some(p=>!provider.has(p))) return null;
  for(const path of delta) {
    const old=a.get(path), current=b.get(path);
    if(path===OPTIONAL) {
      // This exact optional Linux-only workflow was independently reviewed.
      // Only its first addition is allowed; any changed workflow blob is native/unknown.
      if(old||current?.sha!==OPTIONAL_BLOB||current.mode!=='100644') return null;
      continue;
    }
    if(!NON_NATIVE.has(path)||(old&&old.mode!=='100644')||
      (current&&current.mode!=='100644')) return null;
  }
  return delta;
}
export const panchaSourceDelta=completeDelta;

// Trusted live reader. Retain only source proof for immutable commit pairs in process;
// receipt/run/repo and live HEAD are checked at every observation.
export function nonNativePanchaReader(request,{head,now=Date.now,report=()=>{}}={}) {
  let cached=null;
  return async({repository:repo,branch,sha:lastHead,last,workflow,task})=>{
    try{
      if(!REPOS.has(repo)||branch!=='main'||task!=='dev'||workflow!=='testflight.yml'||
        !SHA.test(lastHead||'')||!last||!canonicalBaseline(repo,last)||last.conclusion!=='success'||last.devReceipt!==true||
        !positive(last.runId)||!SHA.test(last.sha||'')||last.sha===lastHead||last.slot!==last.sha) return false;
      const path=gitPath(repo,'/actions/runs/'+last.runId);
      const [metadata,run,jobs,artifacts,latest]=await Promise.all([
        request(gitPath(repo,'')),request(path),request(path+'/jobs?filter=latest&per_page=100'),
        request(path+'/artifacts?name=dev-receipt&per_page=100'),
        request(gitPath(repo,'/actions/workflows/testflight.yml/runs?status=success&branch=main&event=workflow_dispatch&per_page=1')),
      ]);
      if(!baselineReceipt({repo,last,metadata,run,jobs,artifacts,latest,now:now()})) return false;
      const key=JSON.stringify([repo,last.sha,lastHead]);
      let delta;
      if(cached?.key===key) delta=cached.delta;
      else {
        const commit=async sha=>{
          const object=await request(gitPath(repo,'/git/commits/'+sha));
          if(object?.sha!==sha||!SHA.test(object.tree?.sha||'')) throw Error('Unverified exact commit');
          return {commit:object,response:await request(gitPath(repo,'/git/trees/'+object.tree.sha+'?recursive=1'))};
        };
        const [before,after,comparison]=await Promise.all([commit(last.sha),commit(lastHead),
          request(gitPath(repo,'/compare/'+last.sha+'...'+lastHead))]);
        delta=completeDelta(repo,last.sha,lastHead,before,after,comparison);
        if(!delta) return false;
        cached={key,delta}; // only immutable positive proof; never cache receipt status
      }
      if(await head(repo,branch)!==lastHead) return false;
      report({status:'non-native-dev-head',repository:repo,head:lastHead,signedSource:last.sha,
        signedRunId:last.runId,paths:delta});
      return true;
    } catch { return false; } // unknown evidence archives normally
  };
}
