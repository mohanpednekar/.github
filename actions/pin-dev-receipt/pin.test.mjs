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
