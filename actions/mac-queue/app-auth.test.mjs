import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow=await readFile(new URL('../../.github/workflows/mac-queue.yml',import.meta.url),'utf8');
const step=name=>workflow.split('      - name: '+name+'\n')[1].split('      - name: ')[0];

test('queue app only selected Studio repos and minimal permission cap via immutable action',()=>{
  const mint=step('Mint bounded Studio queue installation token');
  assert.match(mint,/if: vars\.MAC_QUEUE_AUTH_MODE == 'app'/);
  assert.match(mint,/actions\/create-github-app-token@acaece7d8da19e4b5d04e168913c70a76932682e/);
  assert.match(mint,/owner: Mohan-Pednekar-Studio\n\s+repositories: \|\n\s+tens\n\s+puzzall\n\s+panchatarka\n/);
  assert.deepEqual([...mint.matchAll(/permission-([a-z-]+): (\w+)/g)].map(m=>m.slice(1)),[['actions','write'],['contents','read']]);
  assert.match(mint,/skip-token-revoke: false/);
  assert.ok(mint.includes('secrets.MAC_QUEUE_APP_PRIVATE_KEY'));
  assert.doesNotMatch(workflow,/id-token: write/);
});
test('explicit mode; app step exclusively uses minted token, no silent PAT fallback',()=>{
  const guard=step('Verify queue credential mode');
  assert.match(guard,/app\|temporary-pat\) ;;/);
  assert.match(guard,/Explicit queue authentication mode required/);
  const key=step('Verify encrypted Studio app configuration');
  assert.match(key,/test -n "\$APP_CLIENT_ID" && test -n "\$APP_PRIVATE_KEY"/);
  const app=step('Advance the serial queue (bounded Linux polling)');
  const temporary=step('Advance the serial queue during approved credential migration');
  assert.match(app,/if: vars\.MAC_QUEUE_AUTH_MODE == 'app'/);
  assert.ok(app.includes('steps.queue-app.outputs.token'));
  assert.ok(!app.includes('secrets.MAC_QUEUE_TOKEN'));
  assert.match(temporary,/if: vars\.MAC_QUEUE_AUTH_MODE == 'temporary-pat'/);
  assert.ok(temporary.includes('secrets.MAC_QUEUE_TOKEN'));
  assert.ok(!temporary.includes('steps.queue-app.outputs.token'));
  for(const s of [app,temporary]){
    assert.ok(s.includes('GITHUB_TOKEN: ${{ github.token }}'));
    assert.ok(s.includes('run: node actions/mac-queue/main.mjs'));
  }
  assert.match(workflow,/cancel-in-progress: false/);
  assert.match(workflow,/timeout-minutes: 30/);
  assert.match(workflow,/vars.MAC_QUEUE_ENABLED == 'true'/);
});
