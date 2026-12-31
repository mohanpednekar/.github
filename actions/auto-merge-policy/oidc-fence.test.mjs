import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const source=readFileSync(new URL('../../.github/workflows/auto-merge-oidc.yml',import.meta.url),'utf8');
test('dormant reusable only mints in trusted default-branch workflow_run',()=>{
  assert.match(source,/app-enabled:\n[\s\S]*?type: boolean\n\s+default: false/);
  assert.match(source,/execute:\n[\s\S]*?type: boolean\n\s+default: false/);
  assert.match(source,/inputs.app-enabled && github.event_name == 'workflow_run' &&\n\s+github.event.action == 'completed'/);
  assert.match(source,/github.ref == format\('refs\/heads\/\{0\}', github.event.repository.default_branch\)/);
  assert.ok(source.includes("github.workflow_ref == format('{0}/.github/workflows/auto-merge.yml@refs/heads/main', github.repository)"));
  assert.match(source,/github.event.repository.full_name == github.repository/);
  assert.match(source,/github.event.workflow_run.head_repository.full_name == github.repository/);
  assert.doesNotMatch(source,/secrets\.|private-key:|actions\/checkout@|pull_request_target:/);
  assert.match(source,/id-token: write/);
  assert.match(source,/actions\/create-github-app-token@acaece7d8da19e4b5d04e168913c70a76932682e/);
  assert.match(source,/owner: \$\{\{ github.repository_owner \}\}\n\s+repositories: \$\{\{ github.event.repository.name \}\}\n\s+permission-actions: read\n\s+permission-contents: write\n\s+permission-pull-requests: write\n\s+skip-token-revoke: false/);
  assert.match(source,/GH_TOKEN: \$\{\{ steps.merge-app.outputs.token \}\}/);
});
test('direct exact-head merge, never persistent auto arm or admin override',()=>{
  assert.doesNotMatch(source,/--auto|--admin|--disable-auto/);
  assert.match(source,/if os.environ\['EXECUTE'\]!='true'/);
  assert.match(source,/'--method','PUT','-f','sha='\+sha,'-f','merge_method='\+method/);
  const tests=spawnSync('python3',[new URL('./test_oidc_policy.py',import.meta.url).pathname],{encoding:'utf8'});
  assert.equal(tests.status,0,tests.stdout+tests.stderr);
});
