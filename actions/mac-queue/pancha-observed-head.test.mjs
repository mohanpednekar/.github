import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tick, emptyState } from './controller.mjs';
import { baselineReceipt, panchaSourceDelta, nonNativePanchaReader } from './pancha-observed-head.mjs';
const REPO='mohanpednekar/panchatarka', STUDIO='Mohan-Pednekar-Studio/panchatarka', ID=1516889559;
const BASE='a'.repeat(40), HEAD='b'.repeat(40), NATIVE='c'.repeat(40), now=Date.UTC(2026,11,30);
const CALLER='.github/workflows/testflight.yml', PROJECT='ios/project.yml', OPTIONAL='.github/workflows/android-consumer-proof.yml';
const exactFiles={
  [CALLER]:'8435f41e59e0857ba468400b387c30e245cb19bf',
  [PROJECT]:'b5b23915810a402bc157981a8ce93f956577feff',
  'ios/PanchaTarka/Game.swift':'d'.repeat(40),
};
const optional='aeb01941e98e7b5185240e66f30a0ea648d984dc';
const android='android/app/build.gradle.kts';
function tree(commit,files) {
  const children=new Map([['',[]]]);
  for(const [path,value] of Object.entries(files)){
    const parts=path.split('/');
    for(let n=1;n<parts.length;n++) {
      const p=parts.slice(0,n).join('/');
      if(!children.has(p)) { children.set(p,[]);children.get(parts.slice(0,n-1).join('/')).push({path:p,type:'tree',mode:'040000'}); }
    }
    children.get(parts.slice(0,-1).join('/')).push({path,type:'blob',mode:typeof value==='string'?'100644':value.mode,sha:typeof value==='string'?value:value.sha});
  }
  const nodes=[];
  const hash=p=>{
    const entries=children.get(p);
    for(const n of entries) if(n.type==='tree') n.sha=hash(n.path);
    const leaf=n=>n.path.split('/').at(-1)+(n.type==='tree'?'/':'');
    entries.sort((a,b)=>Buffer.compare(Buffer.from(leaf(a)),Buffer.from(leaf(b))));
    const data=Buffer.concat(entries.flatMap(n=>[Buffer.from((n.type==='tree'?'40000':n.mode)+' '+n.path.split('/').at(-1)+'\0'),Buffer.from(n.sha,'hex')]));
    nodes.push(...entries);
    return createHash('sha1').update('tree '+data.length+'\0').update(data).digest('hex');
  };
  const sha=hash('');
  return {commit:{sha:commit,tree:{sha}},response:{sha,truncated:false,tree:nodes}};
}
const fixture=(patch={})=>{
  const before=tree(BASE,{...exactFiles,'README.md':'1'.repeat(40),[android]:'2'.repeat(40)});
  const after=tree(HEAD,{...exactFiles,'README.md':'3'.repeat(40),[android]:'4'.repeat(40),[OPTIONAL]:optional,...patch});
  const files=[{filename:'README.md',status:'modified'},{filename:android,status:'modified'},{filename:OPTIONAL,status:'added'}];
  const comparison={status:'ahead',base_commit:{sha:BASE},merge_base_commit:{sha:BASE},behind_by:0,ahead_by:2,total_commits:2,
    commits:[{sha:'e'.repeat(40)},{sha:HEAD}],files};
  return {before,after,comparison};
};
function receipt(repo=REPO) {
  const metadata={id:ID,full_name:repo,private:false};
  const last={slot:BASE,sha:BASE,conclusion:'success',devReceipt:true,runId:90,...(repo===STUDIO?{admittedRepository:repo}:{})};
  const run={id:90,workflow_id:repo===STUDIO?473535141:123,run_attempt:1,status:'completed',conclusion:'success',path:CALLER,
    head_sha:BASE,head_branch:'main',event:'workflow_dispatch',display_title:'macq:grant',repository:{...metadata},head_repository:{...metadata}};
  const common={run_id:90,run_attempt:1,head_sha:BASE,head_branch:'main',status:'completed',conclusion:'success'};
  const jobs={total_count:2,jobs:[
    {...common,name:'testflight / upload',runner_name:'mac',labels:['macos-26']},
    {...common,name:'testflight / distribute',runner_name:'linux',labels:['ubuntu-latest']},
  ]};
  const artifacts={total_count:1,artifacts:[{id:800,name:'dev-receipt',expired:false,expires_at:new Date(now+60000).toISOString(),
    workflow_run:{id:90,repository_id:ID,head_repository_id:ID,head_sha:BASE,head_branch:'main'}}]};
  const latest={total_count:100,workflow_runs:[{...run}]};
  return {repo,metadata,last,run,jobs,artifacts,latest,now};
}
test('exact optional Linux workflow addition and verified known Android/docs delta qualify',()=>{
  const {before,after,comparison}=fixture();
  assert.deepEqual(panchaSourceDelta(REPO,BASE,HEAD,before,after,comparison),[OPTIONAL,'README.md',android]);
  assert.ok(panchaSourceDelta(STUDIO,BASE,HEAD,before,after,comparison));
  assert.equal(panchaSourceDelta('mohanpednekar/tens',BASE,HEAD,before,after,comparison),null);
});
test('exact Android durable practice paths qualify, never unknown sibling, executable, or other product',()=>{
  const durable={
    'android/app/src/main/java/com/mohanpednekar/panchatarka/PracticeRecord.java':'5ad16e717d6e36bdc515d01433e75db2dd380937',
    'android/app/src/main/java/com/mohanpednekar/panchatarka/PracticeRecovery.java':'44e92459f1716da11a6ffbd2da46612c3b40174e',
    'android/app/src/main/java/com/mohanpednekar/panchatarka/PracticeStore.java':'d1dee93301dd04de6382b42e1ce34f2c67c9eb48',
    'android/tools/PracticeRecordSmoke.java':'9df7882854ec9abf8c8a578fcda731cc74d091cb',
  };
  const evidence=patch=>{
    const x=fixture(patch);
    for(const filename of Object.keys(patch)) x.comparison.files.push({filename,status:'added'});
    return x;
  };
  const x=evidence(durable);
  assert.deepEqual(panchaSourceDelta(REPO,BASE,HEAD,x.before,x.after,x.comparison),
    [OPTIONAL,'README.md',android,...Object.keys(durable)].sort());
  assert.equal(panchaSourceDelta('mohanpednekar/tens',BASE,HEAD,x.before,x.after,x.comparison),null);
  assert.equal(panchaSourceDelta('mohanpednekar/puzzall',BASE,HEAD,x.before,x.after,x.comparison),null);
  for(const unknown of [
    'android/app/src/main/java/com/mohanpednekar/panchatarka/PracticeRecordExtra.java',
    'android/tools/PracticeRecoverySmoke.java','ios/PanchaTarka/LocalDaily.swift',
  ]) {
    const bad=evidence({...durable,[unknown]:'f'.repeat(40)});
    assert.equal(panchaSourceDelta(REPO,BASE,HEAD,bad.before,bad.after,bad.comparison),null);
  }
  for(const filename of Object.keys(durable)) {
    const bad=evidence({...durable,[filename]:{sha:durable[filename],mode:'100755'}});
    assert.equal(panchaSourceDelta(REPO,BASE,HEAD,bad.before,bad.after,bad.comparison),null);
  }
});
test('unknown paths, stale optional workflow hash, changed iOS caller/project, force marker, and native changes fail',()=>{
  for(const patch of [{[OPTIONAL]:'e'.repeat(40)},{[CALLER]:'f'.repeat(40)},{[PROJECT]:'9'.repeat(40)},
    {'ios/PanchaTarka/Game.swift':'a'.repeat(40)}, {'android/new.file':'a'.repeat(40)},
    {'ios/dev-archive-epoch.txt':'a'.repeat(40)}, { 'README.md':{sha:'a'.repeat(40),mode:'100755'}}]) {
    const {before,after,comparison}=fixture(patch);
    for(const p of Object.keys(patch)) if(!comparison.files.some(f=>f.filename===p)) comparison.files.push({filename:p,status:'modified'});
    assert.equal(panchaSourceDelta(REPO,BASE,HEAD,before,after,comparison),null,JSON.stringify(patch));
  }
});
test('cumulative tree proof rejects omission/truncation/capped compare, unknown ancestry, mode tampering',()=>{
  for(const mutate of [
    x=>x.comparison.files.pop(),x=>x.comparison.commits.pop(),x=>x.comparison.ahead_by=250,
    x=>x.comparison.merge_base_commit.sha='f'.repeat(40),x=>x.comparison.status='diverged',
    x=>x.after.response.truncated=true,x=>x.before.response.tree.pop(),
    x=>x.after.response.tree[0].mode='120000',x=>x.before.commit.sha='9'.repeat(40),
  ]) {
    const x=fixture();mutate(x);
    let answer;
    try { answer=panchaSourceDelta(REPO,BASE,HEAD,x.before,x.after,x.comparison); } catch {answer=null;}
    assert.equal(answer,null);
  }
});
test('last actual receipt is exact terminal Mac upload and distribution, live same-repo metadata only',()=>{
  assert.equal(baselineReceipt(receipt()),true);
  assert.equal(baselineReceipt(receipt(STUDIO)),true);
  for(const mutate of [
    x=>x.metadata.full_name=STUDIO,x=>x.metadata.id=1,x=>x.metadata.private=true,
    x=>x.last.conclusion='failure',x=>x.last.devReceipt=false,x=>x.last.slot=HEAD,
    x=>x.run.head_sha=HEAD,x=>x.run.repository.id=1,x=>x.run.head_repository.full_name=STUDIO,
    x=>x.run.event='push',x=>x.run.path='other.yml',x=>x.run.conclusion='failure',
    x=>x.latest.workflow_runs[0].id=91,x=>x.latest.workflow_runs[0].head_sha=HEAD,
    x=>x.jobs.total_count=3,x=>x.jobs.jobs[0].conclusion='skipped',x=>x.jobs.jobs[0].runner_name='',
    x=>x.jobs.jobs[0].run_attempt=2,x=>x.jobs.jobs[1].conclusion='failure',
    x=>x.artifacts.total_count=2,x=>x.artifacts.artifacts[0].expired=true,
    x=>x.artifacts.artifacts[0].workflow_run.head_repository_id=1,
    x=>x.artifacts.artifacts[0].expires_at=new Date(now-1).toISOString(),
  ]){const e=receipt();mutate(e);assert.equal(baselineReceipt(e),false);}
});
function readerFixture(repo=REPO){
  const e=receipt(repo), f=fixture(), calls=[],reports=[];
  let observedHead=HEAD;
  const request=async path=>{
    calls.push(path);
    if(path.endsWith('/actions/runs/90'))return e.run;
    if(path.includes('/jobs?'))return e.jobs;
    if(path.includes('/artifacts?'))return e.artifacts;
    if(path.includes('/actions/workflows/testflight.yml/runs?'))return e.latest;
    if(path.endsWith('/git/commits/'+BASE))return f.before.commit;
    if(path.endsWith('/git/commits/'+HEAD))return f.after.commit;
    if(path.includes('/compare/'))return f.comparison;
    if(path.endsWith('/git/trees/'+f.before.commit.tree.sha+'?recursive=1'))return f.before.response;
    if(path.endsWith('/git/trees/'+f.after.commit.tree.sha+'?recursive=1'))return f.after.response;
    if(path==='/repos/'+repo)return e.metadata;
    throw Error('unexpected path '+path);
  };
  const read=nonNativePanchaReader(request,{head:async()=>observedHead,now:()=>now,report:r=>reports.push(r)});
  const args={repository:repo,branch:'main',sha:HEAD,last:e.last,workflow:'testflight.yml',task:'dev'};
  return {read,args,calls,reports,e,f,setHead:x=>observedHead=x};
}
test('reader rechecks live receipt and HEAD on cached source proof, never claims new receipt',async()=>{
  const x=readerFixture();
  assert.equal(await x.read(x.args),true);
  assert.equal(x.reports[0].status,'non-native-dev-head'); assert.equal(x.reports[0].signedSource,BASE);
  assert.equal(x.reports[0].head,HEAD); assert.ok(!('receipt' in x.reports[0]));
  const previous=x.calls.length;assert.equal(await x.read(x.args),true);
  assert.equal(x.calls.length-previous,5,'live repo/run/jobs/artifact/latest rechecked; immutable source proof reused');
  x.e.artifacts.artifacts[0].expired=true;assert.equal(await x.read(x.args),false);
  x.e.artifacts.artifacts[0].expired=false;x.setHead(NATIVE);assert.equal(await x.read(x.args),false);
});
test('first build, unsuccessful prior receipt, cross-alias state, wrong workflow, provider errors archive normally',async()=>{
  const x=readerFixture();
  for(const args of [{...x.args,last:null},{...x.args,last:{...x.args.last,conclusion:'failure'}},{...x.args,repository:STUDIO},
    {...x.args,repository:'mohanpednekar/pentastellar'},{...x.args,task:'manual'},{...x.args,workflow:'store-release.yml'}])
    assert.equal(await x.read(args),false);
  const failing=nonNativePanchaReader(async()=>{throw Error('network')},{head:async()=>HEAD});
  assert.equal(await failing(x.args),false);
});
function scheduler({receiptOk=true,head=HEAD,first=false,green=true,other=false}={}){
  const state=emptyState(now), calls=[];
  const project={repository:REPO,branch:'main',tasks:[{id:'dev',workflow:'testflight.yml',trigger:'change'},
    {id:'nightly',workflow:'native-validation.yml',trigger:'daily'},{id:'screenshots',workflow:'screenshots.yml',trigger:'manual'}]};
  if(!first) state.completed[REPO+':dev']={sha:BASE,slot:BASE,runId:90,conclusion:'success',devReceipt:true};
  const api={head:async()=>head,green:async()=>green,hasActive:async()=>false,
    nonNativeDev:async arg=>{calls.push(['observed',arg]);return receiptOk && !first && arg.sha===HEAD;},
    dispatch:async(repo,workflow,branch,inputs)=>{calls.push(['dispatch',repo,workflow,inputs]);return 91;},
    run:async()=>({status:'in_progress',run_attempt:1})};
  const step=extra=>tick({state,projects:other?[project,{repository:'mohanpednekar/tens',branch:'main',tasks:[{id:'dev',workflow:'store-release.yml',trigger:'change'}]}]:[project],api,
    save:async()=>{},now,uuid:()=> 'next',...extra});
  return {state,calls,api,step};
}
test('scheduler skip preserves signed history, first Nightly still dispatches, active chain not inspected',async()=>{
  const x=scheduler();const old=structuredClone(x.state.completed);
  const r=await x.step();assert.equal(r.task,'nightly');
  assert.deepEqual(x.state.completed,old);assert.equal(x.state.active.key,REPO+':nightly');
  x.calls.length=0;assert.equal((await x.step()).status,'active');assert.deepEqual(x.calls,[]);
});
test('normal first Dev, true native change, unavailable proof and sibling unaffected',async()=>{
  for(const options of [{first:true},{head:NATIVE},{receiptOk:false}]){
    const x=scheduler(options);assert.equal((await x.step()).task,'dev');
  }
  const other=scheduler({other:true});assert.equal((await other.step()).repository,'mohanpednekar/tens');
  assert.ok(other.calls.filter(c=>c[0]==='observed').every(c=>c[1].repository===REPO));
});
test('manual task bypasses skip; exact green required before classifying',async()=>{
  const x=scheduler();
  const r=await x.step({manual:{id:'request',repository:REPO,task:'screenshots',version:'',at:now}});
  assert.equal(r.task,'screenshots');
  const y=scheduler({green:false});await y.step();
  assert.ok(!y.calls.some(c=>c[0]==='observed'));
});


test('Studio receipt cannot reuse predecessor state even if GitHub now reports the new owner',async()=>{
  for(const old of [undefined,REPO,'other/repo']){
    const x=readerFixture(STUDIO);
    if(old===undefined)delete x.e.last.admittedRepository;
    else x.e.last.admittedRepository=old;
    assert.equal(baselineReceipt(x.e),false);
    assert.equal(await x.read(x.args),false);
    assert.deepEqual(x.calls,[],'reject predecessor state before live receipt reads');
    assert.deepEqual(x.reports,[]);
  }
  const current=readerFixture(STUDIO);
  assert.equal(baselineReceipt(current.e),true);
  assert.equal(await current.read(current.args),true);
  current.e.run.workflow_id=7;current.e.latest.workflow_runs[0].workflow_id=7;
  assert.equal(baselineReceipt(current.e),false,'unknown Studio workflow ID cannot certify receipt');
  const personal=receipt();
  assert.equal(baselineReceipt(personal),true,'existing personal records remain usable before transfer');
  personal.last.admittedRepository=STUDIO;
  assert.equal(baselineReceipt(personal),false);
});


test('first Studio Dev is independently admitted even if predecessor completion was copied under new key',async()=>{
  for(const copied of [false,true]){
    const state=emptyState(now),calls=[];
    const previous={sha:HEAD,slot:HEAD,runId:90,conclusion:'success',devReceipt:true};
    state.completed[REPO+':dev']=structuredClone(previous);
    if(copied)state.completed[STUDIO+':dev']=structuredClone(previous);
    const project={repository:STUDIO,branch:'main',tasks:[{id:'dev',workflow:'testflight.yml',trigger:'change'}]};
    const api={head:async()=>HEAD,green:async()=>true,hasActive:async()=>false,
      nonNativeDev:async args=>{calls.push(['observe',args]);return !!args.last;},
      dispatch:async(repo,workflow,branch,inputs)=>{calls.push(['dispatch',repo,inputs]);return 91;},
      run:async()=>({id:91,head_sha:HEAD,run_attempt:1,status:'completed',conclusion:'success'}),
      jobs:async()=>[],devReceipt:async()=>true};
    const step=()=>tick({state,projects:[project],api,save:async()=>{},now,uuid:()=> 'new'});
    assert.equal((await step()).status,'dispatched');
    assert.equal(calls[0][1].last,undefined);
    assert.equal(state.active.repository,STUDIO);
    assert.deepEqual(state.completed[REPO+':dev'],previous);
    assert.equal((await step()).status,'finished');
    assert.deepEqual(state.completed[REPO+':dev'],previous);
    assert.equal(state.completed[STUDIO+':dev'].admittedRepository,STUDIO);
    assert.equal(state.completed[STUDIO+':dev'].runId,91);
    assert.equal((await step()).status,'idle');
  }
});
test('unrelated active immutable grant receives no Studio provenance and no new admission reads',async()=>{
  const state=emptyState(now),calls=[];
  const other={repository:'mohanpednekar/tens',branch:'main',tasks:[{id:'dev',workflow:'store-release.yml',trigger:'change'}]};
  const studio={repository:STUDIO,branch:'main',tasks:[{id:'dev',workflow:'testflight.yml',trigger:'change'}]};
  state.active={repository:other.repository,workflow:'store-release.yml',queueId:'live',sha:BASE,
    slot:BASE,key:other.repository+':dev',runId:500,runAttempt:1};
  const snapshot=structuredClone(state.active);
  const api={run:async()=>({status:'in_progress',run_attempt:1}),
    jobs:async()=>[],devReceipt:async()=>true,
    head:async()=>{calls.push('head');throw Error('must not inspect pending');},
    dispatch:async()=>{calls.push('dispatch');throw Error('must not dispatch');}};
  const step=()=>tick({state,projects:[studio,other],api,save:async()=>{},now,uuid:()=> 'new'});
  assert.equal((await step()).status,'active');assert.deepEqual(state.active,snapshot);
  api.run=async()=>({id:500,head_sha:BASE,run_attempt:1,status:'completed',conclusion:'success'});
  assert.equal((await step()).status,'finished');
  assert.equal(state.completed[other.repository+':dev'].admittedRepository,undefined);
  assert.deepEqual(calls,[]);
});
