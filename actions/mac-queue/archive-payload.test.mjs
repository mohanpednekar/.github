import {test} from 'node:test';
import assert from 'node:assert/strict';
import {equivalentArchivePaths,parsePinnedDevReceipt} from './archive-payload.mjs';
const oid=n=>String(n).repeat(40);
function tree(path,sha=oid(1),mode='100644',type='blob'){
 const parts=path.split('/'), nodes=[];
 for(let i=1;i<parts.length;i++) nodes.push({path:parts.slice(0,i).join('/'),sha:oid(4),mode:'040000',type:'tree'});
 return {sha:oid(3),truncated:false,tree:[...nodes,{path,sha,mode,type}]};
}
const tens=(a,b)=>equivalentArchivePaths('mohanpednekar/tens','store-release.yml',a,b);
const logs=(a,b)=>equivalentArchivePaths('mohanpednekar/logiverse','testflight.yml',a,b);
test('only reviewed documentation, generated graph and Linux tooling files qualify',()=>{
 for(const path of ['README.md','AGENTS.md','src/CLAUDE.md','graphify-out/graph.json','e2e/nav.e2e.js','scripts/foo.test.mjs'])
  assert.deepEqual(tens(tree(path),tree(path,oid(2))),[path]);
 for(const path of ['README.md','HAPTICS.md','tools/site.test.mjs'])
  assert.deepEqual(logs(tree(path),tree(path,oid(2))),[path]);
 for(const path of ['CHANGELOG.md','src/App.jsx','src/foo.test.js','ios/TensTests/Test.swift','docs/store-drafts/description.md','graphify-out/new.js','package-lock.json','.github/workflows/store-release.yml'])
  assert.equal(tens(tree(path),tree(path,oid(2))),null,path);
 for(const path of ['PuzzleCore/Tests/Foo.swift','ios/PuzzleUniverseUITests/Tour.swift','web/app.js','tools/build.mjs','project.yml'])
  assert.equal(logs(tree(path),tree(path,oid(2))),null,path);
});
test('ambiguity, unknown workflow, unsafe paths/types and incomplete evidence fail closed',()=>{
 const a=tree('README.md'), b=tree('README.md',oid(2));
 assert.deepEqual(tens(a,a),[]);
 assert.equal(tens(a,{...b,truncated:true}),null);
 assert.equal(tens(a,tree('README.md',oid(2),'100755')),null);
 assert.equal(tens(a,tree('README.md',oid(2),'120000')),null);
 assert.equal(tens(a,{...b,tree:[...b.tree,...b.tree]}),null);
 assert.equal(tens(a,tree('../README.md')),null);
 const nested=tree('graphify-out/graph.json');
 assert.equal(tens(nested,{...nested,tree:nested.tree.slice(1)}),null);
 assert.equal(equivalentArchivePaths('mohanpednekar/tens','other.yml',a,b),null);
 assert.equal(equivalentArchivePaths('other/tens','store-release.yml',a,b),null);
});
test('pin receipt must contain exactly four valid exact fields',()=>{
 const valid='sha='+oid(1)+'\nversion=1.0.0\nbuild=292\nrun-id=9\n';
 assert.deepEqual(parsePinnedDevReceipt(valid),{sha:oid(1),version:'1.0.0',build:'292',runId:'9'});
 for(const x of ['',valid+'sha='+oid(1),valid.replace('292','0'),valid.replace('9\n','x\n'),valid.replace('1.0.0','1')]) assert.equal(parsePinnedDevReceipt(x),null);
});
