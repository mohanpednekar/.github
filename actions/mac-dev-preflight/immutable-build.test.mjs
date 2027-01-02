import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const workflow=await readFile(new URL('../../.github/workflows/ios-testflight.yml',import.meta.url),'utf8');
const reviewed='c0d77a668d6353e35ab4d1fc9d43cda1a06c0b56';
const reviewedDevDistribution='77389caee6ce999e6ed66d3ecda765797bcffaf3';
const reviewedPreflight='9587ffd2899832e44c7748935378b3fcc6372eb5';
const reviewedCapture='bd27f30d33511adc856882166c5d1a576b46cbb1';
function step(name){
  const tail=workflow.split('      - name: '+name+'\n')[1];
  assert.ok(tail,'actual workflow step exists: '+name);
  const body=tail.split('        run: |\n')[1];
  assert.ok(body,'actual Bash body exists: '+name);
  const lines=[];
  for(const line of body.split('\n')){
    if(line && !line.startsWith('          '))break;
    lines.push(line.slice(10));
  }
  return lines.join('\n');
}
function execute(command,args,options={}){
  const r=spawnSync(command,args,{encoding:'utf8',...options});
  return r;
}
function success(command,args,options={}){
  const r=execute(command,args,options);
  assert.equal(r.status,0,r.stderr||r.stdout);
  return r.stdout.trim();
}
test('reusable workflow freezes first-party code through proof, upload and distribution',()=>{
  const refs=[...workflow.matchAll(/^\s*uses: mohanpednekar\/\.github\/actions\/([^@]+)@([^\s]+)$/gm)];
  assert.equal(refs.length,7);
  assert.deepEqual(refs.map(r=>[r[1],r[2]]),[['mac-dev-preflight',reviewedPreflight],['wait-for-workflows',reviewed],['verify-ios-cloudkit',reviewed],['dev-upload-capture',reviewedCapture],['testflight-groups',reviewedDevDistribution],['testflight-groups',reviewedDevDistribution],['testflight-groups',reviewed]]);
  assert.match(workflow,/ref: \$\{\{ needs\.plan\.outputs\.sha \}\}/);
  assert.match(workflow,/source-sha: \$\{\{ steps\.transport\.outputs\.sha \}\}/);
  assert.match(workflow,/SOURCE_SHA: \$\{\{ needs\.upload\.outputs\.source-sha \}\}/);
  assert.match(workflow,/version: \$\{\{ needs\.plan\.outputs\.version \}\}\n\s+build: \$\{\{ needs\.upload\.outputs\.build \}\}/);
  assert.match(workflow,/cancel-in-progress: false/);
});
test('ten real main ref advances leave a detached archive source and receipt unchanged (stubbed Xcode)',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'immutable-dev-')),bin=join(dir,'bin'),out=join(dir,'output'),summary=join(dir,'summary');
  try {
    await mkdir(bin);
    const gitEnv={...process.env,GIT_AUTHOR_NAME:'Test',GIT_AUTHOR_EMAIL:'test@example.invalid',GIT_COMMITTER_NAME:'Test',GIT_COMMITTER_EMAIL:'test@example.invalid'};
    const git=(...args)=>success('git',args,{cwd:dir,env:gitEnv});
    git('init','-b','main');git('commit','--allow-empty','-m','admitted');
    const sha=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}');
    git('checkout','--detach',sha);
    const run=(name,env)=>success('bash',['-c',step(name)],{cwd:dir,env});
    const env={...gitEnv,PATH:bin+':'+process.env.PATH,GITHUB_OUTPUT:out,GITHUB_STEP_SUMMARY:summary,
      SOURCE_SHA:sha,PLANNED_SHA:sha,VERSION:'1.2.3',BUILD_NUMBER:'42',BUILD:'42',GITHUB_REPOSITORY:'owner/app',
      GITHUB_RUN_ID:'77',INTERNAL_ONLY:'true',KEY_PATH:'/test',ASC_KEY_ID:'test',ASC_ISSUER_ID:'test',
      RUNNER_TEMP:dir,PINNED:'true',WAITED:'true',CHECKS:'pass',EVENT:'workflow_dispatch',BRANCH:'main',SHA:sha};
    await writeFile(join(bin,'gh'),'#!/bin/sh\necho "moving main must not be read" >&2\nexit 99\n',{mode:0o755});
    await writeFile(join(bin,'xcodebuild'),'#!/bin/sh\necho "stub export only"\n',{mode:0o755});
    run('Verify exact archive source before any build',env);
    let latest=sha;
    for(let i=1;i<=10;i++){
      latest=git('commit-tree',tree,'-p',latest,'-m','intervening PR '+i);
      git('update-ref','refs/heads/main',latest);
    }
    assert.notEqual(latest,sha);
    assert.equal(git('rev-parse','HEAD'),sha);
    run('Still the newest commit?',env);
    assert.match(await readFile(out,'utf8'),/ship=true/);
    run('Export and upload to App Store Connect',env);
    assert.match(await readFile(out,'utf8'),new RegExp('sha='+sha));
    run('Verify the uploaded source matches the immutable plan',env);
    const bad=execute('bash',['-c',step('Verify the uploaded source matches the immutable plan')],{cwd:dir,env:{...env,PLANNED_SHA:latest}});
    assert.notEqual(bad.status,0);
    run('Record confirmed internal Dev upload',env);
    const receipt=JSON.parse(await readFile(join(dir,'dev-receipt.json'),'utf8'));
    assert.deepEqual(receipt,{repo:'owner/app',sha,version:'1.2.3',build:'42',run_id:'77'});
    const pending=execute('bash',['-c',step('Still the newest commit?')],{cwd:dir,env:{...env,CHECKS:'superseded'}});
    assert.notEqual(pending.status,0,'Pinned does not bypass a required exact check');
  } finally {await rm(dir,{recursive:true,force:true});}
});


test('capture-only option is off by default and only exact automatic internal Dev reaches the optional recorder',()=>{
  assert.match(workflow,/capture-upload-evidence:\n[^\n]+\n\s+type: boolean\n\s+default: false/);
  const distribution=workflow.split('  distribute:\n')[1].split('  nightly:\n')[0];
  const capture=distribution.split('      - name: Capture exact successful upload (not lease release)\n')[1].split('      - name: Add the build to the internal dev group\n')[0];
  assert.ok(distribution.indexOf('Verify the uploaded source matches the immutable plan')<distribution.indexOf('Capture exact successful upload'));
  assert.match(distribution,/if: needs\.upload\.result == 'success' && needs\.upload\.outputs\.uploaded == 'true'/);
  assert.match(distribution,/permissions:\n\s+actions: read[^\n]*\n\s+steps:/);
  assert.match(capture,/continue-on-error: true/);
  assert.doesNotMatch(capture,/secrets\.|ASC_|lease-release|dev-receipt/);
  assert.match(distribution,/command: distribute[\s\S]*Record confirmed internal Dev upload[\s\S]*name: dev-receipt/);
  const compile=expr=>new Function('inputs','needs','github','steps','format',
    'return ('+expr.replace(/\.([a-z][a-z-]*-[a-z-]+)/g,"['$1']")+')');
  const ready=compile(workflow.match(/automatic-dev: \$\{\{ (.+) \}\}/)[1]);
  for(const [ship,reason,expected] of [['true','ready',true],['true','manual',false],['false','superseded',false],['false','unverified',false],['','',false]]){
    assert.equal(ready({},{},{},{latest:{outputs:{ship,reason}}}),expected);
  }
  const gate=compile(capture.match(/^        if: (.+)$/m)[1]);
  const sha='a'.repeat(40),inputs={'capture-upload-evidence':true,'internal-only':true,'final-dev-recheck':true,'pinned-sha':sha,'central-queue-id':'grant','admitted-attempt':'2','capture-repository':'owner/app','capture-repository-id':'12','capture-workflow-id':'34'};
  const needs={plan:{outputs:{'automatic-dev':'true',sha}}};
  const github={event_name:'workflow_dispatch',ref:'refs/heads/main',run_attempt:2,repository:'owner/app',repository_id:'12'};
  const check=(i=inputs,n=needs,g=github)=>gate(i,n,g,{},(pattern,v)=>String(v));
  assert.equal(check(),true);
  for(const [key,value] of Object.entries({'capture-upload-evidence':false,'internal-only':false,'final-dev-recheck':false,'pinned-sha':'b'.repeat(40),'central-queue-id':'','admitted-attempt':'1','capture-repository':'owner/other','capture-repository-id':'99','capture-workflow-id':''}))
    assert.equal(check({...inputs,[key]:value}),false,key);
  assert.equal(check(inputs,{plan:{outputs:{'automatic-dev':'false',sha}}}),false);
  assert.equal(check(inputs,needs,{...github,event_name:'push'}),false);
  assert.equal(check(inputs,needs,{...github,ref:'refs/heads/other'}),false);
});
