import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';

test('eight subscriptions leave HTTP commands usable and reconnect receives current state', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'macra-transport-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['src/server.js'], {
    env: {...process.env, PORT:String(port), BROADCAST_DATA:path.join(tmp,'state.json'), MACRA_OBS_INSTANCE:'test-instance'},
    stdio:['pipe','ignore','ignore']
  });
  const clients = [];
  const exited = once(child, 'exit');
  const subscribe = async () => {
    const stream = new WebSocket(base.replace('http:', 'ws:') + '/api/updates', {origin:base});
    clients.push(stream);
    const [snapshot] = await once(stream, 'message', {signal:AbortSignal.timeout(3000)});
    return JSON.parse(snapshot);
  };
  const post = (route, payload, headers = {}) => fetch(base+route, {
    method:'POST', headers:{'Content-Type':'application/json', Origin:base, ...headers},
    body:JSON.stringify(payload), signal:AbortSignal.timeout(3000)
  });
  try {
    let identity;
    for (let attempt=0;attempt<50;attempt++) {
      try {
        const reply = await fetch(base+'/api/identity');
        if (reply.ok) { identity = await reply.json(); break; }
      } catch {}
      await delay(50);
    }
    assert.equal(identity?.mode,'obs-managed');
    assert.equal(identity.instanceId,'test-instance');
    assert.match(await (await fetch(base+'/control?v=test1')).text(), /\bmacra-build\b/);
    assert.equal((await fetch(base+'/missing.js')).status,404);
    const png = await fetch(base+'/assets/winds/east.png');
    assert.equal(png.headers.get('Content-Type'),'image/png');
    assert.equal(Buffer.from(await png.arrayBuffer()).subarray(1,4).toString(),'PNG');
    await Promise.all(Array.from({length:8},subscribe));
    const state = async () => (await fetch(base+'/api/state')).json();
    const initial = await state();
    const diagnostic = await post('/api/diagnostics',{}, {'X-MaCRa-Command-Id':'test-diagnostic'});
    assert.equal((await diagnostic.json()).id,'test-diagnostic');
    assert.equal((await state()).stateRevision,initial.stateRevision);
    assert.equal((await post('/api/command',{type:'show',key:'vs'},{Origin:'https://example.test'})).status,403);
    assert.equal((await post('/api/command',{type:'show',key:'vs'})).status,200);
    const current = await subscribe();
    assert.equal(current.programState.type,'vs');
    assert.equal(current.platesVisible,false);
    assert.ok(current.stateRevision>initial.stateRevision);
    child.stdin.end();
    assert.deepEqual(await exited,[0,null]);
  } finally {
    for(const client of clients)client.terminate();
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    await exited;
    await rm(tmp,{recursive:true,force:true});
  }
});
