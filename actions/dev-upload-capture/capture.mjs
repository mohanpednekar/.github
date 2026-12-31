/** Capture-only producer. No controller import, Apple access or admission
 * effect. The account scope is intentionally NOT verified. */
import {mkdtempSync,writeFileSync,appendFileSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';

const assert=(ok,message)=>{if(!ok)throw new Error(message)};
const int=n=>Number.isSafeInteger(n)&&n>0;
const num=s=>{assert(typeof s==='string'&&/^[1-9][0-9]{0,15}$/.test(s)&&int(Number(s)),'Invalid numeric identity');return Number(s);};
const sha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const repo=s=>typeof s==='string'&&/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(s)&&s.length<=200&&!['.','..'].includes(s.split('/')[1]);
const queue=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const label=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!/[\u0000-\u001f\u007f]/.test(s);
const validWorkflow='.github/workflows/testflight.yml';
const archiveName='testflight / upload', distributeName='testflight / distribute';
const succeeded=['Verify exact archive source before any build','Archive','Export and upload to App Store Connect','Clean up signing key'];

export function expectedFromEnv(e) {
  const repository=e.CAPTURE_REPOSITORY, repositoryId=num(e.CAPTURE_REPOSITORY_ID);
  const workflowId=num(e.CAPTURE_WORKFLOW_ID), runId=num(e.GITHUB_RUN_ID), runAttempt=num(e.GITHUB_RUN_ATTEMPT);
  const queueId=e.CAPTURE_QUEUE_ID, source=e.CAPTURE_SOURCE_SHA;
  assert(repo(repository)&&repository===e.GITHUB_REPOSITORY&&repositoryId===num(e.GITHUB_REPOSITORY_ID)&&
    queue(queueId)&&sha(source)&&source===e.GITHUB_SHA&&source===e.CAPTURE_UPLOAD_SHA&&
    runAttempt===num(e.CAPTURE_ADMITTED_ATTEMPT)&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&
    e.GITHUB_REF==='refs/heads/main'&&e.CAPTURE_INTERNAL_ONLY==='true'&&
    e.CAPTURE_UPLOAD_RESULT==='success'&&e.CAPTURE_UPLOADED==='true',
    'Capture context is not the exact admitted internal upload');
  assert(typeof e.CAPTURE_VERSION==='string'&&/^\d+\.\d+\.\d+$/.test(e.CAPTURE_VERSION)&&
    typeof e.CAPTURE_BUILD==='string'&&num(e.CAPTURE_BUILD)===num(e.GITHUB_RUN_NUMBER)&&
    typeof e.CAPTURE_BUNDLE==='string'&&/^[A-Za-z0-9.-]{3,128}$/.test(e.CAPTURE_BUNDLE)&&label(e.CAPTURE_GROUP),
    'Invalid capture build or route');
  return {repository,repositoryId,workflowId,queueId,runId,runAttempt,sha:source,
    version:e.CAPTURE_VERSION,build:e.CAPTURE_BUILD,bundleId:e.CAPTURE_BUNDLE,group:e.CAPTURE_GROUP,internalOnly:true};
}
function exactRun(run,x) {
  return run?.id===x.runId&&run.run_attempt===x.runAttempt&&run.workflow_id===x.workflowId&&
    run.run_number===Number(x.build)&&run.path===validWorkflow&&run.event==='workflow_dispatch'&&run.head_sha===x.sha&&run.head_branch==='main'&&
    run.display_title==='macq:'+x.queueId&&run.status==='in_progress'&&
    run.repository?.id===x.repositoryId&&run.repository?.full_name===x.repository&&
    run.head_repository?.id===x.repositoryId&&run.head_repository?.full_name===x.repository;
}
const isLinux=j=>Array.isArray(j.labels)&&j.labels.length>0&&j.labels.every(v=>/^ubuntu(?:-|$)/.test(v));
// The standard Xcode 27 label is a Mac even though it does not start with macos.
// Do not expand the xcode label family to larger/custom runners.
const isMac=j=>Array.isArray(j.labels)&&j.labels.length>0&&j.labels.every(v=>v==='xcode-27'||/^macos(?:-|$)/.test(v));
const done=j=>j?.status==='completed';
function proofOfJobs(data,x) {
  assert(Array.isArray(data?.jobs)&&data.total_count===data.jobs.length&&data.jobs.length<=100&&
    new Set(data.jobs.map(j=>j.id)).size===data.jobs.length&&new Set(data.jobs.map(j=>j.name)).size===data.jobs.length&&
    data.jobs.every(j=>int(j.id)&&label(j.name)&&j.run_id===x.runId&&j.run_attempt===x.runAttempt&&
      j.head_sha===x.sha&&j.head_branch==='main'),'Incomplete or mismatched exact attempt jobs');
  const archive=data.jobs.find(j=>j.name===archiveName), distribution=data.jobs.find(j=>j.name===distributeName);
  assert(data.jobs.every(j=>j===distribution||done(j))&&archive&&done(archive)&&archive.conclusion==='success'&&
    isMac(archive)&&int(archive.runner_id)&&Array.isArray(archive.steps)&&succeeded.every(n=>{
      const steps=archive.steps.filter(s=>s.name===n);return steps.length===1&&done(steps[0])&&steps[0].conclusion==='success';
    }),'Actual archive/transport/cleanup not terminal successful');
  assert(distribution?.status==='in_progress'&&isLinux(distribution)&&int(distribution.runner_id),
    'Expected live Linux distribution job missing');
  return {archiveJobId:archive.id,distributionJobId:distribution.id};
}
export async function collectCapture(env,get) {
  const x=expectedFromEnv(env);
  const path='/repos/'+x.repository+'/actions/runs/'+x.runId;
  const before=await get(path);assert(exactRun(before,x),'Run identity unavailable before jobs read');
  const jobs=await get(path+'/attempts/'+x.runAttempt+'/jobs?per_page=100');
  const proof=proofOfJobs(jobs,x);
  const after=await get(path);assert(exactRun(after,x),'Run identity changed during jobs read');
  // No Apple account scope can be proven here. Distinct artifact, schema and
  // field names prevent it from being interpreted as lease-release evidence.
  const body={schema:'dev-upload-capture/1',workflowPath:validWorkflow,...x,...proof,transportStepConclusion:'success',
    accountScopeVerified:false,leaseReleaseEligible:false};
  const bytes=Buffer.from(JSON.stringify(body)+'\n','utf8');
  assert(bytes.length>0&&bytes.length<=4096,'Capture record exceeds bound');
  return bytes;
}
export function githubReader(token,fetcher=fetch) {
  assert(typeof token==='string'&&token.length>0,'Missing read-only workflow token');
  return async path=>{
    assert(/^\/repos\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/[1-9][0-9]*(?:\/attempts\/[1-9][0-9]*\/jobs\?per_page=100)?$/.test(path),
      'Unexpected metadata route');
    assert(repo(path.split('/').slice(2,4).join('/')),'Unsafe repository route');
    const response=await fetcher('https://api.github.com'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'}});
    assert(response.ok&&response.headers.get('content-type')?.includes('application/json'),'GitHub metadata response unavailable');
    const chunks=[];let size=0;
    for await(const chunk of response.body) {
      size+=chunk.length;assert(size<=524288,'GitHub metadata exceeds bound');chunks.push(Buffer.from(chunk));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
}
async function main() {
  const env=process.env;
  const bytes=await collectCapture(env,githubReader(env.CAPTURE_GH_TOKEN));
  const temp=env.RUNNER_TEMP,output=env.GITHUB_OUTPUT;
  assert(typeof temp==='string'&&isAbsolute(temp)&&!/[\r\n]/.test(temp)&&typeof output==='string'&&isAbsolute(output)&&!/[\r\n]/.test(output),
    'Missing runner-managed output paths');
  const file=join(mkdtempSync(join(temp,'dev-upload-capture-')),'dev-upload-capture-v1.json');
  writeFileSync(file,bytes,{flag:'wx',mode:0o600});
  appendFileSync(output,'capture-path='+file+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  // Never log arbitrary provider response bodies, token values or Apple IDs.
  main().catch(()=>{console.error('Upload capture unavailable; no lease-release evidence emitted.');process.exitCode=1;});
}
