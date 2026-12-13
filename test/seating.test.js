import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptGame,handLabel} from '../src/model.js';
import {BroadcastState} from '../src/broadcast.js';
import {normalizePantheonGame} from '../src/pantheon-model.js';
import {RiichiDemoProvider} from '../src/demo-riichi.js';
import {mcr} from '../public/presentation/mcr.js';
import {riichi} from '../public/presentation/riichi.js';
import {cameraSeats} from '../public/presentation/seating.js';

const players = [
  {id:87,name:'Алина'}, {id:524,name:'Борис'}, {id:361,name:'Вера'}, {id:97,name:'Денис'},
];
const ids=players.map(p=>p.id);
const comments={87:'комментарий A',524:'комментарий B',361:'комментарий C',97:'комментарий D'};
const portraits={87:'samurai',524:'kitsune',361:'oni',97:'ninja'};
const seating=[[87,524,361,97],[524,87,97,361],[361,97,524,87],[97,361,87,524]];
const winds=[['東','南','西','北'],['北','東','南','西'],['西','北','東','南'],['南','西','北','東']];
const fields=['east_score','south_score','west_score','north_score'];
const scores=[138,-42,13,-109];
function entry(id,round,outcome='draw',points=scores) {
  return {id,round,outcome,event_sequence:1,...Object.fromEntries(fields.map((field,i)=>[field,points[i]]))};
}
function macra(num, history=[], status='live', shuffled=false) {
  const physical=seating[Math.floor((num-1)/4)];
  const player_scores=physical.map((id,i)=>({
    id,score:scores[ids.indexOf(id)],wind:winds[(num-1)%4][i],
  }));
  if(shuffled)player_scores.reverse();
  return adaptGame({id:42,status,round:{num},player_scores,log:{players,round_logs:history}});
}
function state(game,seatMap={}) {
  return {broadcastGameState:game,gameKey:'1:42',seatMap,comments,portraits};
}

test('MaCRa physical order and player attribution across all sixteen hands',()=>{
  const journal=[];
  for(let n=1;n<=16;n++){
    const game=macra(n,journal);
    const physical=seating[Math.floor((n-1)/4)];
    assert.deepEqual(game.initialSeats,ids);
    assert.deepEqual(game.physicalSeats,physical);
    assert.equal(game.round.handNumber,(n-1)%4+1);
    assert.equal(game.round.roundWind,winds[0][Math.floor((n-1)/4)]);
    const dealer=physical[winds[(n-1)%4].indexOf('東')];
    assert.equal(game.dealerId,dealer);
    assert.deepEqual(game.seatWarnings,[]);
    for(const [slot,id] of physical.entries()){
      const plate=mcr.player(state(game),slot);
      assert.deepEqual(plate,{id,name:players[ids.indexOf(id)].name,wind:winds[(n-1)%4][slot],
        rank:[1,3,2,4][ids.indexOf(id)],score:scores[ids.indexOf(id)],
        accent:{comment:comments[id],declared:false}});
      assert.equal(game.players.find(player=>player.id===id).physicalSeat,slot);
    }
    if(n>1){
      const result=game.entries.at(-1),past=seating[Math.floor((n-2)/4)];
      assert.deepEqual(result.physicalSeats,past);
      assert.deepEqual(result.scores,scores);
      assert.deepEqual(past.map(id=>result.players.find(p=>p.id===id).wind),winds[(n-2)%4]);
    }
    journal.push(entry(n,n));
  }
});

test('Direct attachment, skipped hands, duplicate polls and time finish use absolute seating',()=>{
  for(const n of [7,10,16]){
    const game=macra(n,[], 'live',true);
    const air=new BroadcastState();
    air.select(1,42);
    air.ingest(game,1);
    air.ingest(macra(n,[], 'live',true),1);
    assert.deepEqual(air.broadcastGameState.physicalSeats,seating[Math.floor((n-1)/4)]);
    assert.deepEqual(air.current.pendingEvents,[]);
    const restart=new BroadcastState(JSON.parse(JSON.stringify({games:air.games})));
    restart.select(1,42);
    assert.deepEqual(restart.broadcastGameState.physicalSeats,air.broadcastGameState.physicalSeats);
  }
  const air=new BroadcastState();
  air.select(1,42);
  air.ingest(macra(1),1);
  const missed=macra(10,[entry(1,1),entry(4,4),entry(8,8),entry(9,9)]);
  air.ingest(missed,1);air.ingest(missed,1);
  assert.deepEqual(air.current.pendingEvents.map(item=>item.id),[1,4,8,9]);
  assert.deepEqual(air.broadcastGameState.physicalSeats,seating[0]);
  air.sync(macra(10,missed.entries.map(e=>entry(e.id,e.round)),'ended'));
  assert.deepEqual(air.broadcastGameState.physicalSeats,seating[2]);
  assert.equal(handLabel(air.broadcastGameState),null);
});

test('MCR freezes names, scores and camera positions through the boundary, correction and replay',()=>{
  const air=new BroadcastState();
  air.select(1,42);
  const seatMap={'1:42:0':361,'1:42:1':524,'1:42:2':87,'1:42:3':97};
  const bindings=Object.values(seatMap);
  const metadata={physicalSeats:bindings,comments,portraits};
  const penalty=entry(3,4,'penalty',[138,-50,13,-109]);
  const draw=entry(4,4,'draw',[138,-50,13,-109]);
  air.ingest(macra(4),1,metadata);
  air.ingest(macra(4,[penalty]),1,metadata);
  assert.equal(air.authoritativeGameState.round.num,4);
  air.ingest(macra(5,[penalty,draw]),1,metadata);
  assert.deepEqual(cameraSeats(air.broadcastGameState,seatMap,'1:42'),bindings);
  const past=air.result(4);
  assert.deepEqual(past.physicalSeats,seating[0]);
  air.sync(air.authoritativeGameState);
  const current=[97,87,524,361];
  assert.deepEqual(cameraSeats(air.broadcastGameState,seatMap,'1:42'),current);
  assert.deepEqual(Object.values(seatMap),bindings);
  assert.equal(air.prepare('result',4,true).replay,true);
  const overlay=mcr.result({...state(air.broadcastGameState,seatMap),pendingEvents:[],resultCache:[past]},4,'result');
  assert.deepEqual(overlay.scores.map(p=>[p.id,p.wind,p.total]),
    [[87,'南',138],[524,'西',-50],[361,'北',13],[97,'東',-109]]);
  assert.deepEqual(cameraSeats(air.broadcastGameState,seatMap,'1:42'),current);
  assert.equal(air.ingest(macra(4,[penalty]),1,metadata).cancellation,true);
  assert.equal(air.result(4),undefined);
  air.sync(air.authoritativeGameState);
  assert.deepEqual(cameraSeats(air.broadcastGameState,seatMap,'1:42'),bindings);
  air.ingest(macra(5,[penalty,entry(4,4,'self')]),1,metadata);
  assert.equal(air.result(4).outcome,'self');
  assert.deepEqual(air.vsSnapshot.physicalSeats,bindings);
  assert.deepEqual(air.vsSnapshot.portraits,portraits);
});

test('Existing result caches acquire seating without putting old results back on air',()=>{
  const air=new BroadcastState();
  air.select(1,42);
  const game=macra(10,[entry(1,9)]);
  const original=structuredClone(game);
  delete original.physicalSeats;
  for(const item of original.entries){
    for(const key of ['initialSeats','physicalSeats','dealerId','num','roundWind','handNumber'])delete item[key];
    for(const p of item.players){delete p.physicalSeat;delete p.score;delete p.place;}
  }
  air.ingest(original,1);
  air.ingest(game,1);
  assert.deepEqual(air.current.pendingEvents,[]);
  assert.deepEqual(air.result(1).physicalSeats,seating[2]);
});

test('Pantheon uses its hand state and historical dealer through renchan, draws, correction and South',()=>{
  const people=players.map(p=>({id:p.id,title:p.name}));
  const points=scores.map((score,i)=>({playerId:ids[i],score:score+25000}));
  const session={id:'test-hash',status:'live'};
  const hands=[
    [1,87,0,'tsumo'],[1,87,1,'draw'],[1,87,2,'chombo'],
    [1,87,2,'draw'],[2,524,3,'ron'],[3,361,0,'ron'],
    [4,97,0,'ron'],[5,87,0,'tsumo'],[5,87,1,'ron'],
  ];
  const subsequent=[[1,87,1],[1,87,2],[1,87,2],[2,524,3],[3,361,0],[4,97,0],[5,87,0],[5,87,1],[6,524,0]];
  const rows=hands.map(([roundIndex,dealer,honba,outcome])=>({
    roundIndex,dealer,honba,round:{[outcome]:{roundIndex,honba,winnerId:dealer,loserId:361}},
    scores:[...points].reverse(),scoresDelta:[],
  }));
  function normalize([roundIndex,dealer,honbaCount],results,seats=people){
    return normalizePantheonGame(session,{players:seats,state:{roundIndex,dealer,honbaCount,scores:points}},results,{},ids);
  }
  for(const [index,current] of subsequent.entries()){
    const game=normalize(current,rows.slice(0,index+1),index%2?[...people].reverse():people);
    const [num,dealer,honba]=current;
    assert.equal(game.dealerId,dealer);
    assert.equal(game.riichi.honba,honba);
    assert.equal(game.round.num,num);
    const plates=ids.map((_,slot)=>riichi.player(state(game),slot));
    assert.deepEqual(plates.map(p=>p.id),ids);
    assert.deepEqual(plates.map(p=>p.score),points.map(p=>p.score));
    assert.equal(plates[ids.indexOf(dealer)].wind,'東');
    const past=game.entries.at(-1);
    assert.equal(past.dealerId,hands[index][1]);
    assert.equal(past.num,hands[index][0]);
    assert.deepEqual(past.physicalSeats,ids);
  }
  const corrected=normalize([5,87,2],rows.slice(0,-1));
  assert.equal(corrected.round.kanji,'南1');
  assert.equal(corrected.players[0].wind,'東');
  const unknown=normalize([6,null,0],[{...rows.at(-1),dealer:0}]);
  assert.ok(unknown.seatWarnings.length>=2);
  assert.ok(unknown.players.every(p=>p.wind===null));
  assert.equal(unknown.entries[0].dealerId,null);
});

test('Demo Riichi chombo preserves the dealer and counters, and a draw can advance the dealer',()=>{
  const demo=new RiichiDemoProvider();
  const id=demo.listGames().games[0].id;
  for(const [action,hand,honba] of [
    ['dealer-tsumo','東1',1],['chombo','東1',1],['draw','東1',2],
    ['draw-no-payments','東2',3],['ron','東3',0],
  ]){
    demo.action(id,action);
    const game=demo.game(id);
    assert.equal(game.round.kanji,hand);
    assert.equal(game.riichi.honba,honba);
    assert.deepEqual(game.physicalSeats,game.initialSeats);
  }
});
