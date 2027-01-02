import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { groupMatches, newestValid, newestAny, client, distribute, promoteExact } from './testflight.mjs';

const build = (id, state, uploadedDate, expired = false) => ({ id, attributes: { version: id, processingState: state, uploadedDate, expired } });

test('groupMatches picks internal groups by exact name', () => {
  const groups = [
    { attributes: { name: 'Example Dev', isInternalGroup: true } },
    { attributes: { name: 'Example Dev', isInternalGroup: false } },
    { attributes: { name: 'Other', isInternalGroup: true } },
  ];
  assert.equal(groupMatches(groups, 'Example Dev').length, 1);
  assert.equal(groupMatches(groups, 'Example Dev', false).length, 1);
  assert.equal(groupMatches(groups, 'example dev').length, 0);
});

test('newestValid skips processing and expired builds', () => {
  const builds = [
    build('3', 'PROCESSING', '2026-12-21T03:00:00Z'),
    build('2', 'VALID', '2026-12-21T02:00:00Z', true),
    build('1', 'VALID', '2026-12-21T01:00:00Z'),
  ];
  assert.equal(newestValid(builds).id, '1');
  assert.equal(newestAny(builds).id, '3');
  assert.equal(newestValid([]), null);
});

test('client signs an ES256 token App Store Connect accepts', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  let auth;
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    auth = init.headers.Authorization;
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  };
  try {
    const env = { ASC_KEY_ID: 'KEY', ASC_ISSUER_ID: 'ISS', ASC_KEY_P8: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
    await client(env)('/v1/apps');
  } finally {
    globalThis.fetch = original;
  }
  const [head, body, sig] = auth.replace('Bearer ', '').split('.');
  assert.equal(JSON.parse(Buffer.from(head, 'base64url')).kid, 'KEY');
  assert.equal(JSON.parse(Buffer.from(body, 'base64url')).aud, 'appstoreconnect-v1');
  assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('distribute makes no request if the deadline has already expired', async () => {
  const calls = [];
  const asc = async (path, { method = 'GET' } = {}) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith('/v1/apps?')) return [{ id: 'app' }];
    if (path.includes('/betaGroups?')) return [{ id: 'dev', attributes: { name: 'Example Dev', isInternalGroup: true } }];
    if (path.startsWith('/v1/betaGroups/dev/builds')) return [build('7', 'VALID', '2026-12-20T00:00:00Z')];
    return [];
  };
  await assert.rejects(
    distribute(asc, { BUNDLE_ID: 'b', TESTFLIGHT_DEV_GROUP: 'Example Dev', TESTFLIGHT_WAIT_DEADLINE: String(Date.now() - 1) }, '0.1.0', '9'),
    /did not list 0\.1\.0 \(9\) in time\. Newest build observed in the group: none observed/,
  );
  assert.deepEqual(calls,[]);
  await assert.rejects(distribute(asc, { BUNDLE_ID: 'b' }, '0.1', '9'), /exact version/);
  await assert.rejects(distribute(asc, { BUNDLE_ID: 'b' }, '0.1.0', '9'), /Missing TESTFLIGHT_DEV_GROUP/);
});

test('automatic Dev group waits for Apple membership without manual POST', async () => {
  const calls = [];
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => original(fn, 0);
  let reads = 0;
  const asc = async (path, { method = 'GET' } = {}) => {
    calls.push(method);
    if (path.startsWith('/v1/apps?')) return [{ id: 'app' }];
    if (path.includes('/betaGroups?')) return [{ id: 'dev', attributes: { name: 'Example Dev', isInternalGroup: true, hasAccessToAllBuilds: true } }];
    if (path.startsWith('/v1/betaGroups/dev/builds')) return ++reads === 1 ? [] : [build('9', 'VALID', '2026-12-21T00:00:00Z')];
    return [build('9', 'VALID', '2026-12-21T00:00:00Z')];
  };
  try {
    await distribute(asc, { BUNDLE_ID: 'b', TESTFLIGHT_DEV_GROUP: 'Example Dev' }, '0.1.0', '9');
    assert.equal(reads, 2);
    assert.ok(calls.every(method => method === 'GET'));
  } finally { globalThis.setTimeout = original; }
});

function exactFixture({missing=false,expired=false,automatic=false,external=false}={}) {
  const writes=[], old=build('9','VALID','2026-12-21T00:00:00Z',expired), newer=build('10','VALID','2026-12-22T00:00:00Z');
  old.attributes.buildAudienceType=external?'APP_STORE_ELIGIBLE':'INTERNAL_ONLY';
  let nightly=[];
  const asc=async(path,{method='GET',body}={})=>{
    if(path.startsWith('/v1/apps?')) return [{id:'app'}];
    if(path.includes('/betaGroups?')) return [
      {id:'dev',attributes:{name:'Example Dev',isInternalGroup:true}},
      {id:'night',attributes:{name:'Example Nightly',isInternalGroup:true,hasAccessToAllBuilds:automatic}}];
    if(path.startsWith('/v1/builds?')) {
      assert.match(path,/filter\[version\]=9&filter\[preReleaseVersion.version\]=0\.1\.0/);return [old];
    }
    if(path.startsWith('/v1/betaGroups/dev/builds')) return missing?[newer]:[old,newer];
    if(path.startsWith('/v1/betaGroups/night/builds')) return nightly;
    if(method==='POST') {writes.push(body.data[0].id);nightly=[old];return []}
    throw Error(path);
  };
  return {asc,writes,env:{BUNDLE_ID:'b',TESTFLIGHT_DEV_GROUP:'Example Dev',TESTFLIGHT_NIGHTLY_GROUP:'Example Nightly'}};
}
test('exact promotion never picks newer Dev, is idempotent and verifies membership',async()=>{
  const f=exactFixture();
  await promoteExact(f.asc,f.env,'0.1.0','9');
  await promoteExact(f.asc,f.env,'0.1.0','9');
  assert.deepEqual(f.writes,['9']);
});
test('exact promotion refuses expired, missing Dev membership, or auto-distribution',async()=>{
  for(const opts of [{missing:true},{expired:true},{automatic:true},{external:true}]) {
    const f=exactFixture(opts);
    await assert.rejects(promoteExact(f.asc,f.env,'0.1.0','9'));
    assert.deepEqual(f.writes,[]);
  }
});

const buildID = '11111111-1111-4111-8111-111111111111';
const groupID = '22222222-2222-4222-8222-222222222222';
const otherID = '33333333-3333-4333-8333-333333333333';
const missingBuild = (id = buildID) => JSON.stringify({errors:[{
  id: 'provider-error', status:'404', code:'NOT_FOUND',
  title:'The specified resource does not exist',
  detail:`There is no resource of type 'builds' with id '${id}'`
}]}, null, 2);

// Genuine client() HTTP status/response parsing, but all requests are an
// injected fake fetch; ephemeral signing key, deterministic fake clock,
// no provider, credentials, timer wait or remote mutation.
async function distributionFixture(options, body) {
  const {privateKey} = generateKeyPairSync('ec', {namedCurve:'P-256'});
  const start = Date.now();
  let clock=start, poll=0, writes=0, reads=0, direct=0;
  const calls=[];
  const env={BUNDLE_ID:'example.app',TESTFLIGHT_DEV_GROUP:'Example Dev',
    TESTFLIGHT_WAIT_DEADLINE:String(start+(options.deadlinePolls ?? 10)*30_000),
    ASC_KEY_ID:'fixture',ASC_ISSUER_ID:'fixture',
    ASC_KEY_P8:privateKey.export({type:'pkcs8',format:'pem'})};
  const timing={now:()=>clock,sleep:async ms=>{assert.ok(ms>0&&ms<=30_000);clock+=ms;poll++}};
  const response=data=>new Response(JSON.stringify({data}),{status:200});
  const error=(status,text)=>new Response(text,{status});
  const snapshot=(id=buildID, attributes={})=>({type:'builds',id,attributes:{
    version:'9',processingState:'VALID',expired:false,...attributes}});
  const original=globalThis.fetch;
  globalThis.fetch=async (url,init)=>{
    const u=new URL(url),p=u.pathname,method=init.method;
    const context={poll,writes,reads,direct,clock,p,method};
    assert.ok(clock<Number(env.TESTFLIGHT_WAIT_DEADLINE),'provider request after deadline');
    calls.push({...context,url:u.pathname+u.search});
    if(options.expireAtPath?.(context))clock=Number(env.TESTFLIGHT_WAIT_DEADLINE);
    if(p==='/v1/apps')return response([{type:'apps',id:options.app?.(context)??'app'}]);
    if(p==='/v1/apps/app/betaGroups')return response([{type:'betaGroups',
      id:options.group?.(context)??groupID,attributes:{name:'Example Dev',isInternalGroup:true,
      hasAccessToAllBuilds:options.automatic?.(context)??false}}]);
    if(p==='/v1/builds'){
      assert.equal(u.searchParams.get('filter[app]'),'app');
      assert.equal(u.searchParams.get('filter[version]'),'9');
      assert.equal(u.searchParams.get('filter[preReleaseVersion.version]'),'0.1.0');
      return response(options.list?.(context)??[snapshot()]);
    }
    if(p==='/v1/betaGroups/'+groupID+'/builds'){
      reads++;
      if(options.expireOnRead?.({...context,reads}))clock=Number(env.TESTFLIGHT_WAIT_DEADLINE);
      const member=options.member?.({...context,reads})??false;
      return response(member?[snapshot()]:options.otherMember?[snapshot(otherID,{version:'8'})]:[]);
    }
    if(p==='/v1/builds/'+buildID){
      direct++;
      const custom=options.direct?.({...context,direct});
      return custom===false?error(404,missingBuild()):response(custom??snapshot());
    }
    if(p==='/v1/builds/'+buildID+'/app')return response({type:'apps',id:options.owner?.(context)??'app'});
    if(p==='/v1/builds/'+buildID+'/preReleaseVersion')return response(options.prerelease?.(context)??
      {type:'preReleaseVersions',id:'fixture-release',attributes:{version:'0.1.0'}});
    if(p==='/v1/betaGroups/'+groupID+'/relationships/builds'&&method==='POST'){
      assert.ok(clock<Number(env.TESTFLIGHT_WAIT_DEADLINE),'write beyond deadline');
      assert.deepEqual(JSON.parse(init.body),{data:[{type:'builds',id:buildID}]});
      writes++;
      const reply=options.post?.({...context,writes})??{status:204};
      if(reply.network)throw new Error('fixture lost response');
      return reply.status===204?new Response(null,{status:204}):error(reply.status,reply.text);
    }
    throw new Error('Unexpected fixture '+method+' '+p);
  };
  try {
    await body({run:()=>distribute(client(env),env,'0.1.0','9',timing),
      state:()=>({writes,reads,direct,poll,calls})});
  } finally {globalThis.fetch=original;}
}

test('known exact rejected 404 waits for direct resource and rechecks scope before one retry',async()=>{
  await distributionFixture({
    post:({writes})=>writes===1?{status:404,text:missingBuild()}:{status:204},
    direct:({writes,poll})=>writes===1&&poll<3?false:undefined,
    member:({writes,poll})=>writes===2&&poll>=4
  },async f=>{
    await f.run(); const s=f.state();
    assert.equal(s.writes,2);assert.equal(s.poll,4);
    const positions=s.calls.flatMap((c,i)=>c.method==='POST'?[i]:[]);
    const between=s.calls.slice(positions[0]+1,positions[1]);
    assert.ok(between.filter(c=>c.p==='/v1/builds/'+buildID).length>=3);
    assert.ok(between.some(c=>c.p==='/v1/builds/'+buildID+'/app'));
    assert.ok(between.some(c=>c.p==='/v1/builds/'+buildID+'/preReleaseVersion'));
    assert.ok(between.some(c=>c.p==='/v1/apps/app/betaGroups'));
    assert.ok(between.some(c=>c.p==='/v1/betaGroups/'+groupID+'/builds'));
  });
});

test('membership after rejected write and delayed successful readback never send another POST',async()=>{
  for(const rejected of [true,false])await distributionFixture({
    post:()=>rejected?{status:404,text:missingBuild()}:{status:204},
    direct:({writes,poll})=>rejected&&writes===1&&poll<2?false:undefined,
    member:({writes,poll})=>writes===1&&poll>=2
  },async f=>{await f.run();assert.equal(f.state().writes,1);});
});

test('only exact single structured 404 can retry, ambiguous and hard failures never do',async()=>{
  const variants=[
    {status:404,text:missingBuild(otherID)},
    {status:404,text:missingBuild().replace("'builds'","'betaGroups'")},
    {status:404,text:missingBuild().replace('"NOT_FOUND"','"OTHER"')},
    {status:404,text:missingBuild().replace('"status": "404"','"status": "404", "status":"404"')},
    {status:404,text:missingBuild().replace('"errors": [','"errors": [] , "errors": [')},
    {status:404,text:JSON.stringify({errors:[...JSON.parse(missingBuild()).errors,...JSON.parse(missingBuild()).errors]})},
    {status:404,text:missingBuild()+' '.repeat(4096)},
    {status:404,text:'not JSON'},
    {status:401,text:missingBuild()},{status:403,text:missingBuild()},
    {status:422,text:missingBuild()},{status:429,text:missingBuild()},
    {status:500,text:missingBuild()},{network:true}
  ];
  for(const reply of variants)await distributionFixture({post:()=>reply},async f=>{
    await assert.rejects(f.run());assert.equal(f.state().writes,1);
  });
  // Definite membership after a lost response is authoritative; never repeat it.
  await distributionFixture({post:()=>({network:true}),member:({writes})=>writes===1},
    async f=>{await f.run();assert.equal(f.state().writes,1);});
});

test('exact 404 finite rejection count and direct visibility deadline are bounded',async()=>{
  await distributionFixture({post:()=>({status:404,text:missingBuild()})},async f=>{
    await assert.rejects(f.run(),/404/);assert.equal(f.state().writes,3);
  });
  await distributionFixture({deadlinePolls:3,direct:()=>false},async f=>{
    await assert.rejects(f.run(),/in time/);assert.equal(f.state().writes,0);
  });
  await distributionFixture({deadlinePolls:3,
    post:()=>({status:404,text:missingBuild()}),direct:({writes})=>writes>0?false:undefined},async f=>{
    await assert.rejects(f.run(),/in time/);assert.equal(f.state().writes,1);
  });
  await distributionFixture({member:()=>false,expireOnRead:({reads})=>reads===2},async f=>{
    await assert.rejects(f.run(),/in time/);assert.equal(f.state().writes,0);
  });
});

test('recovery never adopts another build, app/group, expired or failed resource',async()=>{
  const rejected={status:404,text:missingBuild()};
  const snapshot=(id=buildID,overrides={})=>({type:'builds',id,attributes:{
    version:'9',processingState:'VALID',expired:false,...overrides}});
  const changed=[
    {list:({writes})=>[snapshot(writes?otherID:buildID)]},
    {list:({writes})=>writes?[snapshot(),snapshot(otherID)]:[snapshot()]},
    {list:({writes})=>[snapshot(buildID,writes?{expired:true}:{})]},
    {list:({writes})=>[snapshot(buildID,writes?{processingState:'INVALID'}:{})]},
    {group:({writes})=>writes?otherID:groupID},
    {app:({writes})=>writes?'other-app':'app'},
    {direct:({writes})=>snapshot(writes?otherID:buildID)},
    {direct:({writes})=>snapshot(buildID,writes?{version:'10'}:{})},
    {direct:({writes})=>snapshot(buildID,writes?{expired:true}:{})},
    {owner:({writes})=>writes?'other-app':'app'},
    {prerelease:({writes})=>({type:'preReleaseVersions',id:'fixture-release',attributes:{version:writes?'0.2.0':'0.1.0'}})},
    {prerelease:({writes})=>({type:writes?'appStoreVersions':'preReleaseVersions',id:'fixture-release',attributes:{version:'0.1.0'}})},
    {prerelease:({writes})=>({type:'preReleaseVersions',id:writes?'':'fixture-release',attributes:{version:'0.1.0'}})}
  ];
  for(const options of changed)await distributionFixture({...options,post:()=>rejected},async f=>{
    await assert.rejects(f.run());assert.equal(f.state().writes,1);
  });
  await distributionFixture({automatic:({writes})=>writes>0,post:()=>rejected,
    member:({poll})=>poll>=2},async f=>{await f.run();assert.equal(f.state().writes,1);});
});

test('initial app/group/list reads consume the same deadline without terminal network diagnostics',async()=>{
  for(const path of ['/v1/apps','/v1/apps/app/betaGroups','/v1/builds','/v1/builds/'+buildID+'/preReleaseVersion'])
    await distributionFixture({expireAtPath:({p})=>p===path},async f=>{
      await assert.rejects(f.run(),/in time/);
      const state=f.state();assert.equal(state.writes,0);
      assert.equal(state.calls.at(-1).p,path);
    });
  await distributionFixture({deadlinePolls:2,direct:()=>false,otherMember:true},async f=>{
    await assert.rejects(f.run(),/Newest build observed in the group: 8/);
    assert.equal(f.state().writes,0);
    assert.equal(f.state().calls.at(-1).p,'/v1/builds/'+buildID);
  });
  await distributionFixture({deadlinePolls:0},async f=>{
    await assert.rejects(f.run(),/none observed/);assert.equal(f.state().calls.length,0);
  });
  await distributionFixture({prerelease:()=>({type:'preReleaseVersions',id:'fixture-release',attributes:{version:'0.2.0'}})},async f=>{
    await assert.rejects(f.run(),/different prerelease version/);assert.equal(f.state().writes,0);
  });
});
