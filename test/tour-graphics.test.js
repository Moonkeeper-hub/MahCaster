import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adaptGame, handLabel, ranks} from '../src/model.js';
import {beforeTour, catalogue, readSchedule, tournamentPoints} from '../src/selection.js';
import {BroadcastState} from '../src/broadcast.js';
import {DemoProvider} from '../src/providers.js';
import {findSilhouette, silhouetteFor, silhouetteFlipped} from '../public/silhouettes.js';

test('MaCRa hands are one-based, use Arabic digits, and stop at the end of the game',()=>{
  const expected=['東1','東2','東3','東4','南1','南2','南3','南4','西1','西2','西3','西4','北1','北2','北3','北4'];
  assert.deepEqual(expected.map((_,i)=>handLabel({status:'live',round:{num:i+1,kanji:'unused'}})),expected);
  for (const num of [0,17,null]) assert.equal(handLabel({status:'live',round:{num}}),null);
  assert.equal(handLabel({status:'ended',round:{num:16}}),null);
});

test('positions, winds, score and hand use the frozen broadcast view through penalties, undo, correction and replay',()=>{
  const source=new DemoProvider();
  const {id}=source.listGames().games[0];
  const air=new BroadcastState();
  air.select(1,id);
  const ingest=()=>{const game=adaptGame(source.game(id));air.ingest(game,1);return game;};
  const shown=()=>[handLabel(air.broadcastGameState),air.broadcastGameState.players.map(p=>[p.score,p.place])];
  const publish=()=>air.sync(air.authoritativeGameState);
  ingest();
  assert.deepEqual(shown(),['東1',[[0,1],[0,1],[0,1],[0,1]]]);
  source.action(id,'deal-in');ingest();
  assert.equal(handLabel(air.authoritativeGameState),'東2');
  assert.equal(air.current.pendingEvents.length,1);
  assert.deepEqual(shown(),['東1',[[0,1],[0,1],[0,1],[0,1]]]);
  publish();
  assert.deepEqual(shown(),['東2',[[52,1],[-36,4],[-8,2],[-8,2]]]);
  source.action(id,'self');ingest();publish();
  assert.deepEqual(shown(),['東3',[[16,2],[72,1],[-44,3],[-44,3]]]);
  source.action(id,'false mahjong');ingest();publish();
  assert.deepEqual(shown(),['東3',[[26,2],[82,1],[-34,3],[-74,4]]]);
  source.action(id,'undo');ingest();publish();
  source.action(id,'undo');ingest();publish();
  assert.deepEqual(shown(),['東2',[[52,1],[-36,4],[-8,2],[-8,2]]]);
  source.action(id,'draw');ingest();publish();
  assert.deepEqual(shown(),['東3',[[52,1],[-36,4],[-8,2],[-8,2]]]);
  const current=shown();
  assert.equal(air.prepare('result',air.current.resultCache[0].id,true).replay,true);
  assert.deepEqual(shown(),current);
  assert.deepEqual(air.vsSnapshot.players.map(p=>p.place),[1,1,1,1]);
  source.action(id,'finish');ingest();publish();
  assert.equal(shown()[0],null);
  assert.deepEqual(ranks([-3,-5,-5,-12]),[1,2,2,4]);
});

test('pre-tour rating uses prior completed games, MaCRa tie points and its ranking tiebreakers',()=>{
  const players=(scores)=>scores.map((gp,index)=>({id:index+1,name:`P${index+1}`,gp}));
  const source=[{id:80,status:'ended',players:players([10,10,-10,-10])},
    {id:90,status:'ended',players:players([-10,-10,10,10])},
    {id:99,status:'ended',players:players([40,20,-20,-40])}];
  const schedule=readSchedule({complete:true,assignments:[{gameId:80,round:2,table:31},
    {gameId:90,round:5,table:11},{gameId:99,round:8,table:15}]});
  const games=catalogue(source,schedule);
  assert.deepEqual(tournamentPoints([50,-10,-10,-10]),[4,1,1,1]);
  assert.deepEqual(tournamentPoints([10,10,10,-30]),[2.333,2.333,2.333,0]);
  const rating=beforeTour(games,schedule,8,2);
  assert.deepEqual(rating.ratings.map(row=>[row.player_id,row.rank,row.tp,row.tp/row.games]),
    [[1,1,3.5,1.75],[2,2,3.5,1.75],[3,3,3.5,1.75],[4,4,3.5,1.75]]);
  assert.equal(beforeTour(games,schedule,2,1).ratings.length,0);
  assert.equal(beforeTour(games,schedule,8,3).below_minimum[0].rank,undefined);
  assert.equal(beforeTour(games.slice(1),schedule,8,1),null);
  assert.equal(beforeTour([...games,{id:5,tournamentRound:null}],schedule,8,1),null);
  assert.equal(beforeTour(games,{...schedule,complete:false},8,1),null);
  assert.throws(()=>readSchedule({complete:true,assignments:[...schedule.assignments,{gameId:100,round:8,table:15}]}),/повторяется/);
});

test('all legacy silhouette assignments retain their identity and have unique stable IDs',()=>{
  assert.deepEqual([0,1,2,3].map(index=>findSilhouette(index)?.id),['strategist','challenger','analyst','riveter']);
  assert.deepEqual(['akagi','saki','ishida-uryu','asuka'].map(old=>findSilhouette(old)?.id),['strategist','challenger','analyst','riveter']);
  assert.equal(findSilhouette('ishida-uryu').facesLeft,true);
  assert.equal(silhouetteFor('ishida-uryu',2).id,'analyst');
  const bearded=findSilhouette('bearded-man');
  for(const side of [null,0,1,2,3]){
    assert.equal(silhouetteFlipped(bearded,side),false);
    assert.equal(silhouetteFlipped(bearded,side,true),true);
  }
});
