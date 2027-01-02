import test from 'node:test';
import assert from 'node:assert/strict';
import { retryRead, ExhaustedTransientRead } from './read-transport.mjs';
const socket = () => Object.assign(new TypeError('fetch failed'),{cause:{code:'UND_ERR_SOCKET'}});
const status = code => Object.assign(new Error('provider failed'),{status:code});

test('one socket hangup during idle GET recovers without replaying any write', async()=>{
  let n=0; const delays=[], reports=[];
  const result=await retryRead(async()=>{if(++n===1)throw socket();return 'fresh';},{
    method:'GET',pathname:'/repos/a/b/actions/runs?secret=redacted',
    sleep:async ms=>delays.push(ms),report:event=>reports.push(event)
  });
  assert.equal(result,'fresh'); assert.equal(n,2);
  assert.deepEqual(delays,[500]);
  assert.deepEqual(reports,[{method:'GET',path:'/repos/a/b/actions/runs',attempt:1,reason:'transient-network'}]);
});
test('bounded retries on 502/503/504 and read timeouts then fail closed',async()=>{
  const delays=[]; let n=0;
  await assert.rejects(retryRead(async()=>{n++;throw [status(502),status(503),status(504)][n-1];},{
    sleep:async ms=>delays.push(ms)
  }),{status:504});
  assert.equal(n,3);assert.deepEqual(delays,[500,1000]);
  n=0;
  assert.equal(await retryRead(async()=>{if(++n<3)throw new DOMException('timeout','TimeoutError');return 'ok';},{sleep:async()=>{}}),'ok');
  assert.equal(n,3);
});
test('only exhausted transient GET failures carry the distinct safe-read type',async()=>{
  let attempts=0;
  await assert.rejects(retryRead(async()=>{attempts++;throw status(503);},{
    method:'GET',pathname:'/repos/owner/app?credential=private',sleep:async()=>{}
  }),error=>error instanceof ExhaustedTransientRead && error.status===503 &&
    error.path==='/repos/owner/app' && !error.message.includes('credential'));
  assert.equal(attempts,3);
  for(const method of ['POST','PUT','PATCH','DELETE']) {
    const err=status(503);
    await assert.rejects(retryRead(async()=>{throw err},{method,sleep:async()=>assert.fail('never retry a mutation')}),
      error=>error===err && !(error instanceof ExhaustedTransientRead));
  }
  for(const err of [status(403),status(429),new Error('identity mismatch')]) {
    await assert.rejects(retryRead(async()=>{throw err},{sleep:async()=>assert.fail('hard failure cannot retry')}),
      error=>error===err && !(error instanceof ExhaustedTransientRead));
  }
});
test('ambiguous state save, dispatch, retry, or any non-GET remains exactly once',async()=>{
  for(const method of ['POST','PUT','PATCH','DELETE','HEAD','get']) {
    let n=0; await assert.rejects(retryRead(async()=>{n++;throw socket();},{method,sleep:async()=>{throw new Error('must not retry write')}}),/fetch failed/);
    assert.equal(n,1,method);
  }
});
test('auth, rate-limit, invalid response and ordinary not found cannot trigger retry',async()=>{
  for(const err of [status(401),status(403),status(404),status(409),status(422),status(429),new SyntaxError('invalid JSON'),new Error('invariant violation')]) {
    let n=0; await assert.rejects(retryRead(async()=>{n++;throw err;},{sleep:async()=>{throw new Error('must not retry')}}),e=>e===err);
    assert.equal(n,1);
  }
});
