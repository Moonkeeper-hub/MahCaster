import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {mcr} from '../public/presentation/mcr.js';
import {riichi} from '../public/presentation/riichi.js';
import {assetPath,getTheme,getLayout,missingAssets} from '../public/shared/theme-registry.js';
import {versusScreen,resultScreen,standingsTable} from '../public/components/program-views.js';
import {tileCodes} from '../public/components/tiles.js';
import {migrateRoundScene} from '../scripts/migrate-round-scene.mjs';
import {absoluteScore,averagePlace} from '../public/presentation/contracts.js';

const players = [
  {id:1,name:'Очень длинное имя <Игрока> для проверки занимаемой области',seat:0,wind:'東',startingWind:'南',score:-10200,place:4},
  {id:2,name:'Игрок 2',seat:1,wind:'南',startingWind:'東',score:53400,place:1},
  {id:3,name:'Игрок 3',seat:2,wind:'西',startingWind:'西',score:37500,place:2},
  {id:4,name:'Игрок 4',seat:3,wind:'北',startingWind:'北',score:19300,place:3},
];
const state = {
  broadcastGameState:{players,riichi:{honba:0,sticks:2}},
  gameKey:'demo',seatMap:{'demo:0':2},handLabel:'南3',
  comments:{2:'Комментарий'},portraits:{1:'kitsune'},portraitFlips:{},
  riichiVisual:{marks:[1,2],tiles:['1m','2p','3s','4z','7z']},
  pendingEvents:[],resultCache:[],games:[],
  vsSnapshot:{
    players,physicalSeats:[2,1,3,4],comments:{2:'Предтуровой комментарий'},portraits:{1:'samurai'},
    ratingBasis:'before-tour',ratings:{ratings:[{player_id:1,rank:7,tp:200,games:4}]},
  },
};

test('Manga resolves common artwork and validates missing required files',async()=>{
  const theme=getTheme('not-installed');
  const manifest=JSON.parse(await readFile(new URL('../assets/manifest.json',import.meta.url)));
  const files=new Set(manifest.map(item=>item.file));
  assert.equal(theme.id,'manga');
  assert.equal(getLayout(theme,'unknown'),'diagonal');
  assert.equal(getLayout(theme,'player-cards'),'player-cards');
  assert.equal(assetPath(theme,'wind.north'),'winds/north.png');
  assert.equal(assetPath(theme,'unknown'),null);
  assert.equal(tileCodes.length,34);
  assert.ok(tileCodes.every(code=>files.has('tiles/'+code+'.svg')));
  assert.deepEqual(missingAssets(theme,files),[]);
  files.delete(assetPath(theme,'round.cloud'));
  files.delete(assetPath(theme,'riichi.lettering'));
  assert.deepEqual(missingAssets(theme,files),['round.cloud']);
});

test('Both adapters expose shared plate and round models with optional Riichi data',()=>{
  assert.equal(mcr.player(state,0).score,53400);
  assert.equal(riichi.player(state,1).accent.declared,true);
  assert.equal(riichi.player(state,0).accent.comment,'Комментарий');
  assert.equal(riichi.player(state,2).accent.declared,false);
  assert.equal(mcr.player(state,0).accent.declared,false);
  assert.equal(mcr.player(state,0).wind,'南');
  assert.equal(riichi.player({...state,seatMap:{}},0).score,-10200);
  assert.deepEqual(riichi.round(state),{label:'南3',indicators:state.riichiVisual.tiles,honba:0,sticks:2});
  assert.deepEqual(mcr.round(state),{label:'南3',indicators:[],honba:0,sticks:0});
});

test('Sport keeps both VS layouts and shares the sticks without importing Manga artwork',()=>{
  const sport=getTheme('sport'), manga=getTheme('manga');
  assert.deepEqual(sport.layouts,manga.layouts);
  assert.equal(assetPath(sport,'honba.stick'),assetPath(manga,'honba.stick'));
  assert.equal(assetPath(sport,'riichi.stick'),assetPath(manga,'riichi.stick'));
  assert.equal(assetPath(sport,'round.cloud'),null);
  for(const adapter of [mcr,riichi]){
    for(const layout of sport.layouts){
      const html=versusScreen(sport,adapter.vs(state),layout);
      assert.match(html,/feature-wind/);
      assert.match(html,/class="vs-mark">VS/);
      assert.doesNotMatch(html,/portrait|<img|>—<\/b>/);
    }
  }
});

test('Shared VS cards preserve the frozen snapshot and keep Pantheon rating separate from game points',()=>{
  const m=mcr.vs(state), r=riichi.vs(state), theme=getTheme('manga');
  assert.equal(m.cards[0].comment,'Предтуровой комментарий');
  assert.equal(m.cards[1].portrait.id,'samurai');
  assert.equal(r.cards[1].rank,7);
  assert.equal(r.cards[1].wind,'南');
  assert.deepEqual(m.cards[1].statistics,[{label:'ТО',value:200},{label:'Среднее ТО',value:'50,00'}]);
  assert.deepEqual(r.cards[1].statistics,[]);
  for(const view of [m,r])for(const layout of theme.layouts){
    const markup=versusScreen(theme,view,layout);
    assert.match(markup,new RegExp('vs-'+layout));
    assert.equal((markup.match(/class="vs-player /g)??[]).length,4);
    assert.match(markup,/&lt;Игрока&gt;/);
  }
  const rating={ratings:[{player_id:1,name:players[0].name,rank:7,tp:200,games:4,averagePlace:2.5}]};
  const table=riichi.standings({...state,ratings:rating});
  assert.deepEqual(table.rows[0].cells,[7,players[0].name,'4','—','2,50']);
  assert.match(standingsTable(table),/Сумма игровых очков/);
  assert.doesNotMatch(standingsTable(table),/Турнирные баллы/);
});

test('Absolute scores use grouped digits and a minus sign, and average places use two decimals',()=>{
  assert.equal(absoluteScore(32400),'32\u00a0400');
  assert.equal(absoluteScore(-1500),'−1\u00a0500');
  assert.equal(absoluteScore(0),'0');
  assert.equal(absoluteScore(null),'—');
  assert.equal(averagePlace(2.5),'2,50');
  assert.equal(averagePlace(undefined),'—');
});

test('Expanded results render every winner, yaku and actual payout from the cached event',()=>{
  const yaku=Array.from({length:24},(_,i)=>({name:'Яку '+(i+1),han:1}));
  const event={id:5,valid:true,outcome:'multiron',round:8,players,loser:3,
    winners:[{winner:1,han:4,fu:30,yaku,dora:2,value:7700},{winner:2,category:'Манган',value:8000}],
    payments:{direct:[{from:3,to:1,amount:7700},{from:3,to:2,amount:8000}],honba:[{from:3,to:1,amount:300}]},
    scores:[-2500,61400,21500,19300],delta:[7700,8000,-16000,0]};
  const input={...state,resultCache:[event]};
  const view=riichi.result(input,5,'result');
  assert.equal(view.winners[0].payments[0].amount,'7700');
  assert.equal(view.payments[0][1][0].amount,'300');
  assert.deepEqual(view.scores.map(row=>row.delta),event.delta);
  const markup=resultScreen(getTheme('manga'),view);
  assert.match(markup,/result-multiple/);
  assert.match(markup,/Яку 24/);
  assert.match(markup,/Манган/);
  assert.equal((markup.match(/class="winner-details"/g)??[]).length,2);
  const draw=riichi.result({...state,resultCache:[{...event,outcome:'draw',winners:[],loser:null,tenpai:[2]}]},5,'result');
  assert.equal(draw.person,null);
  assert.match(draw.lines.join(' '),/Тенпай/);
});

test('Round migration preserves source identity and the cloud anchor for all standard alignments',()=>{
  const round={id:'browser_source',uuid:'round-uuid',name:'Переименованный',settings:{
    url:'http://127.0.0.1:4177/overlay/round',width:144,height:64,fps:30,
  }};
  const alignments=[0,1,2,4,5,6,8,9,10];
  const items=alignments.map(align=>({source_uuid:round.uuid,align,rot:90,
    pos:{x:700,y:310},pos_rel:{x:0,y:0},scale:{x:2,y:.5},crop_left:10,crop_top:4}));
  const input={sources:[round,{id:'scene',settings:{items}}]};
  const result=migrateRoundScene(input,1080);
  assert.equal(result.sources,1);
  assert.equal(result.items,9);
  assert.deepEqual(result.scene.sources[0],{...round,settings:{...round.settings,width:464,height:120}});
  assert.equal(round.settings.width,144);
  const position=(item,width,height)=>{
    const x=(width-item.crop_left)*item.scale.x;
    const y=(height-item.crop_top)*item.scale.y;
    const ax=item.align&1?0:item.align&2?Math.trunc(x):Math.trunc(x/2);
    const ay=item.align&4?0:item.align&8?Math.trunc(y):Math.trunc(y/2);
    return [item.pos.x+ay,item.pos.y-ax].map(Math.round);
  };
  result.scene.sources[1].settings.items.forEach((item,index)=>
    assert.deepEqual(position(item,464,120),position(items[index],144,64)));
  assert.equal(migrateRoundScene(result.scene,1080).sources,0);
  const unsafe=structuredClone(input);
  unsafe.sources[1].settings.items[0].bounds_type=1;
  assert.throws(()=>migrateRoundScene(unsafe,1080),/ручная миграция/);
});
