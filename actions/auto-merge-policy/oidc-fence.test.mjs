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
test('compatibility probe never reaches merge job and mints only narrowed read token',()=>{
  const [regular,probe]=source.split('\n  compatibility-probe:\n');
  assert.ok(probe);
  assert.match(regular,/inputs\.compatibility-probe == false && inputs\.probe-pr == '' &&\n\s+inputs\.probe-head-sha == '' && inputs\.probe-ci-run-id == ''/);
  assert.match(probe,/inputs\.compatibility-probe && inputs\.execute == false/);
  assert.match(probe,/permission-actions: read\n\s+permission-contents: read\n\s+permission-pull-requests: read\n\s+skip-token-revoke: false/);
  assert.match(probe,/test "\$EXECUTE" = false/);
  assert.match(probe,/'--method','GET',endpoint/);
  assert.doesNotMatch(probe,/permission-\S+: write|\/merge['"]|'PUT'|'PATCH'|'DELETE'|mutation\(|actions\/checkout/);
  const tests=spawnSync('python3',[new URL('./test_read_probe.py',import.meta.url).pathname],{encoding:'utf8'});
  assert.equal(tests.status,0,tests.stdout+tests.stderr);
});

test('regular policy requires explicit owner branch and distinct independent review',()=>{
  for (const input of ['owner-branches','independent-reviewer-login','independent-reviewer-node-id','allowed-source-paths']) {
    assert.match(source,new RegExp(input+":\\n[\\s\\S]*?default: ''"));
  }
  const regular=source.split('\n  compatibility-probe:\n')[0];
  assert.match(regular,/verify_owner_branch\(pr\['head'\]\['ref'\],owner_branches\)/);
  assert.match(regular,/verify_independent_review\(comments,sha,pr\['user'\],reviewer_login,reviewer_node_id\)/);
  assert.match(regular,/lastEditedAt body/);
  assert.match(regular,/verify_files\(pr,files,patterns,allowed_paths\)/);
});

test('workflow_call inputs are parsed as exact, correctly nested YAML mappings',()=>{
  const file=new URL('../../.github/workflows/auto-merge-oidc.yml',import.meta.url).pathname;
  // The local fixture has PyYAML; the repository CI already uses Ruby/Psych.
  // Only an unavailable parser triggers the fallback, never a parse error.
  let parsed=spawnSync('python3',['-c','import json, sys, yaml; doc=yaml.safe_load(open(sys.argv[1])); print(json.dumps(doc.get("on",doc.get(True))))',file],{encoding:'utf8'});
  if (parsed.status!==0 && /No module named ['"]yaml['"]/.test(parsed.stderr||'')) {
    parsed=spawnSync('ruby',['-ryaml','-rjson','-e','doc=YAML.load_file(ARGV[0]); puts JSON.generate(doc["on"] || doc[true])',file],{encoding:'utf8'});
  }
  assert.equal(parsed.status,0,parsed.stdout+(parsed.stderr||'')+String(parsed.error||''));
  const workflowCall=JSON.parse(parsed.stdout).workflow_call;
  const expected={
    authors:['string',''], 'merge-method':['string','squash'],'hold-label':['string','hold'],
    'owner-branches':['string',''],'independent-reviewer-login':['string',''],
    'independent-reviewer-node-id':['string',''],'exclude-branches':['string',''],
    'exclude-paths':['string',''],'allowed-source-paths':['string',''],'app-enabled':['boolean',false],execute:['boolean',false],
    'compatibility-probe':['boolean',false],'probe-pr':['string',''],
    'probe-head-sha':['string',''],'probe-ci-run-id':['string',''],'app-client-id':['string','']
  };
  assert.deepEqual(Object.keys(workflowCall),['inputs']);
  assert.deepEqual(Object.keys(workflowCall.inputs).sort(),Object.keys(expected).sort());
  for (const [name,[type,defaultValue]] of Object.entries(expected)) {
    const input=workflowCall.inputs[name];
    assert.deepEqual(Object.keys(input).sort(),['default','description','type']);
    assert.equal(typeof input.description,'string');
    assert.equal(input.type,type);
    assert.equal(input.default,defaultValue);
  }
});
