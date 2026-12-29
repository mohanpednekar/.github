import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const source=readFileSync(new URL('../../.github/workflows/auto-merge.yml',import.meta.url),'utf8');
const rule=source.split('\n').find(l=>l.includes('case "$branch" in codex/*|dot/*)'))?.trim();
assert.ok(rule,'the actual shared workflow must retain the mandatory agent branch fence');
function reason(branch){
  const r=spawnSync('bash',['-c',`reason=""\n${rule}\nprintf '%s' "$reason"`],{env:{...process.env,branch},encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);return r.stdout;
}
test('agent branches cannot be armed even if all caller CI checks passed',()=>{
  for(const branch of ['codex/foo','codex/nested/foo','dot/foo','dot/nested/foo'])assert.equal(reason(branch),'agent branch requires explicit reviewed merge');
  for(const branch of ['feature/human','codex-notes','dotfile-fix','renovate/update'])assert.equal(reason(branch),'');
  assert.ok(source.indexOf(rule)<source.indexOf('if [ -n "$reason" ]; then\n              if [ "$armed" = true ]'),'the existing disarm/leave-alone branch must consume the mandatory fence');
  assert.ok(source.indexOf(rule)<source.indexOf('gh pr merge "$n" --repo "$REPO" --auto'),'agent fence must precede arming');
});
