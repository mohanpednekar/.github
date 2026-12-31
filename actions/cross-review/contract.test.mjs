import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, symlinkSync, lstatSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const workflow=readFileSync(new URL('../../.github/workflows/cross-review.yml',import.meta.url),'utf8');
// Extract the full actual run block using indentation; blank lines are allowed.
function fullShell(job, next, stepName) {
  const section=workflow.split(`\n  ${job}:\n`)[1].split(`\n  ${next}:\n`)[0];
  const lines=section.slice(section.indexOf(`- name: ${stepName}`)).split('\n');
  const start=lines.indexOf('        run: |')+1;
  assert.ok(start>0);
  const block=[];
  for (const l of lines.slice(start)) {
    if (l && !l.startsWith('          ')) break;
    block.push(l.slice(10));
  }
  return block.join('\n');
}
const plan=fullShell('plan','review','Plan the review');
const verdict=fullShell('verdict','codex','Report and decide');
const HEAD='a'.repeat(40), BASE='b'.repeat(40), REPO='owner/game';
function fixture({draft=false,head=HEAD,base=BASE,headRepo=REPO,ref='codex/task',state='open',author='owner'}={}) {
  return {number:7,state,draft,user:{login:author},head:{sha:head,ref,repo:{full_name:headRepo}},base:{sha:base,repo:{full_name:REPO}},body:''};
}
function run(script, override={}, current=fixture(), matches=[fixture()], cwd=undefined) {
  const dir=mkdtempSync(join(tmpdir(),'cross-review-contract-'));
  try {
    const output=join(dir,'output'), log=join(dir,'log'), summary=join(dir,'summary');
    for(const path of [output,log,summary]) writeFileSync(path,'');
    const gh=join(dir,'gh');
    writeFileSync(gh,`#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "$FAKE_LOG"
[ "$1" = api ]; shift
if [ "$1" = --method ]; then shift 2; fi
case "$1" in
  repos/owner/game/pulls/7) printf '%s\\n' "$FAKE_PR" ;;
  repos/owner/game/pulls) printf '%s\\n' "$FAKE_MATCHES" ;;
  repos/owner/game/statuses/*) printf '{}\\n' ;;
  repos/owner/game/pulls/7/commits*) printf '%s\\n' '[{"commit":{"author":{"email":"codex@openai.com","name":"Codex"},"committer":{"email":"codex@openai.com","name":"Codex"},"message":"work"}}]' ;;
  repos/owner/game/pulls/7/files*) printf 'src/file.swift\\n' ;;
  repos/owner/game/issues/7/comments*) printf '0\\n' ;;
  *) printf 'Unexpected gh call: %s\\n' "$*" >&2; exit 1 ;;
esac\n`);
    chmodSync(gh,0o755);
    const r=spawnSync('bash',['-c',script],{cwd,encoding:'utf8',env:{...process.env,PATH:`${dir}:${process.env.PATH}`,GITHUB_OUTPUT:output,GITHUB_STEP_SUMMARY:summary,FAKE_LOG:log,FAKE_PR:JSON.stringify(current),FAKE_MATCHES:JSON.stringify(matches),REPO,EVENT_NAME:'workflow_run',EVENT_PR:'7',EVENT_HEAD_SHA:HEAD,RUN_EVENT:'pull_request',RUN_CONCLUSION:'success',RUN_PATH:'.github/workflows/cross-review-trigger.yml',RUN_HEAD_REPO:REPO,RUN_HEAD_OWNER:'owner',RUN_HEAD_BRANCH:'codex/task',DEFAULT_REVIEWER:'claude',HAS_CLAUDE_KEY:'true',HAS_LEGACY_API_KEY:'false',SUBSCRIPTION_CONFIRMED:'true',RUN_URL:'https://github.com/owner/game/actions/runs/1',...override}});
    return {status:r.status,stderr:r.stderr,stdout:r.stdout,output:readFileSync(output,'utf8'),log:readFileSync(log,'utf8')};
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
test('valid exact ready same-repo trigger plans subscription review',()=>{
  const r=run(plan); assert.equal(r.status,0,r.stderr); assert.ok(r.output.includes(`head_sha=${HEAD}`)); assert.ok(r.output.includes(`base_sha=${BASE}`));assert.match(r.output,/is_draft=false/);assert.match(r.output,/subscription_blocked=false/);assert.match(r.output,/reviewers=claude/); assert.match(r.log,/statuses/);
});
test('wrong trigger, malformed head and wrong PR identity never set pending statuses',()=>{
  for(const env of [{RUN_EVENT:'push'},{RUN_CONCLUSION:'failure'},{RUN_PATH:'.github/workflows/other.yml'},{EVENT_HEAD_SHA:'bad'},{EVENT_PR:'7/commits'},{RUN_HEAD_BRANCH:'other'}]){
    const r=run(plan,env); assert.notEqual(r.status,0); assert.doesNotMatch(r.log,/statuses/);
  }
  for(const current of [fixture({head:'c'.repeat(40)}),fixture({state:'closed'}),fixture({headRepo:'other/game'})]){
    const r=run(plan,{},current);assert.notEqual(r.status,0);assert.doesNotMatch(r.log,/statuses/);
  }
});
test('fallback requires a single exact PR, including across pages',()=>{
  const ok=run(plan,{EVENT_PR:''});assert.equal(ok.status,0,ok.stderr);assert.match(ok.output,/pr=7/);
  const ambiguous=run(plan,{EVENT_PR:''},fixture(),[fixture(),fixture()]);assert.notEqual(ambiguous.status,0);assert.doesNotMatch(ambiguous.log,/statuses/);
});
test('draft and quota gates stay distinct; legacy API never authorizes a model',()=>{
  const draft=run(plan,{},fixture({draft:true}));assert.equal(draft.status,0);assert.match(draft.output,/is_draft=true/);
  const legacy=run(plan,{HAS_CLAUDE_KEY:'false',HAS_LEGACY_API_KEY:'true'});assert.equal(legacy.status,0);assert.match(legacy.output,/missing=CLAUDE_CODE_OAUTH_TOKEN/);assert.match(legacy.output,/paid_disabled=true/);
  const unknown=run(plan,{SUBSCRIPTION_CONFIRMED:'false'});assert.equal(unknown.status,0);assert.match(unknown.output,/subscription_blocked=true/);
  assert.match(workflow,/needs\.plan\.outputs\.is_draft == 'false' && needs\.plan\.outputs\.subscription_blocked == 'false'/);
  assert.doesNotMatch(workflow,/^\s*anthropic_api_key:/m);
});
test('verdict reports pending draft or errors for payment risk, never a pass',()=>{
  const env={PR:'7',HEAD_SHA:HEAD,BASE_SHA:BASE,PLAN_RESULT:'success',REVIEW_RESULT:'skipped',SKIP:'false',REVIEWERS:'claude',IS_DRAFT:'false',PAID_DISABLED:'false',SUBSCRIPTION_BLOCKED:'false',MISSING:'',MODE:'normal'};
  const draft=run(verdict,{...env,IS_DRAFT:'true'},fixture({draft:true}));assert.equal(draft.status,0,draft.stderr);assert.match(draft.log,/state=pending/);assert.doesNotMatch(draft.log,/state=success/);
  for(const extra of [{PAID_DISABLED:'true',MISSING:'CLAUDE_CODE_OAUTH_TOKEN'},{SUBSCRIPTION_BLOCKED:'true'}]){
    const r=run(verdict,{...env,...extra});assert.notEqual(r.status,0);assert.match(r.log,/state=error/);assert.doesNotMatch(r.log,/state=success/);
  }
});
test('delayed draft verdict cannot overwrite a ready or changed PR status',()=>{
  const env={PR:'7',HEAD_SHA:HEAD,BASE_SHA:BASE,PLAN_RESULT:'success',REVIEW_RESULT:'skipped',SKIP:'false',REVIEWERS:'claude',IS_DRAFT:'true',PAID_DISABLED:'false',SUBSCRIPTION_BLOCKED:'false',MISSING:'',MODE:'normal'};
  for(const current of [fixture(),fixture({draft:true,head:'c'.repeat(40)}),fixture({draft:true,base:'c'.repeat(40)}),fixture({draft:true,state:'closed'})]){
    const r=run(verdict,env,current); assert.equal(r.status,0,r.stderr);assert.doesNotMatch(r.log,/statuses/);assert.match(r.stdout,/stale/);
  }
  assert.match(workflow,/subscription-extra-usage-disabled: \$\{\{ vars\.CLAUDE_SUBSCRIPTION_EXTRA_USAGE_DISABLED == 'true' \}\}/);
});
test('model step is behind exact parent and fresh PR checks; stale review verdict is refused',()=>{
  const brief=fullShell('review','verdict','Write the review brief');assert.match(brief,/git rev-parse HEAD\^1/);assert.match(brief,/git rev-parse HEAD\^2/);assert.match(brief,/rm -rf -- \.cross-review/);assert.match(brief,/\.base\.sha == \$base/);
  const env={PR:'7',HEAD_SHA:HEAD,BASE_SHA:BASE,PLAN_RESULT:'success',REVIEW_RESULT:'success',SKIP:'false',REVIEWERS:'claude',IS_DRAFT:'false',PAID_DISABLED:'false',SUBSCRIPTION_BLOCKED:'false',MISSING:'',MODE:'normal'};
  for(const current of [fixture({base:'c'.repeat(40)}),fixture({head:'c'.repeat(40)}),fixture({draft:true}),fixture({state:'closed'})]){
    for(const extra of [{},{REVIEW_RESULT:'failure'},{SUBSCRIPTION_BLOCKED:'true'}]){
      const r=run(verdict,{...env,...extra},current);assert.equal(r.status,0,r.stderr);assert.doesNotMatch(r.log,/statuses/);assert.match(r.stdout,/stale/);
    }
  }
});

test('real merge tree guard rejects changed parent before preparing brief; removes untrusted brief symlink',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cross-review-tree-'));
  try {
    const repo=join(dir,'repo');mkdirSync(repo);const outside=join(dir,'outside');mkdirSync(outside);writeFileSync(join(outside,'sentinel'),'untouched');
    const git=(...args)=>{const r=spawnSync('git',args,{cwd:repo,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
    git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');writeFileSync(join(repo,'base'),'base');git('add','.');git('commit','-m','base');const base=git('rev-parse','HEAD');git('checkout','-b','feature');writeFileSync(join(repo,'feature'),'feature');symlinkSync(outside,join(repo,'.cross-review'));git('add','.');git('commit','-m','feature');const head=git('rev-parse','HEAD');git('checkout','main');git('merge','--no-ff','feature','-m','merge');
    const brief=fullShell('review','verdict','Write the review brief');
    const env={PR:'7',MODE:'adversarial',EXPECTED_HEAD:head,EXPECTED_BASE:base};
    const stale=run(brief,{...env,EXPECTED_HEAD:'c'.repeat(40)},fixture({head,base}),[],repo);assert.notEqual(stale.status,0);assert.match(stale.stdout,/merge ref changed/);assert.ok(lstatSync(join(repo,'.cross-review')).isSymbolicLink());
    const ok=run(brief,env,fixture({head,base}),[],repo);assert.equal(ok.status,0,ok.stderr);assert.ok(lstatSync(join(repo,'.cross-review')).isDirectory());assert.equal(readFileSync(join(outside,'sentinel'),'utf8'),'untouched');assert.match(readFileSync(join(repo,'.cross-review','diff.patch'),'utf8'),/feature/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
