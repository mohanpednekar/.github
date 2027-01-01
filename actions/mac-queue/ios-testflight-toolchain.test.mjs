import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const workflow=readFileSync(new URL('../../.github/workflows/ios-testflight.yml',import.meta.url),'utf8');
function step(name) {
  const lines=workflow.split('\n');
  const anchor=lines.findIndex(line=>line===('      - name: '+name));
  assert.ok(anchor>=0,'missing '+name);
  const run=lines.findIndex((line,i)=>i>anchor&&line==='        run: |');
  const next=lines.findIndex((line,i)=>i>anchor&&/^      - /.test(line));
  assert.ok(run>anchor&&(next<0||run<next),'missing run block for '+name);
  const body=[];
  for(let i=run+1;i<lines.length&&lines[i].startsWith('          ');i++) body.push(lines[i].slice(10));
  assert.ok(body.length);
  return body.join('\n')+'\n';
}
function execute(body,env) {
  return spawnSync('bash',['-s'],{input:body,env:{...process.env,...env},encoding:'utf8'});
}
test('shared archive defaults and pre-Mac plan require the approved Xcode 27 runner',()=>{
  assert.match(workflow,/runner:\n        description: Approved Xcode 27 runner label for the archive\n        type: string\n        default: xcode-27\n/);
  assert.match(workflow,/min-sdk:\n        description: Required iOS SDK major for the Xcode 27 archive\n        type: string\n        default: '27'\n/);
  assert.ok(workflow.indexOf('Require Xcode 27 archive policy before requesting a Mac')<workflow.indexOf('Pick the commit to ship'));
  assert.match(workflow,/plan:\n[\s\S]*?runs-on: ubuntu-latest/);
  assert.match(workflow,/upload:\n[\s\S]*?runs-on: \$\{\{ inputs.runner }}/);
  const policy=step('Require Xcode 27 archive policy before requesting a Mac');
  assert.equal(execute(policy,{RUNNER_LABEL:'xcode-27',MIN_SDK:'27'}).status,0);
  for(const [runner,sdk] of [['macos-latest','27'],['macos-15','27'],['xcode-28','27'],['xcode-27','26'],['xcode-27','28'],['xcode-27','27.1'],['','27']]){
    assert.notEqual(execute(policy,{RUNNER_LABEL:runner,MIN_SDK:sdk}).status,0);
  }
});
test('archive guard fails closed for an actual non-27 Xcode or iOS SDK',()=>{
  const guard=step('Verify upload SDK');
  const run=(xcode,sdk,min='27')=>execute(guard,{
    MIN_SDK:min,MOCK_XCODE:xcode,MOCK_SDK:sdk,
    'BASH_FUNC_xcodebuild%%':'() { [[ "$*" == "-version" ]] || return 7; printf "%s\\n" "$MOCK_XCODE"; }',
    'BASH_FUNC_xcrun%%':'() { [[ "$*" == "--sdk iphoneos --show-sdk-version" ]] || return 7; printf "%s\\n" "$MOCK_SDK"; }',
  }).status;
  for(const xcode of ['Xcode 27','Xcode 27.1\nBuild version 18B1','Xcode 27.3.1']) assert.equal(run(xcode,'27.1'),0);
  for(const xcode of ['Xcode 26.6','Xcode 28.0','Xcode 270.1','Xcode 27.beta','27.1','']) assert.notEqual(run(xcode,'27.1'),0);
  for(const sdk of ['26.6','28.0','270.0','27.beta','']) assert.notEqual(run('Xcode 27.1',sdk),0);
  for(const min of ['26','28','']) assert.notEqual(run('Xcode 27.1','27.1',min),0);
});
test('Apple TV rides the iOS Mac job, only for internal builds, and cannot fail the run',()=>{
  const tv=workflow.split('      - name: Archive and upload Apple TV\n')[1].split('\n      - name: ')[0];
  assert.match(tv,/if: steps\.transport\.outcome == 'success' && inputs\.tvos-scheme != '' && inputs\.internal-only && inputs\.nightly-group == ''\n/);
  // macOS ships bash 3.2, where an empty array is unbound under set -u.
  assert.match(tv,/\$\{signing_args\[@\]\+"\$\{signing_args\[@\]\}"\}/);
  assert.match(workflow,/timeout-minutes: \$\{\{ inputs\.tvos-scheme != '' && inputs\.internal-only && 155 \|\| 120 \}\}/);
  assert.match(tv,/continue-on-error: true\n\s+timeout-minutes: 30\n/);
  assert.match(tv,/build=\$\(\(100000 \+ IOS_BUILD_NUMBER\)\)/);
  const group=workflow.split('      - name: Add the Apple TV build to the internal dev group\n')[1].split('\n\n')[0];
  assert.match(group,/continue-on-error: true/);
});
