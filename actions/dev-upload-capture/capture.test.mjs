import test from 'node:test';
import assert from 'node:assert/strict';
import {collectCapture,expectedFromEnv,githubReader} from './capture.mjs';
const repo='example-owner/example-game',sha='a'.repeat(40),queueId='12345678-1111-2222-3333-444444444444';
const env={
 CAPTURE_REPOSITORY:repo,CAPTURE_REPOSITORY_ID:'17',CAPTURE_WORKFLOW_ID:'19',CAPTURE_QUEUE_ID:queueId,
 CAPTURE_SOURCE_SHA:sha,CAPTURE_ADMITTED_ATTEMPT:'1',CAPTURE_UPLOAD_SHA:sha,CAPTURE_UPLOAD_RESULT:'success',CAPTURE_UPLOADED:'true',
 CAPTURE_INTERNAL_ONLY:'true',CAPTURE_VERSION:'1.2.3',CAPTURE_BUILD:'42',CAPTURE_BUNDLE:'com.example.game',CAPTURE_GROUP:'Example Dev',
 GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:'17',GITHUB_RUN_ID:'20',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_NUMBER:'42',
 GITHUB_SHA:sha,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',
};
const run={
 id:20,run_attempt:1,run_number:42,workflow_id:19,path:'.github/workflows/testflight.yml',event:'workflow_dispatch',
 head_sha:sha,head_branch:'main',display_title:'macq:'+queueId,status:'in_progress',
 repository:{id:17,full_name:repo},head_repository:{id:17,full_name:repo},
};
const job={run_id:20,run_attempt:1,head_sha:sha,head_branch:'main',status:'completed',conclusion:'success'};
const steps=['Verify exact archive source before any build','Archive','Export and upload to App Store Connect','Clean up signing key']
 .map(name=>({name,status:'completed',conclusion:'success'}));
const jobs={total_count:3,jobs:[
 {...job,id:100,name:'admission',labels:['ubuntu-latest'],runner_id:500},
 {...job,id:101,name:'testflight / upload',labels:['macos-26'],runner_id:501,steps},
 {...job,id:102,name:'testflight / distribute',status:'in_progress',conclusion:null,labels:['ubuntu-latest'],runner_id:502},
]};
function get(before=run,result=jobs,after=run) {
 let count=0;return async path=>{
   count++;assert.equal(path,'/repos/'+repo+'/actions/runs/20'+(count===2?'/attempts/1/jobs?per_page=100':''));
   return structuredClone(count===1?before:count===2?result:after);
 };
}
test('exact producer emits only bounded canonical capture, not account or lease claim',async()=>{
 const bytes=await collectCapture(env,get()),body=JSON.parse(bytes);
 assert(bytes.length<=4096);assert.equal(bytes.toString(),JSON.stringify(body)+'\n');
 assert.equal(body.schema,'dev-upload-capture/1');assert.equal(body.workflowPath,'.github/workflows/testflight.yml');
 assert.equal(body.archiveJobId,101);assert.equal(body.distributionJobId,102);
 assert.equal(body.build,'42');assert.equal(body.sha,sha);assert.equal(body.accountScopeVerified,false);
 assert.equal(body.leaseReleaseEligible,false);assert.equal(body.transportStepConclusion,'success');
 for(const key of ['accountScope','uploadConfirmed','groupConfirmed','schemaVersion','token','ASC_KEY_P8'])
   assert(!Object.hasOwn(body,key));
});
test('wrong runtime/caller/admission/source/build and public mode rejected before request',async()=>{
 for(const change of [{GITHUB_REPOSITORY:'other/repo'},{CAPTURE_REPOSITORY_ID:'18'},{GITHUB_RUN_ATTEMPT:'2'},
 {CAPTURE_UPLOAD_SHA:'b'.repeat(40)},{CAPTURE_UPLOAD_RESULT:'failure'},{CAPTURE_UPLOADED:'false'},
 {CAPTURE_INTERNAL_ONLY:'false'},{CAPTURE_BUILD:'43'},{CAPTURE_VERSION:'1.2'},{CAPTURE_GROUP:'bad\nlabel'},
 {GITHUB_REF:'refs/heads/dev'},{CAPTURE_QUEUE_ID:'not-a-grant'},{GITHUB_EVENT_NAME:'push'},{CAPTURE_REPOSITORY:'example-owner/..',GITHUB_REPOSITORY:'example-owner/..'}])
    await assert.rejects(collectCapture({...env,...change},()=>assert.fail('Unexpected provider read')));
});
test('reject wrong exact run/workflow/attempt/branch/repo or changed second read',async()=>{
 for(const change of [{workflow_id:21},{run_attempt:2},{run_number:43},{event:'push'},
 {path:'.github/workflows/other.yml'},{head_sha:'b'.repeat(40)},{head_branch:'dev'},{display_title:'other'},
 {repository:{id:18,full_name:repo}},{head_repository:{id:17,full_name:'other/repo'}},{status:'completed'}]) {
   await assert.rejects(collectCapture(env,get({...run,...change})));
   await assert.rejects(collectCapture(env,get(run,jobs,{...run,...change})));
 }
});
test('reject partial/duplicated jobs, in-flight or failed upload and unverified successful steps',async()=>{
 for(const mutate of [
   d=>d.total_count++,d=>d.jobs[1].id=d.jobs[0].id,d=>d.jobs[1].run_attempt=2,
   d=>d.jobs[1].status='in_progress',d=>d.jobs[1].conclusion='failure',d=>d.jobs[1].runner_id=null,
   d=>d.jobs[1].labels=['ubuntu-latest'],d=>d.jobs[1].steps[2].conclusion='skipped',
   d=>d.jobs[1].steps.push(d.jobs[1].steps[0]),d=>d.jobs[1].steps.pop(),
   d=>d.jobs[2].labels=['macos-26'],d=>d.jobs[2].status='queued',d=>d.jobs[2].runner_id=null,
   d=>{d.jobs.push({...job,id:333,name:'Another job',status:'queued',labels:['macos-26']});d.total_count++},
 ]){const data=structuredClone(jobs);mutate(data);await assert.rejects(collectCapture(env,get(run,data)));}
});
test('read-only GitHub route constrained; redirect/error/oversize fail closed',async()=>{
 const path='/repos/'+repo+'/actions/runs/20';
 const reader=githubReader('test-token',async(url,opts)=>{
   assert.equal(url,'https://api.github.com'+path);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
   assert.equal(opts.headers.Authorization,'Bearer test-token');
   return new Response(JSON.stringify(run),{headers:{'content-type':'application/json'}});
 });
 assert.deepEqual(await reader(path),run);
 await assert.rejects(reader('/repos/example-owner/../actions/runs/20'));
 await assert.rejects(reader('/repos/'+repo+'/actions/runs/20/rerun'));
 await assert.rejects(githubReader('test-token',async()=>new Response('no',{status:403}))(path));
 await assert.rejects(githubReader('test-token',async()=>new Response('x'.repeat(524289),{headers:{'content-type':'application/json'}}))(path));
});

test('standard Xcode 27 archive evidence is recognized without expanding to other Xcode labels',async()=>{
 const actual=structuredClone(jobs);actual.jobs[1].labels=['xcode-27'];
 const body=JSON.parse(await collectCapture(env,get(run,actual)));
 assert.equal(body.archiveJobId,101);assert.equal(body.accountScopeVerified,false);assert.equal(body.leaseReleaseEligible,false);
 for(const labels of [['xcode-27-xlarge'],['xcode-28'],['xcode-27','ubuntu-latest'],['Xcode-27'],[]]){
   const invalid=structuredClone(actual);invalid.jobs[1].labels=labels;await assert.rejects(collectCapture(env,get(run,invalid)));
 }
 const distribution=structuredClone(actual);distribution.jobs[2].labels=['xcode-27'];await assert.rejects(collectCapture(env,get(run,distribution)));
});
