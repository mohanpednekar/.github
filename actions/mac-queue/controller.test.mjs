import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectContract } from './project-contracts.mjs';
import { tick, readConfig, emptyState, canRetry, devReceiptPresent, exactDevGreen, devGates, devDeferred } from './controller.mjs';
const config=readConfig(JSON.stringify(['alpha','beta'].map(repo=>({repository:'owner/'+repo,tasks:[
  {id:'dev',workflow:'dev.yml',trigger:'change'},
  {id:'nightly',workflow:'daily.yml',trigger:'daily'},
  {id:'review',workflow:'weekly.yml',trigger:'weekly'},
  {id:'screenshots',workflow:'screenshots.yml',trigger:'manual'}]}))), 'owner');
const now=Date.UTC(2026,11,23,1);
function fixture() {
  const state=emptyState(now); const calls=[]; let stored, run={id:10,status:'in_progress',run_attempt:1};
  let dropped=[],legacy=false,found=[],heads={'owner/alpha':'a','owner/beta':'b'};
  const api={
    head:async(repo)=>{calls.push(['head',repo]);return heads[repo]},
    green:async()=>true,
    run:async(repo,id)=>{calls.push(['run',repo,id]);return run},
    jobs:async()=>dropped,
    devReceipt:async()=>true,
    hasActive:async(repo)=>{calls.push(['legacy',repo]);return legacy},
    dispatch:async(repo,w,branch,inputs)=>{calls.push(['dispatch',repo,w,inputs]);return 10},
    retry:async(repo,id)=>{calls.push(['retry',repo,id]);},
    find:async(repo,file,id)=>{calls.push(['find',repo,file,id]);return found}
  };
  const save=async(s)=>{stored=structuredClone(s);calls.push(['save',stored.active?.runId]);};
  const step=(extra={})=>tick({state,projects:config,api,save,now,uuid:()=> 'request-1',...extra});
  return {state,calls,api,step,get stored(){return stored},set run(x){run=x},set jobs(x){dropped=x},set legacy(x){legacy=x},set found(x){found=x},heads};
}
test('one current chain to terminal across both repos; no pending HEAD lookup while active',async()=>{
  const f=fixture();
  assert.equal((await f.step()).status,'dispatched');
  assert.equal(f.state.active.repository,'owner/alpha');
  assert.equal(f.state.active.runId,10);
  f.calls.length=0; f.heads['owner/beta']='b2';
  assert.equal((await f.step()).status,'active');
  assert.deepEqual(f.calls,[['run','owner/alpha',10]]);
  f.run={id:10,status:'completed',conclusion:'success',run_attempt:1};
  f.calls.length=0;
  assert.equal((await f.step()).status,'finished');
  assert.equal(f.state.active,null);
  assert.ok(!f.calls.some(c=>c[0]==='head'||c[0]==='dispatch'));
  assert.equal((await f.step()).status,'dispatched');
  assert.equal(f.state.active.repository,'owner/beta');
  assert.equal(f.state.active.sha,'b2');
});
test('legacy chain blocks any admission and no HEAD lookups',async()=>{
  const f=fixture();f.legacy=true;
  assert.equal((await f.step()).status,'legacy-active');
  assert.deepEqual(f.calls,[['legacy','owner/alpha']]);
});
test('lost dispatch response is recovered by exact unique run name, no duplicate dispatch',async()=>{
  const f=fixture();f.api.dispatch=async()=>{throw Error('network')};
  await assert.rejects(f.step(),/network/);
  assert.equal(f.stored.active.queueId,'request-1'); assert.equal(f.stored.active.runId,undefined);
  assert.equal((await f.step()).status,'dispatch-uncertain');
  f.found=[{id:10}];
  assert.equal((await f.step()).status,'active');
  assert.equal(f.state.active.runId,10);
  f.state.active.runId=undefined; f.found=[{id:10},{id:11}];
  assert.equal((await f.step()).status,'dispatch-uncertain');
});
test('dropped Mac retries exact same run, never checks pending, waits for attempt change',async()=>{
  const f=fixture();await f.step();
  f.run={status:'completed',conclusion:'cancelled',run_attempt:1,updated_at:new Date(now-180000).toISOString()};
  f.jobs=[{labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true}];
  f.calls.length=0;
  assert.equal((await f.step()).status,'retry-requested');
  assert.equal(f.stored.active.retryAttempt,2);
  assert.deepEqual(f.calls,[['run','owner/alpha',10],['head','owner/alpha'],['head','owner/alpha'],['save',10],['retry','owner/alpha',10]]);
  assert.equal((await f.step()).status,'retry-uncertain');
  f.run={status:'in_progress',run_attempt:2};
  assert.equal((await f.step()).status,'active');
  assert.equal(f.state.active.retryAttempt,undefined);
});
test('real failure or exhausted attempts finish instead of retry',async()=>{
  const jobs=[{labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true},{conclusion:'failure'}];
  assert.equal(canRetry({run_attempt:1,conclusion:'failure'},jobs),false);
  assert.equal(canRetry({run_attempt:8,conclusion:'cancelled'},[jobs[0]]),false);
  const f=fixture();await f.step();
  f.run={status:'completed',conclusion:'failure',run_attempt:1};
  f.jobs=jobs;
  assert.equal((await f.step()).status,'finished');
  assert.equal(f.state.completed['owner/alpha:dev'].conclusion,'failure');
});
test('overdue daily cannot starve; manual request recorded but not dispatched while active',async()=>{
  const f=fixture();
  await f.step({now:now+26*3600000});
  assert.notEqual(f.state.active.key,'owner/alpha:dev');
  const manual={id:'100',repository:'owner/beta',task:'screenshots',at:now};
  assert.equal((await f.step({manual})).status,'active');
  assert.equal(f.state.manual.length,1);
  await f.step({manual});assert.equal(f.state.manual.length,1);
  f.run={status:'completed',conclusion:'success',run_attempt:1};
  // Waiting builds go before the manual request.
  await f.step();await f.step();assert.equal(f.state.active.key,'owner/alpha:dev');
  await f.step();await f.step();assert.equal(f.state.active.key,'owner/beta:dev');
  await f.step();await f.step();assert.equal(f.state.active.key,'manual:100');
  await f.step({manual});assert.equal(f.state.manual.length,0);
});
test('config prevents unregistered owners, duplicate tasks and dispatch injection',()=>{
  assert.throws(()=>readConfig(JSON.stringify([{repository:'other/app',tasks:config[0].tasks}]),'owner'));
  assert.throws(()=>readConfig(JSON.stringify([config[0],config[0]]),'owner'));
  assert.throws(()=>readConfig(JSON.stringify([{repository:'owner/app',tasks:[{id:'dev',workflow:'x.yml',trigger:'change',inputs:{queue_id:'bad'}}]}]),'owner'));
});

test('stale dispatch before any Mac does not consume daily slot',async()=>{
  const f=fixture(); await f.step({now:now+26*3600000});
  const key=f.state.active.key;assert.notEqual(key,'owner/alpha:dev');
  f.run={status:'completed',head_sha:'new',conclusion:'failure',run_attempt:1};
  assert.equal((await f.step()).conclusion,'stale-before-admission');
  assert.equal(f.state.completed[key],undefined);
});

test('ordinary unassigned Mac cancellation does not retry without acquisition annotation',()=>{
  assert.equal(canRetry({run_attempt:1,conclusion:'cancelled'},[{labels:['macos-26'],conclusion:'cancelled',steps:[]}]),false);
});
test('candidate version is permitted only on explicitly configured manual task',async()=>{
  const f=fixture(); await assert.rejects(f.step({manual:{id:'1',repository:'owner/alpha',task:'screenshots',version:'26.12.24',at:now}}));
});

test('full retry never repeats a completed Mac step in the same chain',()=>{
  assert.equal(canRetry({run_attempt:1,conclusion:'cancelled'},[
    {labels:['macos-26'],conclusion:'success',runner_name:'Mac'},
    {labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true},
  ]),false);
});

test('failed daily/weekly slot retries only a new main SHA, including legacy state',async()=>{
  const f=fixture();
  const project={...config[0],tasks:[config[0].tasks[2]]};
  const args={projects:[project]};
  await f.step(args);
  const old=f.state.active;
  f.run={id:10,status:'completed',conclusion:'failure',run_attempt:1,head_sha:old.sha};
  await f.step(args);
  assert.equal(f.state.completed[old.key].sha,'a');
  assert.equal((await f.step(args)).status,'idle');
  delete f.state.completed[old.key].sha; // state written by the prior controller
  assert.equal((await f.step(args)).status,'idle');
  f.heads['owner/alpha']='fixed';
  assert.equal((await f.step(args)).status,'dispatched');
  assert.equal(f.state.active.sha,'fixed');
  f.run={id:10,status:'completed',conclusion:'success',run_attempt:1,head_sha:'fixed'};
  await f.step(args); f.heads['owner/alpha']='another';
  assert.equal((await f.step(args)).status,'idle');
});

test('operator cancellation never auto-revalidates the same weekly slot',async()=>{
  const f=fixture(), args={projects:[{...config[0],tasks:[config[0].tasks[2]]}]};
  await f.step(args);
  f.run={id:10,status:'completed',conclusion:'cancelled',run_attempt:1,head_sha:'a'};
  await f.step(args); f.heads['owner/alpha']='next';
  assert.equal((await f.step(args)).status,'idle');
});

test('bounded coordinator advances terminal chain immediately and only records manual request once',async()=>{
  const {drain}=await import('./controller.mjs');
  let clock=0;const seen=[],sleeps=[];
  const results=['dispatched','active','finished','dispatched','finished','idle'];
  const result=await drain({manual:{id:'100'},now:()=>clock,pause:async n=>{sleeps.push(n);clock+=n;},
    step:async manual=>{seen.push(manual);return {status:results.shift()}}});
  assert.equal(result.status,'idle');
  assert.deepEqual(seen,[{id:'100'},null,null,null,null,null]);
  assert.deepEqual(sleeps,[60000,60000,60000]);
});

test('time budget exits without cancelling or resubmitting; ambiguity stops immediately',async()=>{
  const {drain}=await import('./controller.mjs');
  let clock=0,calls=0;
  const result=await drain({now:()=>clock,budgetMs:90_000,pause:async n=>{clock+=n;},
    step:async()=>{calls++;return {status:'active'}}});
  assert.equal(result.status,'active');assert.equal(calls,2);
  assert.equal(clock,90000);
  const refused=await drain({step:async()=>({status:'dispatch-uncertain'}),pause:async()=>assert.fail('ambiguous cannot wait or admit')});
  assert.equal(refused.status,'dispatch-uncertain');
});

test('waiting manual work yields even before automatic admission, or at a terminal boundary',async()=>{
  const {drain}=await import('./controller.mjs');
  const first=await drain({shouldYield:async()=>true,step:async()=>assert.fail('automatic request must yield before admission')});
  assert.equal(first.status,'yielded-to-manual');
  let called=0, checks=0;
  const result=await drain({shouldYield:async()=>++checks>1,step:async()=>{called++;return {status:'finished'}}});
  assert.equal(result.status,'yielded-to-manual');assert.equal(called,1);
});

test('manual inputs persist once before yielding to another waiting manual; metadata failure stops',async()=>{
  const {drain}=await import('./controller.mjs');
  const seen=[];let clock=0;
  const result=await drain({manual:{id:'manual-1'},now:()=>clock,
    pause:async n=>{clock+=n},shouldYield:async()=>true,
    step:async manual=>{seen.push(manual);return {status:'active'}}});
  assert.deepEqual(seen,[{id:'manual-1'}]);assert.equal(result.status,'yielded-to-manual');
  await assert.rejects(drain({shouldYield:async()=>{throw Error('metadata unavailable')},
    step:async()=>assert.fail('no admission on unknown queue')}),/metadata unavailable/);
});

test('an idle queue keeps watching for new commits until its budget ends when asked', async()=>{
  const {drain}=await import('./controller.mjs');
  let clock=0, calls=0;
  const results=['idle','idle','dispatched','active'];
  const result=await drain({now:()=>clock,budgetMs:240_000,watchIdle:true,pause:async n=>{clock+=n},
    step:async()=>{calls++;return {status:results.shift()??'active'}}});
  assert.equal(result.status,'active');assert.equal(calls,4);assert.equal(clock,240000);
  const quick=await drain({step:async()=>({status:'idle'}),pause:async()=>assert.fail('idle exits without watchIdle')});
  assert.equal(quick.status,'idle');
  const unsure=await drain({watchIdle:true,step:async()=>({status:'dispatch-uncertain'}),pause:async()=>assert.fail('ambiguous never waits')});
  assert.equal(unsure.status,'dispatch-uncertain');
});

test('a finished controller run relays to the next one only when nothing else will', async()=>{
  const {shouldRelay}=await import('./controller.mjs');
  for (const status of ['idle','active','finished','dispatched','retry-backoff','retry-requested']) {
    assert.equal(shouldRelay({status},false),true,status);
    assert.equal(shouldRelay({status},true),false,status+' with a dispatched run waiting');
  }
  assert.equal(shouldRelay({status:'dispatch-uncertain'},false),false);
  assert.equal(shouldRelay({status:'retry-uncertain'},false),false);
  assert.equal(shouldRelay({status:'yielded-to-manual'},false),false);
});

test('one real daily per UTC window despite two later successful Dev builds',async()=>{
 const f=fixture(), args={projects:[{...config[0],tasks:config[0].tasks.slice(0,2)}]};
 f.state.completed['owner/alpha:dev']={slot:'a',sha:'a',at:now-60000,conclusion:'success'};
 assert.equal((await f.step(args)).status,'dispatched');
 assert.equal(f.state.active.key,'owner/alpha:nightly');
 f.run={status:'completed',conclusion:'failure',run_attempt:1,head_sha:'a'}; await f.step(args);
 for(const sha of ['b','c']){
   f.heads['owner/alpha']=sha; f.run={status:'in_progress',run_attempt:1};
   assert.equal((await f.step(args)).status,'dispatched'); assert.equal(f.state.active.key,'owner/alpha:dev');
   f.run={status:'completed',conclusion:'success',run_attempt:1,head_sha:sha}; await f.step(args);
   assert.equal((await f.step(args)).status,'idle');
 }
 f.run={status:'in_progress',run_attempt:1};
 const next={...args,now:now+86400000};
 assert.equal((await f.step(next)).status,'dispatched'); assert.equal(f.state.active.key,'owner/alpha:nightly');
 assert.equal(f.state.active.sha,'c');
 f.run={status:'completed',conclusion:'success',run_attempt:1,head_sha:'c'}; await f.step(next);
 assert.equal((await f.step(next)).status,'idle');
});

test('a daily that failed on an earlier day gets the next scheduled window',async()=>{
  const f=fixture(), project={...config[0],tasks:[config[0].tasks[0],config[0].tasks[1],config[0].tasks[2]]}, args={projects:[project]};
  f.state.completed['owner/alpha:nightly']={slot:String(Math.floor(now/86400000)-1),sha:'z',at:now-86400000,conclusion:'failure'};
  f.state.completed['owner/alpha:dev']={slot:'a',sha:'a',at:now-3600000,conclusion:'success',runId:9};
  assert.equal((await f.step(args)).status,'dispatched');
  assert.equal(f.state.active.key,'owner/alpha:review','older weekly deadline gets its fair turn');
  f.run={status:'completed',conclusion:'success',run_attempt:1,head_sha:'a'}; await f.step(args);
  f.run={status:'in_progress',run_attempt:1};
  assert.equal((await f.step(args)).status,'dispatched');
  assert.equal(f.state.active.key,'owner/alpha:nightly');
});

test('builds go ahead of manual requests and checks less than a day late',async()=>{
  for (const late of [0, 16*3600000]) {
    const f=fixture();
    f.state.manual.push({id:'7',repository:'owner/beta',task:'screenshots',at:now});
    await f.step({now:now+late});
    assert.equal(f.state.active.key,'owner/alpha:dev',`a build first at ${late/3600000}h`);
    f.run={id:10,status:'completed',conclusion:'success',run_attempt:1,head_sha:'a'};
    await f.step({now:now+late});
    await f.step({now:now+late});
    assert.equal(f.state.active.key,'owner/beta:dev','every waiting build before other work');
    f.run={id:10,status:'completed',conclusion:'success',run_attempt:1,head_sha:'b'};
    await f.step({now:now+late});
    await f.step({now:now+late});
    assert.equal(f.state.active.key,'manual:7','then the manual request');
  }
});

test('a run that never got a Mac after every retry goes back in line instead of closing its slot',async()=>{
  const f=fixture();await f.step();
  const key=f.state.active.key;
  f.state.active.runAttempt=8; // exact previously admitted attempt
  f.run={id:10,status:'completed',conclusion:'cancelled',run_attempt:8,updated_at:new Date(now-3600000).toISOString()};
  f.jobs=[{labels:['ubuntu-latest'],conclusion:'success',runner_name:'Linux'},{labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true}];
  const done=await f.step();
  assert.equal(done.conclusion,'no-mac');
  assert.equal(f.state.completed[key],undefined);
  assert.equal(f.state.active,null);
  f.run={id:10,status:'in_progress',run_attempt:1};
  assert.equal(f.state.cooldowns[key].until,now+15*60000);
  assert.equal((await f.step({projects:[config[0]],now:now+60000})).status,'dispatched');
  assert.notEqual(f.state.active.key,key,'another eligible task may run during cooldown');
  f.run={status:'completed',conclusion:'success',run_attempt:1}; await f.step({now:now+60000});
  f.run={status:'in_progress',run_attempt:1};
  assert.equal((await f.step({projects:[config[0]],now:now+15*60000})).status,'dispatched');
  assert.equal(f.state.active.key,key,'same build admitted after bounded cooldown');
  // A Mac job that really ran and failed still closes the slot.
  f.state.active.runAttempt=8; // exact previously admitted attempt
  f.run={id:10,status:'completed',conclusion:'failure',run_attempt:8};
  f.jobs=[{labels:['macos-26'],conclusion:'failure',runner_name:'Mac'}];
  assert.equal((await f.step()).conclusion,'failure');
  assert.equal(f.state.completed[key].conclusion,'failure');
});

test('a build recorded as failed that only missed a Mac is built again; a real failure is not',async()=>{
  const f=fixture(), args={projects:[{...config[0],tasks:[config[0].tasks[0]]}]};
  f.state.completed['owner/alpha:dev']={slot:'a',sha:'a',at:now-60000,runId:9,conclusion:'failure'};
  f.jobs=[{labels:['ubuntu-latest'],conclusion:'success',runner_name:'Linux'},{labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true}];
  assert.equal((await f.step(args)).status,'dispatched');
  assert.equal(f.state.active.key,'owner/alpha:dev');
  const g=fixture();
  g.state.completed['owner/alpha:dev']={slot:'a',sha:'a',at:now-60000,runId:9,conclusion:'failure'};
  g.jobs=[{labels:['macos-26'],conclusion:'failure',runner_name:'Mac'}];
  assert.equal((await g.step(args)).status,'idle');
  assert.equal(g.state.completed['owner/alpha:dev'].checked,true,'looked at once, then final');
});

const missedMacJob={labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true};
test('terminal unacquired daily yields one durable grant to a waiting Dev, then re-pins on a fresh run',async()=>{
  const f=fixture(), args={now:now+26*3600000};
  const old=f.state.completed['owner/alpha:dev']={slot:'a',sha:'a',at:now,conclusion:'success'};
  f.state.completed['owner/beta:dev']={slot:'b',sha:'b',at:now,conclusion:'success'};
  await f.step(args);
  assert.equal(f.state.active.key,'owner/alpha:nightly');
  f.heads['owner/alpha']='fix';
  f.calls.length=0;
  assert.equal((await f.step(args)).status,'active');
  assert.deepEqual(f.calls,[['run','owner/alpha',10]]);
  f.run={status:'completed',conclusion:'cancelled',run_attempt:1,updated_at:new Date(now-600000).toISOString()};
  f.jobs=[missedMacJob];
  assert.equal((await f.step(args)).conclusion,'deferred-for-dev');
  assert.equal(f.stored.active,null);
  assert.equal(f.stored.buildTurn,true);
  assert.equal(f.state.completed['owner/alpha:nightly'],undefined);
  assert.equal(f.state.completed['owner/alpha:dev'],old);
  assert.ok(!f.calls.some(c=>c[0]==='retry'));
  f.run={status:'in_progress',run_attempt:1};
  await f.step(args);
  assert.equal(f.state.active.key,'owner/alpha:dev');
  assert.equal(f.state.active.sha,'fix');
  assert.equal(f.stored.buildTurn,undefined);
  f.run={status:'completed',conclusion:'success',run_attempt:1,head_sha:'fix'};
  await f.step(args);
  f.heads['owner/alpha']='another';
  // Deadline fairness survives continuous commits: a genuinely fresh
  // daily can take its turn after the Dev grant, not the retired run.
  await f.step({...args,uuid:()=> 'fresh-daily'});
  assert.equal(f.state.active.key,'owner/alpha:nightly');
  assert.equal(f.state.active.queueId,'fresh-daily');
  assert.equal(f.state.active.sha,'another');
  assert.equal(f.state.active.runAttempt,1);
  assert.ok(!f.calls.some(c=>c[0]==='retry'));
});

test('terminal daily with no waiting Dev retains bounded infrastructure retry; real failure does not defer',async()=>{
  const f=fixture(), args={now:now+26*3600000};
  f.state.completed['owner/alpha:dev']={slot:'a',at:now,conclusion:'success'};
  f.state.completed['owner/beta:dev']={slot:'b',at:now,conclusion:'success'};
  await f.step(args);
  f.run={status:'completed',conclusion:'cancelled',run_attempt:1,updated_at:new Date(now-600000).toISOString()};
  f.jobs=[missedMacJob];
  assert.equal((await f.step(args)).status,'retry-requested');
  f.run={status:'completed',conclusion:'failure',run_attempt:2};
  f.jobs=[{labels:['macos-26'],conclusion:'failure',runner_name:'Mac'}];
  f.heads['owner/alpha']='new';
  assert.equal((await f.step(args)).conclusion,'failure');
  assert.equal(f.state.completed['owner/alpha:nightly'].conclusion,'failure');
  assert.equal(f.state.buildTurn,undefined);
});

test('ambiguous pending build metadata never releases a terminal grant or requests a retry',async()=>{
  const f=fixture(), args={now:now+26*3600000};
  f.state.completed['owner/alpha:dev']={slot:'a',at:now,conclusion:'success'};
  f.state.completed['owner/beta:dev']={slot:'b',at:now,conclusion:'success'};
  await f.step(args);
  f.run={status:'completed',conclusion:'cancelled',run_attempt:1,updated_at:new Date(now-600000).toISOString()};
  f.jobs=[missedMacJob];
  f.api.head=async()=>{throw Error('metadata unavailable')};
  await assert.rejects(f.step(args),/metadata unavailable/);
  assert.equal(f.state.active.key,'owner/alpha:nightly');
  assert.equal(f.stored.active.key,'owner/alpha:nightly');
  assert.ok(!f.calls.some(c=>c[0]==='retry'));
});

test('a daily failure from an older day gets next window even without a newer Dev',async()=>{
  const f=fixture(), args={projects:[{...config[0],tasks:config[0].tasks.slice(0,2)}]};
  f.state.completed['owner/alpha:nightly']={slot:String(Math.floor(now/86400000)-1),sha:'a',at:now-60000,conclusion:'failure'};
  f.state.completed['owner/alpha:dev']={slot:'a',at:now-120000,conclusion:'success'};
  assert.equal((await f.step(args)).status,'dispatched');
  assert.equal(f.state.active.key,'owner/alpha:nightly');
});

test('daily deadlines age across UTC midnight and eventually outrank continuous Dev commits',async()=>{
  const f=fixture(), args={projects:[{...config[0],tasks:config[0].tasks.slice(0,2)}],now:now+26*3600000};
  f.state.completed['owner/alpha:nightly']={slot:String(Math.floor(now/86400000)-1),at:now-60000,conclusion:'success'};
  await f.step(args);
  assert.equal(f.state.active.key,'owner/alpha:nightly');
});

test('an unexpected terminal attempt cannot defer, finalize or release the grant',async()=>{
  const f=fixture(), args={now:now+26*3600000};
  await f.step(args);
  f.run={status:'completed',conclusion:'cancelled',run_attempt:2};
  f.jobs=[missedMacJob];
  f.calls.length=0;
  assert.equal((await f.step(args)).status,'retry-uncertain');
  assert.equal(f.state.active.key,'owner/alpha:nightly');
  assert.deepEqual(f.calls,[['run','owner/alpha',10]]);
  assert.equal(f.state.buildTurn,undefined);
});

test('terminal check yields to a recoverable same-head Dev failure, but not a genuine same-head failure',async()=>{
  for (const recoverable of [true,false]) {
    const f=fixture(), args={now:now+26*3600000};
    f.state.completed['owner/alpha:dev']={slot:'a',at:now,conclusion:'success'};
    f.state.completed['owner/beta:dev']={slot:'b',at:now,conclusion:'failure',runId:9};
    f.api.jobs=async(repo,id)=>id===9 && !recoverable
      ? [{labels:['macos-26'],conclusion:'failure',runner_name:'Mac'}] : [missedMacJob];
    await f.step(args);
    // No change task was granted because the daily was overdue.
    assert.equal(f.state.active.key,'owner/alpha:nightly');
    f.run={status:'completed',conclusion:'cancelled',run_attempt:1,updated_at:new Date(now-600000).toISOString()};
    const result=await f.step(args);
    assert.equal(result.conclusion??result.status,recoverable?'deferred-for-dev':'retry-requested');
    assert.equal(f.state.completed['owner/beta:dev'].checked,recoverable?undefined:true);
  }
});

test('receipt metadata requires a unique live artifact on the exact run and source',()=>{
  const a={name:'dev-receipt',expired:false,expires_at:new Date(now+60000).toISOString(),
    workflow_run:{id:10,head_branch:'main',head_sha:'a'}};
  const data=artifacts=>({artifacts,total_count:artifacts.length});
  assert.equal(devReceiptPresent(data([a]),10,'a',now),true);
  assert.equal(devReceiptPresent(data([]),10,'a',now),false);
  assert.equal(devReceiptPresent(data([{...a,expired:true}]),10,'a',now),false);
  assert.equal(devReceiptPresent(data([a]),10,'a',now+60001),false);
  assert.throws(()=>devReceiptPresent(data([a,a]),10,'a',now),/Ambiguous/);
  assert.throws(()=>devReceiptPresent(data([a]),11,'a',now),/Mismatched/);
  assert.throws(()=>devReceiptPresent(data([a]),10,'other',now),/Mismatched/);
  assert.throws(()=>devReceiptPresent({total_count:2,artifacts:[a]},10,'a',now),/complete/);
});

test('a skipped successful Dev workflow never unlocks a stale failed daily retry',async()=>{
  const f=fixture(), args={projects:[{...config[0],tasks:config[0].tasks.slice(0,2)}]};
  f.state.completed['owner/alpha:nightly']={slot:String(Math.floor(now/86400000)),sha:'old',at:now-60000,conclusion:'failure'};
  f.api.devReceipt=async()=>false;
  await f.step(args);
  f.run={status:'completed',conclusion:'success',run_attempt:1,head_sha:'a'};
  await f.step(args);
  assert.equal(f.state.completed['owner/alpha:dev'].devReceipt,false);
  assert.equal((await f.step(args)).status,'idle');
  // A lagging API may reveal an immutable receipt later. A negative
  // observation at completion is never cached as permanent ineligibility.
  f.api.devReceipt=async(repo,id,sha)=>{assert.equal(id,10);assert.equal(sha,'a');return true;};
  assert.equal((await f.step(args)).status,'idle','even a newly visible receipt cannot reopen the same day');
  assert.equal((await f.step({...args,now:now+86400000})).status,'dispatched');
  assert.equal(f.state.active.key,'owner/alpha:nightly');
});

test('historical green Dev without receipt marker is verified, not presumed signed',async()=>{
  const f=fixture(),args={projects:[{...config[0],tasks:config[0].tasks.slice(0,2)}]};
  f.state.completed['owner/alpha:nightly']={slot:String(Math.floor(now/86400000)),sha:'old',at:now-60000,conclusion:'failure'};
  f.state.completed['owner/alpha:dev']={slot:'a',sha:'a',at:now,runId:9,conclusion:'success'};
  f.api.devReceipt=async(repo,id,sha)=>{assert.equal(id,9);assert.equal(sha,'a');return false;};
  assert.equal((await f.step(args)).status,'idle');
  f.api.devReceipt=async()=>true;
  assert.equal((await f.step(args)).status,'idle','even a newly visible receipt cannot reopen the same day');
  assert.equal((await f.step({...args,now:now+86400000})).status,'dispatched');
  assert.equal(f.state.active.key,'owner/alpha:nightly');
});

test('only latest green change commits are admitted; older green and intermediate revisions never dispatch',async()=>{
  const f=fixture(),projects=[{...config[0],tasks:[config[0].tasks[0]]}];
  const green=new Set(['a']); f.api.green=async(repo,branch,sha)=>green.has(sha);
  f.heads['owner/alpha']='a2';
  assert.equal((await f.step({projects})).status,'idle');
  f.heads['owner/alpha']='a3'; green.add('a2');
  assert.equal((await f.step({projects})).status,'idle');
  green.add('a3');
  assert.equal((await f.step({projects})).status,'dispatched');
  assert.equal(f.state.active.sha,'a3');
  f.run={status:'completed',conclusion:'success',run_attempt:1,head_sha:'a3'};
  await f.step({projects});assert.equal((await f.step({projects})).status,'idle');
  assert.equal(f.calls.filter(c=>c[0]==='dispatch').length,1);
});
test('pending, red and uncertain Dev proof cannot block the other verified project',async()=>{
  const f=fixture(),projects=config.map(p=>({...p,tasks:[p.tasks[0]]}));
  f.api.green=async(repo)=>{if(repo==='owner/alpha')throw Error('provider unavailable');return true};
  assert.equal((await f.step({projects})).repository,'owner/beta');
  f.run={status:'completed',conclusion:'success',run_attempt:1,head_sha:'b'};
  await f.step({projects});f.api.green=async()=>false;
  assert.equal((await f.step({projects})).status,'idle');
  assert.equal(f.calls.filter(c=>c[0]==='dispatch').length,1);
  f.api.green=async()=>true;
  assert.equal((await f.step({projects})).repository,'owner/alpha');
});
test('main moves during final proof: no stale grant; another green repository can proceed',async()=>{
  const f=fixture(),projects=config.map(p=>({...p,tasks:[p.tasks[0]]}));
  let alphaReads=0;
  f.api.green=async(repo)=>{
    if(repo==='owner/alpha'&&++alphaReads===2)f.heads[repo]='new';
    return true;
  };
  const result=await f.step({projects});
  assert.equal(result.repository,'owner/beta');
  assert.equal(f.calls.filter(c=>c[0]==='dispatch').length,1);
});
test('terminal confirmed unacquired Dev supersedes only the old grant, no loss of completed history',async()=>{
  const f=fixture(),projects=config.map(p=>({...p,tasks:[p.tasks[0]]}));
  await f.step({projects});f.heads['owner/alpha']='new';
  f.calls.length=0;
  assert.equal((await f.step({projects})).status,'active');
  assert.deepEqual(f.calls,[['run','owner/alpha',10]],'Never touch a nonterminal run');
  f.run={status:'completed',conclusion:'cancelled',run_attempt:1,updated_at:new Date(now-180000).toISOString()};
  f.jobs=[{labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true}];
  assert.equal((await f.step({projects})).conclusion,'superseded-before-retry');
  assert.equal(f.state.active,null);assert.equal(f.state.completed['owner/alpha:dev'],undefined);
  assert.equal(f.calls.filter(c=>c[0]==='retry').length,0);
  assert.equal((await f.step({projects})).status,'dispatched');
  assert.equal(f.state.active.sha,'new');
});
test('new red head never retries unacquired old Dev; other project can use the grant',async()=>{
  const f=fixture(),projects=config.map(p=>({...p,tasks:[p.tasks[0]]}));
  await f.step({projects});f.heads['owner/alpha']='red';
  f.api.green=async(repo,branch,sha)=>sha!=='red';
  f.run={status:'completed',conclusion:'cancelled',run_attempt:1,updated_at:new Date(now-180000).toISOString()};
  f.jobs=[{labels:['macos-26'],conclusion:'cancelled',steps:[],runnerDropConfirmed:true}];
  assert.equal((await f.step({projects})).conclusion,'deferred-for-current-green');
  assert.equal((await f.step({projects})).repository,'owner/beta');
  assert.equal(f.calls.filter(c=>c[0]==='retry').length,0);
});
test('manual, real terminal Mac failures and receipt finalization do not depend on new Dev gate',async()=>{
  const f=fixture();f.api.green=async()=>false;
  const m={id:'99',repository:'owner/alpha',task:'screenshots',at:now};
  assert.equal((await f.step({manual:m})).status,'dispatched');
  assert.equal(f.state.active.key,'manual:99');
  f.run={status:'completed',conclusion:'success',run_attempt:1};
  await f.step();
  const ff=fixture();await ff.step();ff.api.green=async()=>{throw Error('no gate')};
  ff.heads['owner/alpha']='new';
  ff.run={status:'completed',conclusion:'success',run_attempt:1};
  ff.jobs=[{labels:['macos-26'],conclusion:'success',runner_name:'Mac'}];
  assert.equal((await ff.step()).conclusion,'success');
  assert.equal(ff.state.completed['owner/alpha:dev'].sha,'a');
  assert.equal(ff.state.completed['owner/alpha:dev'].devReceipt,true);
});

const hash='a'.repeat(40);
function evidence(repo) {
  const gates=devGates[repo];const runs=new Map(),jobs=new Map();
  for(const gate of gates){
    const r={workflow_id:gate.id,id:gate.id+1,path:gate.path,event:gate.event,head_sha:hash,head_branch:'main',
      repository:{full_name:repo,id:projectContract(repo).repositoryId},head_repository:{full_name:repo,id:projectContract(repo).repositoryId},created_at:'2026-12-28T10:00:00Z',
      run_attempt:1,status:'completed',conclusion:'success'};
    runs.set(gate.id,[r]);jobs.set(r.id,gate.jobs.map(name=>({name,run_id:r.id,head_sha:hash,
      head_branch:'main',run_attempt:1,status:'completed',conclusion:'success',labels:['ubuntu-latest']})));
  }
  const api={
    runs:async(repo,gate)=>({total_count:runs.get(gate.id).length,workflow_runs:runs.get(gate.id)}),
    jobs:async(repo,id)=>({total_count:jobs.get(id).length,jobs:jobs.get(id)}),
    run:async(repo,id)=>[...runs.values()].flat().find(r=>r.id===id),
  };
  return {gates,runs,jobs,api,check:()=>exactDevGreen(repo,'main',hash,api)};
}
test('both actual registered gate contracts pass only exact successful Linux workflow and job evidence',async()=>{
  for(const repo of Object.keys(devGates)){
    const f=evidence(repo);assert.equal(await f.check(),true);
    const r=f.runs.get(f.gates[0].id)[0];r.run_attempt=2;
    assert.equal(await f.check(),true,'Prior same-SHA successful jobs count when only failed jobs rerun');
    r.conclusion='failure';assert.equal(await f.check(),false);
    r.conclusion='success';r.head_sha='b'.repeat(40);assert.equal(await f.check(),false);
    r.head_sha=hash;r.head_repository.full_name='fork/other';assert.equal(await f.check(),false);
  }
  assert.equal(await exactDevGreen('owner/unknown','main',hash,{}),false);
});
test('missing, skipped, ambiguous, stale and newly rerunning exact gates fail closed',async()=>{
  const f=evidence('mohanpednekar/tens'),g=f.gates[0],r=f.runs.get(g.id)[0],jobs=f.jobs.get(r.id);
  jobs[0].conclusion='skipped';assert.equal(await f.check(),false);jobs[0].conclusion='success';
  jobs[0].labels=['macos-26'];assert.equal(await f.check(),false);jobs[0].labels=['ubuntu-latest'];
  jobs[0].run_attempt=2;assert.equal(await f.check(),false);jobs[0].run_attempt=1;
  jobs.push({...jobs[0]});assert.equal(await f.check(),false);jobs.pop();
  f.runs.get(g.id).push({...r,id:r.id+1,created_at:'2026-12-28T11:00:00Z',status:'queued',conclusion:null});
  assert.equal(await f.check(),false);f.runs.get(g.id).pop();
  f.api.run=async()=>({...r,run_attempt:2,status:'in_progress'});assert.equal(await f.check(),false);
  f.api.runs=async()=>({total_count:1,workflow_runs:[]});assert.equal(await f.check(),false);
  f.api.runs=async()=>{throw Error('network')};await assert.rejects(f.check(),/network/);
});

function deferredEvidence(repo='owner/alpha') {
  const a={repository:repo,workflow:repo.endsWith('sutark')?'testflight.yml':'store-release.yml',
    queueId:'request-1',sha:'a',key:repo+':dev',slot:'a',runId:10,runAttempt:1};
  const run={id:10,head_sha:'a',head_branch:'main',repository:{full_name:repo},head_repository:{full_name:repo},
    event:'workflow_dispatch',display_title:'macq:request-1',run_attempt:1,status:'completed',conclusion:'success'};
  const job=(name,conclusion,labels)=>({name,run_id:10,head_sha:'a',head_branch:'main',run_attempt:1,
    status:'completed',conclusion,labels,steps:[]});
  const sutark=repo.endsWith('sutark');
  const jobs=[job(sutark?'testflight / plan':'dev-current','success',['ubuntu-latest']),
    job(sutark?'testflight / dev-deferred':'dev-deferred','success',['ubuntu-latest']),
    job(sutark?'testflight / upload':'ios','skipped',['macos-26'])];
  return {a,run,jobs};
}
test('explicit final Linux marker requires exact successful terminal grant, skipped archive and no acquired Mac',()=>{
  for (const repo of ['mohanpednekar/tens','mohanpednekar/sutark']) {
    const f=deferredEvidence(repo);assert.equal(devDeferred(f.run,f.jobs,f.a),true);
    f.jobs[2].conclusion='success';assert.throws(()=>devDeferred(f.run,f.jobs,f.a),/Ambiguous/);
    f.jobs[2].conclusion='skipped';f.jobs[1].run_attempt=2;assert.throws(()=>devDeferred(f.run,f.jobs,f.a),/Ambiguous/);
    f.jobs[1].run_attempt=1;f.jobs[1].conclusion='skipped';assert.equal(devDeferred(f.run,f.jobs,f.a),false);
  }
  const f=deferredEvidence();f.jobs[2].runner_name='Mac';assert.throws(()=>devDeferred(f.run,f.jobs,f.a),/Ambiguous/);
  f.jobs[2].runner_name=null;f.jobs.pop();assert.throws(()=>devDeferred(f.run,f.jobs,f.a),/Ambiguous/);
});
test('explicit deferral never consumes the Dev slot; same SHA retries after bounded cooldown',async()=>{
  const f=fixture(),projects=[{...config[0],tasks:[config[0].tasks[0]]}];
  await f.step({projects});
  const e=deferredEvidence();f.run=e.run;f.jobs=e.jobs;f.api.devReceipt=async()=>false;
  assert.equal((await f.step({projects})).conclusion,'deferred-before-mac');
  assert.equal(f.state.active,null);assert.equal(f.state.completed['owner/alpha:dev'],undefined);
  assert.equal((await f.step({projects})).status,'idle');
  assert.equal((await f.step({projects,now:now+2*60000})).status,'dispatched');
  assert.equal(f.state.active.sha,'a');
});
test('ambiguous marker or unexpected receipt retains active grant; no duplicate admission',async()=>{
  const f=fixture(),projects=[{...config[0],tasks:[config[0].tasks[0]]}];await f.step({projects});
  const e=deferredEvidence();f.run=e.run;f.jobs=e.jobs;
  await assert.rejects(f.step({projects}),/unexpected receipt/);
  assert.equal(f.state.active.runId,10);
  f.api.devReceipt=async()=>false;e.jobs[1].head_sha='other';
  await assert.rejects(f.step({projects}),/Ambiguous/);
  assert.equal(f.state.active.runId,10);
  assert.equal(f.calls.filter(c=>c[0]==='dispatch').length,1);
});


test('native-only SuTark revision with path-filtered Web absent still needs exact CI and CodeQL',async()=>{
  // Actual native-only commit #251 changed native-tests/native-validation,
  // README and native-queue.test; Web preview's push paths did not match.
  // Its exact push CI and CodeQL succeeded; there was no Web preview run.
  const sha='5aa7b98849233700435c82165e3281dd19af5982',repo='mohanpednekar/sutark';
  const ids=new Map([[461589360,52231908689],[462143716,52231908796]]);
  const runs=new Map(),jobs=new Map(),seen=[];
  assert.deepEqual(devGates[repo].map(g=>g.id),[461589360,462143716]);
  for(const gate of devGates[repo]){
    const id=ids.get(gate.id);
    runs.set(gate.id,{workflow_id:gate.id,id,path:gate.path,event:'push',head_sha:sha,head_branch:'main',
      repository:{full_name:repo,id:projectContract(repo).repositoryId},head_repository:{full_name:repo,id:projectContract(repo).repositoryId},created_at:gate.id===461589360?'2026-12-28T05:29:15Z':'2026-12-28T05:29:16Z',
      run_attempt:1,status:'completed',conclusion:'success'});
    jobs.set(id,gate.jobs.map(name=>({name,run_id:id,head_sha:sha,head_branch:'main',run_attempt:1,
      status:'completed',conclusion:'success',labels:['ubuntu-latest']})));
  }
  const api={
    runs:async(_,gate)=>{seen.push(gate.id);return {total_count:runs.size,workflow_runs:[...runs.values()]}},
    jobs:async(_,id)=>({total_count:jobs.get(id).length,jobs:jobs.get(id)}),
    run:async(_,id)=>[...runs.values()].find(r=>r.id===id),
  };
  assert.equal(await exactDevGreen(repo,'main',sha,api),true);
  assert.deepEqual(seen,[461589360,462143716]);
  // Even a red Web run is not native proof. It remains independently
  // blocking web publication, but does not masquerade as green here.
  runs.set(465666334,{workflow_id:465666334,event:'push',status:'completed',conclusion:'failure'});
  assert.equal(await exactDevGreen(repo,'main',sha,api),true);
  runs.delete(462143716);
  assert.equal(await exactDevGreen(repo,'main',sha,api),false,'Missing native CodeQL never passes');
});


test('ten main advances cannot change an acquired Dev grant or its exact distribution receipt',async()=>{
  const f=fixture(),projects=config.map(p=>({...p,tasks:[p.tasks[0]]}));
  assert.equal((await f.step({projects})).status,'dispatched');
  const grant=structuredClone(f.state.active);
  f.calls.length=0;
  for(let i=1;i<=10;i++){
    f.heads['owner/alpha']='a'+i;
    assert.equal((await f.step({projects})).status,'active');
    assert.deepEqual(f.state.active,grant);
  }
  assert.deepEqual(f.calls,Array.from({length:10},()=>['run','owner/alpha',10]));
  f.api.devReceipt=async(repo,id,sha)=>{
    assert.equal(repo,grant.repository);assert.equal(id,grant.runId);assert.equal(sha,grant.sha);
    return true;
  };
  f.run={id:10,status:'completed',conclusion:'success',run_attempt:1,head_sha:grant.sha};
  f.jobs=[{labels:['macos-26'],name:'upload',runner_name:'Mac',conclusion:'success'}];
  assert.equal((await f.step({projects})).conclusion,'success');
  assert.equal(f.state.completed[grant.key].sha,grant.sha);
  assert.equal(f.state.completed[grant.key].devReceipt,true);
  assert.equal((await f.step({projects})).status,'dispatched');
  assert.equal(f.state.active.repository,'owner/beta');
});


test('only reviewed Studio repositories can join the existing personal queue, never both aliases',()=>{
  const tasks=config[0].tasks, person='mohanpednekar', org='Mohan-Pednekar-Studio';
  const entry=repository=>({repository,tasks});
  assert.equal(readConfig(JSON.stringify([entry(person+'/tens'),entry(org+'/panchatarka')]),person).length,2);
  assert.throws(()=>readConfig(JSON.stringify([entry(org+'/unreviewed')]),person),/Invalid registered/);
  assert.throws(()=>readConfig(JSON.stringify([entry(org+'/tens')]),'other'),/Invalid registered/);
  assert.throws(()=>readConfig(JSON.stringify([entry(person+'/sutark'),entry(org+'/pentastellar')]),person),/Duplicate repository identity/);
  assert.throws(()=>readConfig(JSON.stringify([entry(person+'/tens'),entry(org+'/tens')]),person),/Duplicate repository identity/);
});
test('renamed exact gate rejects old-owner redirect metadata and wrong stable repository ID',async()=>{
  const repo='Mohan-Pednekar-Studio/pentastellar',f=evidence(repo);
  assert.equal(await f.check(),true);
  const r=f.runs.get(f.gates[0].id)[0];
  r.repository.full_name='mohanpednekar/sutark';assert.equal(await f.check(),false);
  r.repository.full_name=repo;r.repository.id=1;assert.equal(await f.check(),false);
  r.repository.id=1504612837;r.head_repository.id=1;assert.equal(await f.check(),false);
});

test('rename bootstrap waits for its own Dev receipt and does not duplicate completed source-only weekly scans',async()=>{
  const f=fixture();
  const repo='mohanpednekar/pentastellar', old='mohanpednekar/sutark';
  const projects=readConfig(JSON.stringify([{repository:repo,tasks:[
    {id:'dev',workflow:'ios-testflight.yml',trigger:'change'},
    {id:'nightly',workflow:'native-validation.yml',trigger:'daily'},
    {id:'swift',workflow:'swift-review.yml',trigger:'weekly'}
  ]}]),'mohanpednekar');
  f.heads[repo]='a'.repeat(40);
  const late=Date.UTC(2026,11,30,5);
  const daily=String(Math.floor(late/86400000)), weekly=String(Math.floor((Math.floor(late/86400000)+3)/7));
  f.state.completed[old+':dev']={slot:'b'.repeat(40),sha:'b'.repeat(40),runId:20,conclusion:'success',devReceipt:true};
  f.state.completed[old+':nightly']={slot:daily,sha:'b'.repeat(40),runId:21,conclusion:'success'};
  f.state.completed[old+':swift']={slot:weekly,sha:'b'.repeat(40),runId:22,conclusion:'success'};
  assert.equal((await f.step({projects,now:late})).status,'dispatched');
  assert.equal(f.state.active.key,repo+':dev');
  f.run={id:10,status:'completed',conclusion:'success',run_attempt:1,head_sha:f.heads[repo]};
  assert.equal((await f.step({projects,now:late})).status,'finished');
  assert.equal(f.state.firstDevReceipts[repo+':dev'],true);
  // Even if the latest successful change only proves a docs-only no-op,
  // the previous signed receipt remains established on this alias.
  f.state.completed[repo+':dev'].devReceipt=false;
  assert.equal((await f.step({projects,now:late})).status,'dispatched');
  assert.equal(f.state.active.key,repo+':nightly');
  assert.equal(f.state.completed[old+':swift'].runId,22);
  assert.equal(f.state.completed[repo+':swift'],undefined);
});

test('source weekly suppression never trusts another repo, failed scan or other slot',async()=>{
  const repo='mohanpednekar/pentastellar';
  const projects=readConfig(JSON.stringify([{repository:repo,tasks:[{id:'swift',workflow:'swift-review.yml',trigger:'weekly'}]}]),'mohanpednekar');
  const late=Date.UTC(2026,11,30,5), weekly=String(Math.floor((Math.floor(late/86400000)+3)/7));
  for(const [alias,slot,conclusion] of [['mohanpednekar/tens',weekly,'success'],['mohanpednekar/sutark',weekly,'failure'],['mohanpednekar/sutark',String(Number(weekly)-1),'success']]){
    const f=fixture();f.heads[repo]='a'.repeat(40);
    f.state.completed[alias+':swift']={slot,sha:'b'.repeat(40),runId:20,conclusion};
    assert.equal((await f.step({projects,now:late})).status,'dispatched');
    assert.equal(f.state.active.key,repo+':swift');
  }
});

test('failed initial Nightly never substitutes for an exact own alias Dev receipt, even next day',async()=>{
  const f=fixture(), repo='mohanpednekar/pentastellar', late=Date.UTC(2026,11,30,5);
  const projects=readConfig(JSON.stringify([{repository:repo,tasks:[
    {id:'dev',workflow:'ios-testflight.yml',trigger:'change'},
    {id:'nightly',workflow:'native-validation.yml',trigger:'daily'},
    {id:'swift',workflow:'swift-review.yml',trigger:'weekly'}
  ]}]),'mohanpednekar');
  f.heads[repo]='a'.repeat(40);
  f.state.completed[repo+':nightly']={slot:String(Math.floor(late/86400000)-1),sha:'b'.repeat(40),runId:20,conclusion:'failure'};
  assert.equal((await f.step({projects,now:late})).status,'dispatched');
  assert.equal(f.state.active.key,repo+':dev');
});

test('PanchaTarka engine practice proof must be exact successful Linux evidence',async()=>{
  const f=evidence('mohanpednekar/panchatarka');
  const r=f.runs.get(f.gates[0].id)[0], jobs=f.jobs.get(r.id);
  assert.equal(await f.check(),true);
  const engine=jobs.find(j=>j.name==='engine-practice');
  assert.ok(engine);
  engine.conclusion='skipped';assert.equal(await f.check(),false);
  engine.conclusion='success';engine.head_sha='b'.repeat(40);assert.equal(await f.check(),false);
  engine.head_sha=hash;engine.labels=['macos-26'];assert.equal(await f.check(),false);
  engine.labels=['ubuntu-latest'];jobs.splice(jobs.indexOf(engine),1);assert.equal(await f.check(),false);
});
