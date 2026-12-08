import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {PantheonProvider} from '../src/pantheon-provider.js';
import {normalizePantheonGame} from '../src/pantheon-model.js';

const names=['Алексей Демо','Дарья Демо','Евгений Демо','Ольга Демо'];
const seats=names.map((title,i)=>({id:i+100,title,score:27000}));
const points=scores=>seats.map(({id},i)=>({playerId:id,score:scores[i]}));
const table={sessionHash:'synthetic-table-1',tableIndex:7,status:'SESSION_STATUS_INPROGRESS',currentRoundIndex:1,
  players:seats,scores:points([27000,27000,27000,27000])};
const ready={eventId:81,players:seats,state:{dealer:100,roundIndex:1,riichiCount:0,honbaCount:0,finished:false,scores:table.scores}};
const ron={
  sessionHash:table.sessionHash,dealer:100,roundIndex:1,honba:0,riichi:0,
  round:{ron:{roundIndex:1,winnerId:101,loserId:103,han:5,fu:30,yaku:[33,8,991],dora:3,openHand:false}},
  payments:{direct:[{from:103,to:101,amount:8000}],honba:[{from:103,to:101,amount:300}],riichi:[{to:101,amount:1000}]},
  scores:points([27000,36300,27000,18700]),scoresDelta:points([0,9300,0,-8300]),
};
const other={
  ...ron,roundIndex:2,round:{draw:{roundIndex:2,tempai:[101]}},dealer:101,payments:{direct:[{from:100,to:101,amount:1000}]},
  scores:points([26000,37300,27000,18700]),scoresDelta:points([-1000,1000,0,0]),
};

async function listener(fn) {
  const instance=createServer(fn);
  await new Promise(resolve=>instance.listen(0,'127.0.0.1',resolve));
  return {base:'http://127.0.0.1:'+instance.address().port,close:()=>new Promise(resolve=>{instance.closeAllConnections();instance.close(resolve);})};
}
const output=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
const bodyOf=async req=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);return JSON.parse(Buffer.concat(chunks).toString());};
async function mock(t) {
  const calls=[];
  const data={overview:ready,rows:[],observer:false,sanma:false,denied:false,expire:false,loss:false};
  const token='mock-private-token';
  const frey=await listener(async(req,res)=>{
    assert.equal(req.url,'/v2/common.Frey/Authorize');
    assert.equal(req.method,'POST');
    assert.equal(req.headers['x-auth-token'],undefined);
    const body=await bodyOf(req);
    return body.password==='mock-pass'?output(res,200,{personId:100,authToken:token}):
      output(res,401,{code:'unauthenticated',msg:body.password});
  });
  const mimir=await listener(async(req,res)=>{
    const method=req.url.split('/').at(-1);
    const body=await bodyOf(req);
    calls.push({method,body,headers:req.headers});
    assert.equal(req.headers['x-auth-token'],token);
    assert.equal(req.headers['x-current-person-id'],'100');
    if(method!=='GetEvents')assert.equal(req.headers['x-current-event-id'],'81');
    if(data.expire)return output(res,401,{code:'unauthenticated',msg:token});
    if(data.loss){res.destroy();return;}
    const responses={
      GetEvents:{total:1,events:[{id:81,title:'Турнир на тестовом стенде'}]},
      GetGameConfig:{rulesetConfig:{startPoints:27000,withSanma:data.sanma,withMultiYakumans:true,doubleYakuman:[45]}},
      GetTablesState:{tables:[table]},
      GetSessionOverview:data.overview,
      GetAllRounds:{rounds:data.rows},
      GetLastRoundByHash:{round:data.rows.at(-1)},
      GetRatingTable:{list:[{id:101,title:names[1],rating:22.3,gamesPlayed:4},{id:100,title:names[0],rating:-15.5,gamesPlayed:4}]},
      GetObservedTables:{tables:[table]},
      GetObservedTable:{view:{table:{...table,players:data.overview.players},state:data.overview.state,status:table.status},rounds:data.rows},
      GetCurrentSessions:{sessions:[]},
    };
    if(data.denied&&method==='GetSessionOverview')return output(res,403,{code:'permission_denied',msg:token});
    if(!data.observer&&method.startsWith('GetObserved'))return output(res,404,{code:'bad_route',msg:token});
    if(!Object.hasOwn(responses,method))return output(res,500,{});
    output(res,200,responses[method]);
  });
  t.after(async()=>{await Promise.all([frey.close(),mimir.close()]);});
  const options={freyUrl:frey.base,mimirUrl:mimir.base};
  return {data,calls,options};
}

test('Pantheon uses separate service origins and reads eligible tables, history and ratings without exposing credentials',async t=>{
  const {data,calls,options}=await mock(t);
  const api=new PantheonProvider(options);
  await assert.rejects(api.login('demo@example.test','sentinel-secret'),err=>err.status===401&&!err.message.includes('sentinel-secret'));
  assert.deepEqual(await api.login('demo@example.test','mock-pass'),{id:100});
  assert.equal((await api.event())[0].id,81);
  assert.equal((await api.listGames(81)).games[0].id,table.sessionHash);
  await assert.rejects(api.game('unlisted',81),err=>err.status===403);
  const game=await api.game(table.sessionHash,81);
  assert.equal(game.round.kanji,'東1');
  assert.equal(game.players[0].score,27000);
  data.rows=[ron,other];
  data.overview={...ready,players:[...seats].reverse(),state:{...ready.state,dealer:101,roundIndex:2,honbaCount:1,
    riichiCount:2,scores:other.scores}};
  const next=await api.game(table.sessionHash,81);
  assert.deepEqual(next.players.map(p=>p.id),game.players.map(p=>p.id));
  assert.deepEqual(next.players.map(p=>p.wind),['北','東','南','西']);
  assert.equal(next.riichi.sticks,2);
  assert.deepEqual(next.entries[0].winners[0].yaku.map(y=>y.name),['Риичи','Пинфу','Яку №991']);
  assert.deepEqual(api.diagnostics.unknownYaku,[991]);
  assert.equal(next.entries[0].winners[0].category,'Манган');
  assert.equal(next.entries[0].winners[0].value,8000);
  assert.equal(next.entries[0].delta[1],9300);
  assert.deepEqual(next.entries[1].tenpai,[101]);
  data.rows=[ron,Object.fromEntries(Object.entries(other).reverse())];
  await api.game(table.sessionHash,81);
  assert.equal(calls.filter(c=>c.method==='GetAllRounds').length,2);
  assert.equal(calls.filter(c=>c.method==='GetObservedTables').length,1);
  assert.deepEqual((await api.ratings(81)).ratings.map(r=>r.tp),[22.3,-15.5]);
  data.loss=true;
  await assert.rejects(api.game(table.sessionHash,81),err=>err.retryable===true);
  data.loss=false;data.denied=true;
  await assert.rejects(api.game(table.sessionHash,81),err=>err.status===403&&!err.message.includes('mock-private-token'));
  data.denied=false;
  await api.game(table.sessionHash,81);
  data.expire=true;
  await assert.rejects(api.game(table.sessionHash,81),err=>err.status===401);
  const count=api.totalRequests;
  await assert.rejects(api.game(table.sessionHash,81),err=>err.status===401);
  assert.equal(api.totalRequests,count);
  assert.doesNotMatch(JSON.stringify(api.metrics),/mock-pass|mock-private-token|synthetic-table-1/);
});

test('observer methods are optional and sanma is rejected before selecting any table',async t=>{
  const {data,calls,options}=await mock(t);
  data.observer=true;
  const api=new PantheonProvider(options);
  await api.login('demo@example.test','mock-pass');
  await api.listGames(81);
  assert.equal((await api.game(table.sessionHash,81)).players.length,4);
  assert.ok(calls.some(c=>c.method==='GetObservedTable'));
  assert.ok(!calls.some(c=>c.method==='GetAllRounds'));
  data.sanma=true;
  const other=new PantheonProvider(options);
  await other.login('demo@example.test','mock-pass');
  await assert.rejects(other.listGames(81),/санма/);
});

test('multiple winners, unknown yaku, yakuman and omitted payments are preserved without invented values',()=>{
  const multi={...ron,round:{multiron:{loserId:103,roundIndex:1,wins:[
    {winnerId:101,yaku:[45],han:13,fu:40},{winnerId:102,yaku:[23],han:1,fu:30,openHand:true,akadora:2},
  ]}},payments:undefined};
  const game=normalizePantheonGame({...table,id:table.sessionHash},ready,[multi],
    {withMultiYakumans:true,doubleYakuman:[45],startPoints:27000});
  const [a,b]=game.entries[0].winners;
  assert.equal(a.category,'2× якуман');assert.equal(a.han,null);assert.equal(a.value,null);
  assert.equal(b.open,true);assert.equal(b.akadora,2);
  assert.deepEqual(game.entries[0].payments.direct,[]);
  assert.throws(()=>normalizePantheonGame(table,{...ready,players:seats.slice(0,3)},[],{},null),/четыре/);
});

test('MahCaster server can connect Pantheon using configured service addresses and return to MCR',async t=>{
  const {options,data}=await mock(t);
  const release=await listener((req,res)=>res.end());
  const base=release.base;
  await release.close();
  const temp=await fs.mkdtemp(join(tmpdir(),'mahcaster-pantheon-'));
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:new URL(base).port,
    BROADCAST_DATA:join(temp,'local.json')},windowsHide:true,stdio:'ignore'});
  t.after(async()=>{const exit=new Promise(resolve=>child.once('exit',resolve));child.kill();await exit;await fs.rm(temp,{recursive:true,force:true});});
  for(let i=0;i<100;i++){if(await fetch(base+'/api/identity').then(r=>r.ok).catch(()=>false))break;await sleep(20);}
  const state=()=>fetch(base+'/api/state').then(r=>r.json());
  const post=async value=>{
    const response=await fetch(base+'/api/command',{method:'POST',
      headers:{origin:base,'Content-Type':'application/json'},body:JSON.stringify(value)});
    assert.equal(response.status,200,await response.text());
  };
  await post({type:'connect-pantheon',...options,email:'demo@example.test',password:'mock-pass'});
  await post({type:'event',eventId:81});
  await post({type:'select',gameId:table.sessionHash});
  const active=await state();
  assert.equal(active.provider,'pantheon');assert.equal(active.ruleset,'riichi');
  assert.doesNotMatch(JSON.stringify(active),/mock-pass|mock-private-token/);
  data.rows=[ron];data.overview={...ready,state:{...ready.state,scores:ron.scores}};
  await post({type:'settings',values:{gamePoll:1}});
  for(let i=0;i<100&&!(await state()).pendingEvents.length;i++)await sleep(25);
  assert.equal((await state()).pendingEvents[0].snapshot.outcome,'ron');
  await post({type:'mode',mode:'demo',ruleset:'mcr'});
  assert.equal((await state()).provider,'demo');
  assert.equal((await state()).pendingEvents.length,0);
  assert.doesNotMatch(await fs.readFile(join(temp,'local.json'),'utf8'),/mock-pass|mock-private-token/);
});
