import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {accountScope,encodeReceipt,decodeReceipt,readSingleReceiptZip,verifyReceiptArtifact,verifyDistributionLink} from './dev-upload-proof.mjs';
const now=1_800_000_000_000;
const key={
 repository:'Mohan-Pednekar-Studio/panchatarka',repositoryId:1516889559,workflowId:473535141,
 queueId:'12345678-1111-2222-3333-444444444444',runId:100,runAttempt:1,sha:'a'.repeat(40),
 bundleId:'com.example.test',group:'Example Dev',accountScope:accountScope({teamId:'AB12CD34EF',appId:'12345',groupId:'11111111-2222-3333-4444-555555555555'}),internalOnly:true,
};
const payload={schemaVersion:1,...key,version:'1.2.3',build:'123',uploadConfirmed:true};
const sha=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
function crc32(bytes){let n=0xffffffff;for(const x of bytes){n^=x;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)}return(n^0xffffffff)>>>0;}
const file=kind=>kind==='upload'?'dev-upload-handoff-v1.json':'dev-distribution-receipt-v2.json';
const artifact=kind=>kind==='upload'?'dev-upload-handoff-v1':'dev-distribution-receipt-v2';
function zip(body,kind='upload',{method=8,descriptor=false,name=file(kind),extra=Buffer.alloc(0),tail=Buffer.alloc(0)}={}) {
 const n=Buffer.from(name), raw=method===0?body:deflateRawSync(body), compressed=Buffer.concat([raw,tail]),crc=crc32(body);
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);
 local.writeUInt16LE(descriptor?8:0,6);local.writeUInt16LE(method,8);
 if(!descriptor) {local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(body.length,22);}
 local.writeUInt16LE(n.length,26);local.writeUInt16LE(extra.length,28);
 const d=descriptor?Buffer.alloc(16):Buffer.alloc(0);
 if(descriptor){d.writeUInt32LE(0x08074b50,0);d.writeUInt32LE(crc,4);d.writeUInt32LE(compressed.length,8);d.writeUInt32LE(body.length,12);}
 const l=Buffer.concat([local,n,extra,compressed,d]);
 const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);
 central.writeUInt16LE(descriptor?8:0,8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);
 central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(body.length,24);central.writeUInt16LE(n.length,28);
 central.writeUInt16LE(extra.length,30);
 const c=Buffer.concat([central,n,extra]), e=Buffer.alloc(22);
 e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(c.length,12);e.writeUInt32LE(l.length,16);
 return Buffer.concat([l,c,e]);
}
const body=encodeReceipt('upload',payload);
const metadata=(kind,bytes,id=7)=>({
 total_count:1,artifacts:[{id,name:artifact(kind),expired:false,digest:sha(bytes),size_in_bytes:bytes.length,
 expires_at:new Date(now+86400000).toISOString(),workflow_run:{id:key.runId,head_sha:key.sha,head_branch:'main',repository_id:key.repositoryId,head_repository_id:key.repositoryId}}]
});
const good=zip(body);
const upload=()=>verifyReceiptArtifact('upload',metadata('upload',good),good,key,now);
function distribution(up,changes={}) {
 const {uploadConfirmed,...rest}=payload;
 const data={...rest,schemaVersion:2,groupConfirmed:true,handoffArtifactId:up.artifactId,handoffArchiveDigest:up.archiveDigest,...changes};
 const bytes=zip(encodeReceipt('distribution',data),'distribution');
 return verifyReceiptArtifact('distribution',metadata('distribution',bytes,8),bytes,key,now);
}
test('canonical receipt roundtrip and exact immutable identity',()=>{
 assert.deepEqual(decodeReceipt('upload',body,key),payload);
 for(const changes of [{repository:'Mohan-Pednekar-Studio/puzzall',repositoryId:1504612837},{runId:101},{runAttempt:2},{sha:'b'.repeat(40)},{group:'Other Dev'},{accountScope:'sha256:'+'b'.repeat(64)}])
   assert.throws(()=>decodeReceipt('upload',body,{...key,...changes}));
 for(const x of [Buffer.from(body.toString().replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1')),Buffer.concat([body,Buffer.from('{}')]),Buffer.from(body.toString().replace('"build":"123"','"build":123')),Buffer.from(body.toString().replace('"version":"1.2.3"','"version":"1.2.3","solution":true')),Buffer.from([0xff])])
   assert.throws(()=>decodeReceipt('upload',x,key));
});
test('opaque Apple scope binds exact app and group, validates shapes',()=>{
 const scope=accountScope({teamId:'AB12CD34EF',appId:'12345',groupId:'11111111-2222-3333-4444-555555555555'});
 assert.equal(scope,key.accountScope);
 assert.notEqual(scope,accountScope({teamId:'AB12CD34EF',appId:'12346',groupId:'11111111-2222-3333-4444-555555555555'}));
 assert.notEqual(scope,accountScope({teamId:'AB12CD34EF',appId:'12345',groupId:'11111111-2222-3333-4444-555555555556'}));
 assert.throws(()=>accountScope({teamId:'BAD',appId:'12345',groupId:'11111111-2222-3333-4444-555555555555'}));
});
test('strict single-file stored/deflated ZIP, including descriptor and bounded timestamp extra',()=>{
 for(const method of [0,8])for(const descriptor of [false,true]) assert.deepEqual(readSingleReceiptZip('upload',zip(body,'upload',{method,descriptor})),body);
 const extra=Buffer.from([0x55,0x54,0x01,0x00,0]);assert.deepEqual(readSingleReceiptZip('upload',zip(body,'upload',{extra})),body);
});
test('reject path aliases, extra archive bytes, CRC mismatch, zip64, oversized, hidden compressed data',()=>{
 const badCRC=Buffer.from(good);badCRC[14]^=1;
 const duplicate=Buffer.from(good);duplicate.writeUInt16LE(2,duplicate.length-22+10);
 for(const bytes of [zip(body,'upload',{name:'../dev-upload-handoff-v1.json'}),zip(body,'upload',{name:'x/dev-upload-handoff-v1.json'}),Buffer.concat([good,good]),duplicate,badCRC,zip(body,'upload',{extra:Buffer.from([1,0,0,0])}),zip(Buffer.alloc(4097)),zip(body,'upload',{tail:Buffer.from('hidden')}),Buffer.alloc(65537)])
   assert.throws(()=>readSingleReceiptZip('upload',bytes));
});
test('reject artifact metadata ambiguity, expiry, wrong run/repo/sha, byte hash and size',()=>{
 assert.equal(upload().body.build,'123');
 for(const change of [
   m=>m.total_count=2,m=>{m.artifacts.push({...m.artifacts[0],id:8});m.total_count=2},
   m=>m.artifacts[0].expired=true,m=>m.artifacts[0].expires_at=new Date(now-1).toISOString(),
   m=>m.artifacts[0].workflow_run.id=101,m=>m.artifacts[0].workflow_run.repository_id=1504612837,
   m=>m.artifacts[0].workflow_run.head_repository_id=1504612837,m=>m.artifacts[0].workflow_run.head_sha='b'.repeat(40),
   m=>m.artifacts[0].digest='sha256:'+'b'.repeat(64),m=>m.artifacts[0].size_in_bytes++,
 ]) {const m=metadata('upload',good);change(m);assert.throws(()=>verifyReceiptArtifact('upload',m,good,key,now));}
 const changed=Buffer.from(good);changed[31]^=1;assert.throws(()=>verifyReceiptArtifact('upload',metadata('upload',good),changed,key,now));
});
test('final distribution must link exact verified handoff ID/digest plus app/build identity',()=>{
 const u=upload(),d=distribution(u);assert.equal(verifyDistributionLink(u,d),true);
 for(const change of [{build:'124'},{version:'1.2.4'},{handoffArtifactId:99},{handoffArchiveDigest:'sha256:'+'b'.repeat(64)}])
   assert.throws(()=>verifyDistributionLink(u,distribution(u,change)));
 assert.throws(()=>verifyDistributionLink({...u},d));assert.throws(()=>verifyDistributionLink(u,{...d}));
 assert.throws(()=>verifyDistributionLink(u,structuredClone(d)));
});
test('reject ZIP alternate-name extras and duplicate or malformed timestamp extras',()=>{
 const timestamp=Buffer.from([0x55,0x54,0x05,0x00,1,0,0,0,0]);
 const alias=Buffer.from([0x75,0x70,1,0,0]); // Info-ZIP Unicode Path extra field (unsupported)
 const invalidTimestamp=Buffer.from([0x55,0x54,0x01,0x00,1]); // claims mtime but absent
 assert.deepEqual(readSingleReceiptZip('upload',zip(body,'upload',{extra:timestamp})),body);
 for(const extra of [alias,Buffer.concat([timestamp,timestamp]),invalidTimestamp,Buffer.from([0x55,0x54,1,0,0x80])])
   assert.throws(()=>readSingleReceiptZip('upload',zip(body,'upload',{extra})));
});
test('reject ambiguous provider artifact IDs and noncanonical expiry',()=>{
 const duplicate=metadata('upload',good);
 duplicate.artifacts.push({...duplicate.artifacts[0],name:'other-artifact'});duplicate.total_count=2;
 assert.throws(()=>verifyReceiptArtifact('upload',duplicate,good,key,now));
 const malformed=metadata('upload',good);
 malformed.artifacts.push({...malformed.artifacts[0],name:'other-artifact',id:null});malformed.total_count=2;
 assert.throws(()=>verifyReceiptArtifact('upload',malformed,good,key,now));
 for(const expiry of ['2099-01-01','2099-01-01T00:00:00+00:00','2099-02-30T00:00:00Z']) {
   const m=metadata('upload',good);m.artifacts[0].expires_at=expiry;
   assert.throws(()=>verifyReceiptArtifact('upload',m,good,key,now));
 }
 const seconds=metadata('upload',good);seconds.artifacts[0].expires_at=seconds.artifacts[0].expires_at.replace('.000Z','Z');
 assert.equal(verifyReceiptArtifact('upload',seconds,good,key,now).artifactId,7);
});
