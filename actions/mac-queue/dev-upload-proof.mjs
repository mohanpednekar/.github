// Inactive design prerequisite only. No workflow imports this module.
// Verify an exact provider-owned artifact before any future lease transition.
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const names={
  upload:{artifact:'dev-upload-handoff-v1',file:'dev-upload-handoff-v1.json'},
  distribution:{artifact:'dev-distribution-receipt-v2',file:'dev-distribution-receipt-v2.json'},
};
const bound=65536, bodyBound=4096;
const verified=new WeakSet();
const int=n=>Number.isSafeInteger(n)&&n>0;
const sha=s=>typeof s==='string'&&/^[0-9a-f]{40}$/.test(s);
const digest=s=>typeof s==='string'&&/^sha256:[0-9a-f]{64}$/.test(s);
const dec=s=>typeof s==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(s);
const utcExpiry=s=>{
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s))return NaN;
  const ms=Date.parse(s);
  if(!Number.isFinite(ms))return NaN;
  const canonical=new Date(ms).toISOString();
  return s===canonical||s===canonical.replace('.000Z','Z')?ms:NaN;
};
const safeLabel=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!/[\u0000-\u001f\u007f]/.test(s);
const hash=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const eq=(a,b,fields)=>fields.every(k=>a?.[k]===b?.[k]);
const shape=(object,keys)=>object!==null&&typeof object==='object'&&!Array.isArray(object)&&
    Object.keys(object).length===keys.length&&keys.every(k=>Object.hasOwn(object,k));
const common=['schemaVersion','repository','repositoryId','workflowId','queueId','runId','runAttempt','sha','version','build','bundleId','group','accountScope','internalOnly'];
const identity=['repository','repositoryId','workflowId','queueId','runId','runAttempt','sha','bundleId','group','accountScope','internalOnly'];
const kindKeys=kind=>kind==='upload'?[...common,'uploadConfirmed']:[...common,'groupConfirmed','handoffArtifactId','handoffArchiveDigest'];
const assert=(v,message)=>{if(!v)throw new Error(message)};
const appRepos={
 'Mohan-Pednekar-Studio/panchatarka':1516889559,
 'Mohan-Pednekar-Studio/puzzall':1504612837,
};
function knownIdentity(o) {
  return Object.hasOwn(appRepos,o?.repository)&&appRepos[o.repository]===o.repositoryId&&
    int(o.workflowId)&&int(o.runId)&&int(o.runAttempt)&&sha(o.sha)&&
    typeof o.queueId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(o.queueId)&&
    typeof o.bundleId==='string'&&/^[a-zA-Z0-9.-]{3,128}$/.test(o.bundleId)&&safeLabel(o.group)&&
    digest(o.accountScope)&&o.internalOnly===true;
}
// Producer computes an opaque scope from its independently approved exact
// Apple team/app/group resource identifiers. No JWT, key, issuer or email.
export function accountScope({teamId,appId,groupId}) {
  assert(typeof teamId==='string'&&/^[A-Z0-9]{10}$/.test(teamId)&&dec(appId)&&appId!=='0'&&
    typeof groupId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(groupId),
    'Invalid approved Apple scope');
  return hash(Buffer.from(JSON.stringify([teamId,appId,groupId]),'utf8'));
}
export function encodeReceipt(kind,record) {
  assert(Object.hasOwn(names,kind),'Unknown receipt kind');
  assert(shape(record,kindKeys(kind))&&knownIdentity(record)&&
    record.schemaVersion===(kind==='upload'?1:2)&&typeof record.version==='string'&&
    /^\d+\.\d+\.\d+$/.test(record.version)&&dec(record.build)&&record.build!=='0'&&
    (kind==='upload'?record.uploadConfirmed===true:record.groupConfirmed===true&&
      int(record.handoffArtifactId)&&digest(record.handoffArchiveDigest)),'Malformed receipt');
  const ordered=Object.fromEntries(kindKeys(kind).map(k=>[k,record[k]]));
  const bytes=Buffer.from(JSON.stringify(ordered)+'\n','utf8');
  assert(bytes.length<=bodyBound,'Receipt too large');return bytes;
}
export function decodeReceipt(kind,bytes,expected) {
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=bodyBound&&knownIdentity(expected),'Invalid receipt boundary');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const record=JSON.parse(text);
  // Exact bytes reject duplicate or unknown fields, whitespace alternatives,
  // trailing data and numeric/string coercion.
  assert(bytes.equals(encodeReceipt(kind,record))&&eq(record,expected,identity),'Receipt identity mismatch');
  return record;
}
function crc32(bytes) {
  let n=0xffffffff;
  for(const x of bytes) {n^=x;for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);}
  return (n^0xffffffff)>>>0;
}
// Strict bounded single regular file ZIP. No ZIP64, encryption, directories,
// path aliases, multiple entries, unsupported compression, trailing archives,
// unbounded extraction or filesystem operations. Fail closed if a provider
// changes its format; actual provider bytes must be tested before activation.
export function readSingleReceiptZip(kind,bytes) {
  assert(Object.hasOwn(names,kind)&&Buffer.isBuffer(bytes)&&bytes.length>=98&&bytes.length<=bound,'Invalid receipt archive bound');
  const read16=p=>{assert(p>=0&&p+2<=bytes.length,'Truncated ZIP');return bytes.readUInt16LE(p);};
  const read32=p=>{assert(p>=0&&p+4<=bytes.length,'Truncated ZIP');return bytes.readUInt32LE(p);};
  const e=bytes.length-22;
  assert(read32(e)===0x06054b50&&read16(e+4)===0&&read16(e+6)===0&&read16(e+8)===1&&
    read16(e+10)===1&&read16(e+20)===0,'Not a single-disk single-entry ZIP');
  const c=read32(e+16), centralSize=read32(e+12);
  assert(c>=30&&c+46<=e&&c+centralSize===e&&read32(c)===0x02014b50,'Invalid ZIP directory');
  const flags=read16(c+8),method=read16(c+10),crc=read32(c+16),compressed=read32(c+20),size=read32(c+24);
  const n=read16(c+28),extra=read16(c+30),comment=read16(c+32),external=read32(c+38);
  assert((flags&~0x808)===0&&[0,8].includes(method)&&size>0&&size<=bodyBound&&compressed>0&&compressed<=bound&&
    read16(c+34)===0&&read32(c+42)===0&&c+46+n+extra+comment===e&&comment===0&&
    (external&0x10)===0&&((external>>>28)===0||(external>>>28)===8),'Unsupported ZIP entry');
  const name=Buffer.from(names[kind].file,'ascii');
  assert(n===name.length&&bytes.subarray(c+46,c+46+n).equals(name),'Wrong ZIP filename');
  function extras(start,len,central) {
    let p=start,end=start+len,seenTimestamp=false;
    while(p<end) {
      assert(p+4<=end,'Malformed ZIP extra');
      const tag=read16(p),length=read16(p+2);p+=4;
      // Only the bounded Extended Timestamp extra (0x5455) is supported.
      // Reject alternate Unicode path/name extras, ZIP64 and duplicate extras;
      // no alternate names or unrecognized container metadata are accepted.
      assert(tag===0x5455&&!seenTimestamp&&length>=1&&p+length<=end,'Unsupported or malformed ZIP extra');
      const flags=bytes[p],times=(flags&1?1:0)+(flags&2?1:0)+(flags&4?1:0);
      assert((flags&~7)===0&&(length===1+times*4||(central&&length===1+(flags&1?4:0))),
        'Malformed ZIP timestamp extra');
      seenTimestamp=true;p+=length;
    }
    assert(p===end,'Malformed ZIP extras');
  }
  extras(c+46+n,extra,true);
  assert(read32(0)===0x04034b50&&read16(6)===flags&&read16(8)===method&&read16(26)===n&&
    bytes.subarray(30,30+n).equals(name),'ZIP local entry mismatch');
  const localExtra=read16(28),dataStart=30+n+localExtra,endData=dataStart+compressed;
  assert(endData<=c,'Truncated compressed receipt');extras(30+n,localExtra,false);
  if(flags&8) {
    assert([0,crc].includes(read32(14))&&[0,compressed].includes(read32(18))&&[0,size].includes(read32(22)),
      'ZIP descriptor header mismatch');
    let d=endData;
    if(c-d===16) {assert(read32(d)===0x08074b50,'Wrong ZIP descriptor');d+=4;}
    assert(c-d===12&&read32(d)===crc&&read32(d+4)===compressed&&read32(d+8)===size,'ZIP descriptor mismatch');
  } else {
    assert(endData===c&&read32(14)===crc&&read32(18)===compressed&&read32(22)===size,'ZIP local receipt mismatch');
  }
  const payload=bytes.subarray(dataStart,endData);
  let result=payload;
  if(method===8) {
    const inflated=inflateRawSync(payload,{maxOutputLength:bodyBound,info:true});
    assert(inflated.engine.bytesWritten===payload.length,'Trailing compressed bytes');
    result=inflated.buffer;
  }
  assert(result.length===size&&crc32(result)===crc,'ZIP receipt integrity mismatch');return result;
}
// The caller first retrieves complete metadata for this specific run using
// its existing scoped GitHub App. Only authenticated API bytes may be supplied.
export function verifyReceiptArtifact(kind,list,bytes,expected,now=Date.now()) {
  assert(Object.hasOwn(names,kind)&&knownIdentity(expected)&&Number.isFinite(now)&&
    Array.isArray(list?.artifacts)&&list.total_count===list.artifacts.length&&
    list.artifacts.every(a=>a&&int(a.id))&&new Set(list.artifacts.map(a=>a.id)).size===list.artifacts.length,'Incomplete or ambiguous artifact list');
  const matches=list.artifacts.filter(a=>a.name===names[kind].artifact);
  assert(matches.length===1&&matches[0].expired===false,'Missing or ambiguous receipt artifact');
  const meta=matches[0],run=meta.workflow_run;
  assert(int(meta.id)&&digest(meta.digest)&&Buffer.isBuffer(bytes)&&bytes.length<=bound&&bytes.length===meta.size_in_bytes&&
    utcExpiry(meta.expires_at)>now&&run?.id===expected.runId&&run?.head_sha===expected.sha&&run?.head_branch==='main'&&
    run?.repository_id===expected.repositoryId&&run?.head_repository_id===expected.repositoryId&&
    hash(bytes)===meta.digest,'Artifact provenance/digest mismatch');
  const body=decodeReceipt(kind,readSingleReceiptZip(kind,bytes),expected);
  const proof=Object.freeze({artifactId:meta.id,archiveDigest:meta.digest,body:Object.freeze(body)});
  verified.add(proof);return proof;
}
export function verifyDistributionLink(upload,distribution) {
  assert(verified.has(upload)&&verified.has(distribution)&&upload?.body?.uploadConfirmed===true&&distribution?.body?.groupConfirmed===true&&
    int(upload.artifactId)&&digest(upload.archiveDigest)&&int(distribution.artifactId)&&
    distribution.artifactId!==upload.artifactId&&digest(distribution.archiveDigest)&&
    distribution.body.handoffArtifactId===upload.artifactId&&distribution.body.handoffArchiveDigest===upload.archiveDigest&&
    eq(upload.body,distribution.body,[...identity,'version','build']),'Distribution receipt does not match original upload');
  return true;
}
