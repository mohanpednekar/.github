import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const pin=join(dirname(fileURLToPath(import.meta.url)),'pin.sh');
const sha='a'.repeat(40), repo='owner/app';
function verify({wrong=false,missing=false,ambiguous=false,validated=false,older=false}={}) {
  const dir=mkdtempSync(join(tmpdir(),'pin-receipt-'));
  const output=join(dir,'out');
  const mock=join(dir,'gh');
  const receipt={repo,sha:wrong?'b'.repeat(40):sha,run_id:'4',version:'0.1.0',build:'91'};
  const lines=[
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'case "$*" in',
    '*workflows/dev.yml/runs*) cat <<\'RUNS\'', JSON.stringify({workflow_runs:[5,4].map(id=>({id,head_sha:sha,head_branch:'main',event:'workflow_dispatch',head_repository:{full_name:repo},display_title:'macq:test'}))}), 'RUNS',';;',
    '*workflows/daily.yml/runs*) cat <<\'RUNS\'', JSON.stringify({workflow_runs:[{id:3,head_sha:sha,head_branch:'main',event:'workflow_dispatch',head_repository:{full_name:repo},display_title:'macq:valid'}]}),'RUNS',';;',
    '*runs/3/artifacts*) echo 1;;',
    '"run download 3 "*) cat > "${@: -1}/validated-dev-receipt.json" <<\'JSON\'', JSON.stringify({...receipt,build:older?'90':'91',validation_run_id:'3'}),'JSON',';;',
    '*runs/5/artifacts*) echo 0;;',
    '*runs/4/artifacts*) echo '+(missing?0:ambiguous?2:1)+';;',
    '"run download 4 "*) cat > "${@: -1}/dev-receipt.json" <<\'JSON\'',
    JSON.stringify(receipt),'JSON',';;',
    '*) echo "Unexpected mock call: $*" >&2;exit 5;;','esac',''];
  writeFileSync(mock,lines.join('\n'),{mode:0o700});
  writeFileSync(output,'');
  try {
    execFileSync('bash',[pin],{env:{...process.env,PATH:dir+':'+process.env.PATH,WORKFLOW:'dev.yml',VALIDATION_WORKFLOW:validated?'daily.yml':'',GITHUB_REPOSITORY:repo,GITHUB_OUTPUT:output},stdio:'pipe'});
    return readFileSync(output,'utf8');
  } finally {rmSync(dir,{recursive:true,force:true});}
}
test('pin skips latest successful workflow with no uploaded receipt',()=>{
  assert.equal(verify(),'sha='+sha+'\nversion=0.1.0\nbuild=91\nrun-id=4\n');
});
test('pin refuses mismatched or ambiguous receipt and skips missing upload',()=>{
  assert.throws(()=>verify({wrong:true}));
  assert.throws(()=>verify({ambiguous:true}));
  assert.equal(verify({missing:true}),'');
});

test('an already successfully promoted identical build needs no Mac; a different build still pins',()=>{
  assert.equal(verify({validated:true}),'');
  assert.match(verify({validated:true,older:true}),/build=91/);
});

test('exact recovery verifies artifact download bytes and provider run/attempt twice; mutation fails closed',()=>{
  const dir=mkdtempSync(join(tmpdir(),'pin-recovery-'));
  const output=join(dir,'out'), mock=join(dir,'gh'), canonical='Mohan-Pednekar-Studio/tens';
  const recoverySHA='a'.repeat(40), id=42, artifactId=51, attempt=2;
  const receipt={repo:canonical,sha:recoverySHA,run_id:String(id),version:'0.1.0',build:'324'};
  writeFileSync(join(dir,'dev-receipt.json'),JSON.stringify(receipt));
  execFileSync('zip',['-q','receipt.zip','dev-receipt.json'],{cwd:dir});
  const digest=execFileSync('sha256sum',[join(dir,'receipt.zip')],{encoding:'utf8'}).split(' ')[0];
  const created='2027-01-01T11:50:00Z';
  const token=[id,attempt,artifactId,digest,Date.parse(created)].join(':');
  const repository={full_name:canonical,id:342028987};
  const run={id,run_attempt:attempt,head_sha:recoverySHA,head_branch:'main',event:'workflow_dispatch',
    workflow_id:426982575,path:'.github/workflows/store-release.yml',repository,head_repository:repository,
    status:'completed',conclusion:'success',display_title:'macq:admitted',updated_at:'2027-01-01T12:00:00Z',run_started_at:'2027-01-01T11:40:00Z'};
  const artifact={id:artifactId,name:'dev-receipt',expired:false,digest:'sha256:'+digest,size_in_bytes:600,
    expires_at:'2099-01-01T00:00:00Z',created_at:created,workflow_run:{id,head_branch:'main',head_sha:recoverySHA}};
  const mockText=`#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *"/actions/runs/42/artifacts?"*) cat "$FIXTURE/meta.json";;
  *"/actions/runs/42/attempts/2") cat "$FIXTURE/attempt.json";;
  *"/actions/runs/42/attempts/1") cat "$FIXTURE/prior.json";;
  *"/actions/runs/42")
     n=0; [[ ! -f "$FIXTURE/read-count" ]] || n=$(cat "$FIXTURE/read-count")
     n=$((n+1)); echo "$n" > "$FIXTURE/read-count"
     if [[ "$MUTATE" == true && "$n" -ge 2 ]]; then jq '.run_attempt=3' "$FIXTURE/run.json"; else cat "$FIXTURE/run.json"; fi;;
  *"/actions/artifacts/51/zip") cat "$FIXTURE/receipt.zip";;
  *) exit 7;;
esac
`;
  writeFileSync(mock,mockText,{mode:0o700});
  const testCase=({runChange={},artifactChange={},attemptChange={},priorChange={},mutate=false,tokenOverride=token,zipCorrupt=false,duplicate=false,callerChange={}}={})=>{
    writeFileSync(join(dir,'run.json'),JSON.stringify({...run,...runChange}));
    writeFileSync(join(dir,'attempt.json'),JSON.stringify({...run,...attemptChange}));
    writeFileSync(join(dir,'prior.json'),JSON.stringify({...run,run_attempt:1,updated_at:'2027-01-01T11:35:00Z',...priorChange}));
    const rows=[{...artifact,...artifactChange}];if(duplicate)rows.push({...artifact,id:52});
    writeFileSync(join(dir,'meta.json'),JSON.stringify({total_count:rows.length,artifacts:rows}));
    writeFileSync(join(dir,'read-count'),'0');writeFileSync(output,'');
    if(zipCorrupt)writeFileSync(join(dir,'receipt.zip'),'not immutable archive');
    try {
      execFileSync('bash',[pin],{env:{...process.env,PATH:dir+':'+process.env.PATH,FIXTURE:dir,MUTATE:String(mutate),
        WORKFLOW:'store-release.yml',VALIDATION_WORKFLOW:'native-validation.yml',GITHUB_REPOSITORY:canonical,GITHUB_REPOSITORY_ID:'342028987',
        GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ID:'99',GITHUB_RUN_ATTEMPT:'1',
        GITHUB_WORKFLOW_REF:canonical+'/.github/workflows/native-validation.yml@refs/heads/main',
        GITHUB_SHA:recoverySHA,RECOVERY_DEV_RECEIPT:tokenOverride,
        RECOVERY_EXPECTED_SHA:recoverySHA,GITHUB_OUTPUT:output,...callerChange},stdio:'pipe'});
      return readFileSync(output,'utf8');
    } catch {assert.equal(readFileSync(output,'utf8'),'');return null;}
  };
  try {
    assert.equal(testCase(),'sha='+recoverySHA+'\nversion=0.1.0\nbuild=324\nrun-id=42\nrecovery-dev-receipt='+token+'\n');
    for(const opts of [{runChange:{run_attempt:1}},{runChange:{status:'in_progress'}},{runChange:{workflow_id:1}},
      {artifactChange:{id:52}},{artifactChange:{digest:'sha256:'+ 'b'.repeat(64)}},
      {artifactChange:{expired:true}},{duplicate:true},{mutate:true},{tokenOverride:'42:2:51:wrong'},
      {artifactChange:{created_at:null}},{artifactChange:{created_at:'2027-01-01T11:30:00Z'},
         tokenOverride:[id,attempt,artifactId,digest,Date.parse('2027-01-01T11:30:00Z')].join(':')},
       {artifactChange:{created_at:'2027-01-01T12:01:00Z'},
         tokenOverride:[id,attempt,artifactId,digest,Date.parse('2027-01-01T12:01:00Z')].join(':')},
       {attemptChange:{run_started_at:null}},{priorChange:{updated_at:'2027-01-01T11:40:00Z'}},
       {callerChange:{GITHUB_REPOSITORY_ID:'1'}},{callerChange:{GITHUB_REPOSITORY:'mohanpednekar/tens'}},
      {callerChange:{GITHUB_EVENT_NAME:'pull_request'}},{callerChange:{GITHUB_REF:'refs/heads/branch'}},
      {callerChange:{GITHUB_WORKFLOW_REF:canonical+'/.github/workflows/diagnostic.yml@refs/heads/main'}},
      {callerChange:{WORKFLOW:'other.yml'}},{callerChange:{VALIDATION_WORKFLOW:'other.yml'}},
      {callerChange:{GITHUB_SHA:'b'.repeat(40)}},{callerChange:{GITHUB_RUN_ID:''}},{callerChange:{GITHUB_RUN_ATTEMPT:'0'}},{zipCorrupt:true}]) assert.equal(testCase(opts),null,JSON.stringify(opts));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
