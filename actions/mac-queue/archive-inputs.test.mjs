import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { observeArchiveSource } from './archive-inputs.mjs';

const TENS = 'mohanpednekar/tens', SUTARK = 'mohanpednekar/sutark';
function withTree(run) {
  const cwd = mkdtempSync(join(tmpdir(), 'archive-source-test-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trimEnd();
  const put = (name, text) => {
    const path = join(cwd, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  try {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    const snapshot = () => {
      git('add', '-A');
      const sha = git('write-tree');
      const tree = git('ls-tree', '-r', '-t', '-z', sha).split('\0').filter(Boolean).map(line => {
        const [info, path] = line.split('\t');
        const [mode, type, sha] = info.split(' ');
        return { path, mode, type, sha };
      });
      return { sha, truncated: false, tree };
    };
    run({ cwd, git, put, snapshot });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
const observe = (repo, response, expectedTreeSha = response.sha) =>
  observeArchiveSource({ repo, expectedTreeSha, response });

test('real Git tree proof includes every entry, ignores ordering, and is advisory only', () => withTree(({put,snapshot}) => {
  put('ios/a', 'source'); put('ios/a-dir/file', 'x'); put('ios/a-dir-sibling', 'y');
  put('z/é.json', 'unicode'); put('README.md', 'first');
  const one = snapshot(), result = observe(TENS, one);
  assert.equal(result.treeSha, one.sha);
  assert.equal(result.advisoryOnly, true);
  assert.equal(result.kind, 'archive-source-observation-v1');
  assert.equal(result.includedCount, 4);
  assert.deepEqual(result.excludedPaths, ['README.md']);
  assert.match(result.sourceFingerprint, /^[a-f0-9]{64}$/);
  assert.deepEqual(observe(TENS, {...one, tree: [...one.tree].reverse()}), result);
  assert.notEqual(observe(SUTARK, one).sourceFingerprint, result.sourceFingerprint);
  assert.ok(!('skip' in result) && !('eligible' in result) && !('receipt' in result));
}));

test('exact historical source-only changes are observations, never fake archive receipts', () => withTree(({put,snapshot}) => {
  put('ios/Sutark/source.swift', 'real');
  put('AGENTS.md','a'); put('CLAUDE.md','a'); put('.github/copilot-instructions.md','a');
  put('.github/workflows/native-tests.yml','a');
  put('.github/workflows/native-validation.yml','a');
  put('README.md','a'); put('tools/native-queue.test.mjs','a');
  const before = snapshot();
  for (const path of ['AGENTS.md','CLAUDE.md','.github/copilot-instructions.md']) put(path,'b');
  const afterTens = snapshot();
  assert.notEqual(before.sha, afterTens.sha);
  assert.equal(observe(TENS,before).sourceFingerprint,observe(TENS,afterTens).sourceFingerprint);
  for (const path of ['.github/workflows/native-tests.yml','.github/workflows/native-validation.yml',
    'README.md','tools/native-queue.test.mjs']) put(path,'b');
  const afterSutark = snapshot();
  const a = observe(SUTARK,afterTens), b = observe(SUTARK,afterSutark);
  assert.notEqual(a.treeSha,b.treeSha);
  assert.equal(a.sourceFingerprint,b.sourceFingerprint);
  assert.equal(b.advisoryOnly,true);
}));

test('unknown, embedded docs, source, tests, config, assets and dependency changes all affect candidate digest', () => withTree(({put,snapshot}) => {
  const tensPaths = ['CHANGELOG.md','docs/store-drafts/premiere/player-release-notes.txt',
    'public/privacy.html','src/foo.test.js','src/watch/host.js','src/App.jsx','index.html',
    'vite.config.js','viteConfigFactory.js','package.json','yarn.lock','release-features.json',
    'capacitor.config.js','Gemfile.lock','fastlane/Fastfile','scripts/build-watch-engine.mjs',
    'ios/App/App.xcodeproj/project.pbxproj','ios/App/App/iCloudBackup.entitlements',
    'ios/App/CapApp-SPM/Package.swift','ios/App/TensWatch/Assets.xcassets/test.png',
    '.github/workflows/store-release.yml','.github/actions/setup-node-yarn/action.yml',
    '.gitattributes','unknown/new-input'];
  const sutarkPaths = ['ios/project.yml','ios/Sutark/Resources/Assets.xcassets/asset.png',
    'ios/Sutark/DevMode/DevPanelView.swift','ios/SutarkWatch/ContentView.swift',
    'ios/SutarkWidgets/SutarkWidgets.entitlements','ios/CanonicalInternal.entitlements',
    'PuzzleCore/Package.swift','PuzzleCore/Package.resolved',
    'PuzzleCore/Sources/PuzzleCore/Resources/gamecenter.json','PuzzleCore/Tests/a.swift',
    '.github/workflows/testflight.yml','web/app.js','docs/unknown.md','unknown/new-input'];
  put('shared/file','initial');
  for (const [repo, paths] of [[TENS,tensPaths],[SUTARK,sutarkPaths]]) {
    for (const p of paths) {
      const before = observe(repo,snapshot()).sourceFingerprint;
      put(p,p === '.gitattributes' ? '* -text\n' : 'changed ' + repo);
      const after = observe(repo,snapshot()).sourceFingerprint;
      assert.notEqual(before,after,p);
    }
  }
}));

test('regular file deletion, rename and executable mode affect digest', () => withTree(({cwd,git,put,snapshot}) => {
  put('scripts/build.sh','hello');
  let a = observe(TENS,snapshot()).sourceFingerprint;
  git('update-index','--chmod=+x','scripts/build.sh');
  const sha = git('write-tree');
  const response = { sha, truncated:false, tree: git('ls-tree','-r','-t','-z',sha).split('\0').filter(Boolean).map(line=>{
    const [info,path]=line.split('\t'),[mode,type,sha]=info.split(' ');
    return {path,mode,type,sha};
  }) };
  assert.notEqual(observe(TENS,response).sourceFingerprint,a);
  git('mv','scripts/build.sh','scripts/build2.sh');
  let b = observe(TENS,snapshot()).sourceFingerprint;
  assert.notEqual(a,b);
  rmSync(join(cwd,'scripts/build2.sh'));
  assert.notEqual(observe(TENS,snapshot()).sourceFingerprint,b);
}));

test('partial, tampered, duplicate, malformed or unverified Git trees fail closed', () => withTree(({put,snapshot}) => {
  put('src/main.js','code'); put('README.md','docs'); const response=snapshot();
  assert.throws(()=>observe(TENS,{...response,truncated:true}));
  assert.throws(()=>observe(TENS,{...response,truncated:undefined}));
  // Even omitted *excluded* files must invalidate the complete-tree proof.
  assert.throws(()=>observe(TENS,{...response,tree:response.tree.filter(e=>e.path!=='README.md')}));
  assert.throws(()=>observe(TENS,{...response,tree:response.tree.filter(e=>e.path!=='src')}));
  assert.throws(()=>observe(TENS,{...response,tree:[...response.tree,response.tree[0]]}));
  assert.throws(()=>observe(TENS,{...response,tree:response.tree.map(e=>e.path==='src/main.js'?{...e,sha:'0'.repeat(40)}:e)}));
  assert.throws(()=>observe(TENS,{...response,tree:response.tree.map(e=>e.path==='src/main.js'?{...e,path:'src/../main.js'}:e)}));
  assert.throws(()=>observe(TENS,{...response,tree:response.tree.map(e=>e.path==='README.md'?{...e,mode:'160000',type:'commit'}:e)}));
  assert.throws(()=>observe(TENS,response,'0'.repeat(40)));
  assert.throws(()=>observe('other/repo',response));
}));

test('actual Git symlink, including one in an excluded path, is never silently elided', () => withTree(({cwd,put,snapshot}) => {
  put('source','real');
  symlinkSync('source',join(cwd,'README.md'));
  assert.throws(()=>observe(TENS,snapshot()),/Unsupported source tree entry/);
}));
