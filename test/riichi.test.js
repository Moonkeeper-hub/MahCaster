import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {BroadcastState} from '../src/broadcast.js';
import {RiichiDemoProvider} from '../src/demo-riichi.js';
import {riichiHandKey,riichiHandLabel} from '../src/riichi.js';

test('Demo Riichi changes dealer without changing physical seats and distinguishes repeats',()=>{
  const demo=new RiichiDemoProvider();
  const id=demo.listGames().games[0].id;
  const initial=demo.game(id);
  assert.equal(initial.round.kanji,'東1');
  demo.action(id,'dealer-tsumo');
  const next=demo.game(id);
  assert.equal(next.round.kanji,'東1');
  assert.equal(next.riichi.honba,1);
  assert.notEqual(riichiHandKey(next),riichiHandKey(initial));
  demo.action(id,'tsumo');
  const advanced=demo.game(id);
  assert.equal(advanced.round.kanji,'東2');
  assert.deepEqual(advanced.players.map(p=>p.id),initial.players.map(p=>p.id));
  assert.deepEqual(advanced.players.map(p=>p.wind),['北','東','南','西']);
  for(let i=0;i<3;i++)demo.action(id,'ron');
  assert.equal(demo.game(id).round.kanji,'南1');
  assert.equal(riichiHandLabel(9),'西1');
  assert.equal(riichiHandLabel(17),null);
});

test('Riichi result queue ingests several outcomes, historical replay and corrections without duplicating payouts',()=>{
  const demo=new RiichiDemoProvider(),air=new BroadcastState();
  const id=demo.listGames().games[0].id;
  air.select(1,id,'riichi:');
  air.ingest(demo.game(id),1);
  for(const action of ['ron','dealer-tsumo','tsumo','draw','draw-no-payments','abortive-draw','multiple-ron','chombo','nagashi','yakuman'])demo.action(id,action);
  const game=demo.game(id);
  air.ingest(game,1);air.ingest(game,1);
  assert.deepEqual(air.broadcastGameState.players.map(p=>p.score),[25000,25000,25000,25000]);
  assert.equal(air.current.pendingEvents.length,10);
  const multi=air.current.pendingEvents.find(e=>e.snapshot.outcome==='multiron').snapshot;
  assert.equal(multi.winners.length,2);
  assert.notDeepEqual(multi.winners[0].yaku,multi.winners[1].yaku);
  assert.ok(game.players.some(player=>player.score<0));
  const nonDealer=game.entries[2];
  assert.deepEqual(nonDealer.payments.direct.map(p=>p.amount),[3900,2000,2000]);
  assert.deepEqual(game.entries[4].payments.direct,[]);
  air.sync(game);
  assert.equal(air.prepare('result',air.current.resultCache[0].id,true).replay,true);
  assert.deepEqual(air.broadcastGameState.players,game.players);
  const cancelled=game.entries.at(-1).id;
  demo.action(id,'undo');demo.action(id,'tsumo');
  assert.equal(air.ingest(demo.game(id),1).cancellation,true);
  assert.equal(air.result(cancelled),undefined);
  assert.equal(air.current.pendingEvents.length,10);
});

test('one server switches MCR and Riichi sources and keeps manual marks and tiles local to a single hand',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'mahcaster-riichi-'));
  const reserved=createServer();
  await new Promise(resolve=>reserved.listen(0,'127.0.0.1',resolve));
  const port=reserved.address().port;
  await new Promise(resolve=>reserved.close(resolve));
  const process=spawn('node',['src/server.js'],{env:{...globalThis.process.env,PORT:String(port),
    BROADCAST_DATA:join(temp,'state.json')},stdio:'ignore',windowsHide:true});
  const base='http://127.0.0.1:'+port;
  const state=()=>fetch(base+'/api/state').then(r=>r.json());
  const post=async(data,status=200)=>{
    const response=await fetch(base+'/api/command',{method:'POST',
      headers:{origin:base,'Content-Type':'application/json'},body:JSON.stringify(data)});
    assert.equal(response.status,status,await response.text());
  };
  try{
    for(let i=0;i<100;i++){
      if(await fetch(base+'/api/identity').then(r=>r.ok).catch(()=>false))break;
      await sleep(20);
    }
    const original=await state();
    assert.equal(original.ruleset,'mcr');
    assert.equal(original.settings.vsLayout,'diagonal');
    await post({type:'settings',values:{theme:'unknown',vsLayout:'player-cards'}});
    const mcrPlayer=original.game.players[0].id;
    await post({type:'comment',playerId:mcrPlayer,value:'MCR only'});
    for(let i=0;i<3;i++){
      await post({type:'mode',mode:'demo',ruleset:'riichi'});
      const initial=await state(),id=initial.game.players[0].id;
      assert.equal(initial.ruleset,'riichi');
      assert.equal(initial.settings.theme,'manga');
      assert.equal(initial.settings.vsLayout,'player-cards');
      assert.notEqual(initial.gameKey,original.gameKey);
      assert.equal(initial.comments[mcrPlayer],i===0?undefined:'Riichi only');
      await post({type:'comment',playerId:mcrPlayer,value:'Riichi only'});
      await post({type:'riichi-mark',playerId:id,value:true});
      await post({type:'riichi-mark',playerId:id,value:true});
      for(let n=0;n<5;n++)await post({type:'dora-add',tile:'1p'});
      await post({type:'dora-add',tile:'2p'},400);
      await post({type:'sync'});
      const marked=await state();
      assert.deepEqual(marked.riichiVisual,{marks:[id],tiles:Array(5).fill('1p')});
      assert.deepEqual(marked.game.players,initial.game.players);
      await post({type:'show',target:'preview',key:'riichi',playerId:id});
      const preview=await state();
      assert.equal(preview.previewState.type,'riichi');
      assert.equal(preview.programState.type,null);
      await post({type:'simulate',action:'dealer-tsumo'});
      const next=await state();
      assert.equal(next.game.riichi.honba,initial.game.riichi.honba+1);
      assert.equal(next.game.round.kanji,initial.game.round.kanji);
      assert.deepEqual(next.riichiVisual,{marks:[],tiles:[]});
      assert.equal(next.pendingEvents.at(-1).snapshot.outcome,'tsumo');
      await post({type:'mode',mode:'demo',ruleset:'mcr'});
      const mcr=await state();
      assert.equal(mcr.gameKey,original.gameKey);
      assert.equal(mcr.ruleset,'mcr');
      assert.equal(mcr.settings.vsLayout,'player-cards');
      assert.equal(mcr.comments[mcrPlayer],'MCR only');
      assert.equal(mcr.riichiVisual,null);
      assert.equal(mcr.previewState.type,null);
      assert.deepEqual(mcr.pendingEvents,original.pendingEvents);
    }
    const saved=JSON.parse(await readFile(join(temp,'state.json'),'utf8'));
    assert.equal(saved.settings.theme,'manga');
    assert.equal(saved.settings.vsLayout,'player-cards');
  }finally{
    const exited=new Promise(resolve=>process.once('exit',resolve));
    process.kill();await exited;
    await rm(temp,{recursive:true,force:true,maxRetries:3});
  }
});
