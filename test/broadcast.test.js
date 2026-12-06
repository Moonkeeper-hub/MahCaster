import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DemoProvider} from '../src/providers.js';
import {adaptGame} from '../src/model.js';
import {BroadcastState} from '../src/broadcast.js';

test('новые события ждут эфира, штраф не попадает в историю раздач',()=>{
  const provider=new DemoProvider(),id=provider.listGames().games[0].id,engine=new BroadcastState();engine.select(1,id);
  engine.ingest(adaptGame(provider.game(id)),1,{round:2,table:1});const initial=structuredClone(engine.broadcastGameState);
  provider.action(id,'deal-in');engine.ingest(adaptGame(provider.game(id)),1);
  provider.action(id,'penalty');engine.ingest(adaptGame(provider.game(id)),1);
  assert.deepEqual(engine.broadcastGameState,initial);assert.equal(engine.current.resultCache.length,1);
  assert.deepEqual(engine.current.pendingEvents.map(item=>item.kind),['result','penalty']);
  engine.ingest(adaptGame(provider.game(id)),1);assert.equal(engine.current.pendingEvents.length,2);
  assert.deepEqual(engine.current.resultCache[0].scoresBefore,[0,0,0,0]);
  provider.action(id,'undo');const change=engine.ingest(adaptGame(provider.game(id)),1);
  assert.equal(change.cancellation,true);assert.equal(engine.current.pendingEvents.length,1);assert.equal(engine.current.resultCache.length,1);
  provider.action(id,'false mahjong');engine.ingest(adaptGame(provider.game(id)),1);assert.equal(engine.current.pendingEvents.at(-1).kind,'penalty');assert.equal(engine.current.resultCache.length,1);
});

test('история восстанавливается без повтора и VS остаётся неизменным',()=>{
  const provider=new DemoProvider(),id=provider.listGames().games[0].id;provider.action(id,'self');
  const engine=new BroadcastState();engine.select(1,id);engine.ingest(adaptGame(provider.game(id)),1,{round:2,comments:{1:'До игры'}});
  assert.equal(engine.current.pendingEvents.length,0);const snapshot=structuredClone(engine.vsSnapshot);
  provider.action(id,'draw');engine.ingest(adaptGame(provider.game(id)),1,{round:3});assert.deepEqual(engine.vsSnapshot,snapshot);
  const restored=new BroadcastState({games:engine.games});restored.select(1,id);restored.ingest(adaptGame(provider.game(id)),1);
  assert.equal(restored.current.pendingEvents.length,1);assert.deepEqual(restored.vsSnapshot,snapshot);
  provider.action(id,'undo');restored.ingest(adaptGame(provider.game(id)),1);assert.equal(restored.current.pendingEvents.length,0);
});
