import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createRequire} from 'node:module';
import vm from 'node:vm';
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
  const data={overview:ready,rows:[],observer:false,sanma:false,denied:false,expire:false,loss:false,
    tables:[table],events:[{id:81,title:'Турнир на тестовом стенде'}],sessions:new Map(),roundsByGame:new Map(),
    finished:[],ratings:[{id:101,title:names[1],rating:22.3,gamesPlayed:4},{id:100,title:names[0],rating:-15.5,gamesPlayed:4}]};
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
      GetEvents:{total:data.events.length,events:data.events},
      GetGameConfig:{rulesetConfig:{startPoints:27000,withSanma:data.sanma,withMultiYakumans:true,doubleYakuman:[45]}},
      GetTablesState:{tables:data.tables},
      GetSessionOverview:data.sessions.get(body.sessionHash)??data.overview,
      GetAllRounds:{rounds:data.roundsByGame.get(body.sessionHash)??data.rows},
      GetLastRoundByHash:{round:data.rows.at(-1)},
      GetRatingTable:{list:data.ratings},
      GetLastGames:{totalGames:data.finished.length,games:data.finished.slice(body.offset,body.offset+body.limit)},
      GetObservedTables:{tables:[table]},
      GetObservedTable:{view:{table:{...table,players:data.overview.players},state:data.overview.state,status:table.status},rounds:data.rows},
      GetCurrentSessions:{sessions:[]},
    };
    if(data.denied&&method==='GetSessionOverview')return output(res,403,{code:'permission_denied',msg:token});
    if(data.denyFinished&&method==='GetLastGames')return output(res,403,{code:'permission_denied'});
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

test('Pantheon batches completed results, caches history and preserves the official order and tied places',async t=>{
  const {data,calls,options}=await mock(t);
  const api=new PantheonProvider(options);
  await api.login('demo@example.test','mock-pass');
  data.ratings=[
    {id:101,title:names[1],rating:22.3,avgScore:7.43,avgPlace:1,gamesPlayed:3},
    {id:100,title:names[0],rating:22.3,avgScore:5.575,avgPlace:2.5,gamesPlayed:4},
    {id:102,title:names[2],rating:-2.3,avgPlace:0,gamesPlayed:0},
  ];
  data.finished=[4,3,2,1].map((place,index)=>({sessionHash:'finished-'+index,finalResults:[
    {playerId:100,score:[-1500,24000,30000,47500][index],place,ratingDelta:555},
    ...(index<2?[{playerId:101,score:40000,place:1}]:[]),
  ]}));
  const requests=()=>calls.filter(call=>call.method==='GetLastGames');
  const first=(await api.ratings(81)).ratings;
  assert.deepEqual(first.map(row=>row.player_id),[101,100,102]);
  assert.deepEqual(first.map(row=>row.ratingPlace),['1-2','1-2',3]);
  assert.deepEqual(first.map(row=>row.games),[2,4,0]);
  assert.deepEqual(first.map(row=>row.completedGameScore),[80000,100000,null]);
  assert.deepEqual(first.map(row=>row.averagePlace),[1,2.5,null]);
  assert.deepEqual(requests()[0].body,{eventIdList:[81],limit:30,offset:0,orderBy:'id',order:'asc'});
  assert.deepEqual((await api.ratings(81)).ratings,first);
  assert.equal(requests().length,1);
  data.finished.push({sessionHash:'finished-4',finalResults:[{playerId:100,score:0,place:4}]});
  data.ratings[1].gamesPlayed=5;
  const updated=(await api.ratings(81)).ratings[1];
  assert.equal(updated.completedGameScore,100000);
  assert.equal(updated.averagePlace,2.8);
  assert.equal(requests().length,2);
  data.ratings[1].gamesPlayed=6;
  data.denyFinished=true;
  const unavailable=(await api.ratings(81)).ratings[1];
  assert.deepEqual([unavailable.games,unavailable.averagePlace,unavailable.completedGameScore],[null,null,null]);
  assert.equal(requests().length,3);
  await api.ratings(81);
  assert.equal(requests().length,3);
});

test('Pantheon reads each history page once and skips history when the opening was cancelled',async t=>{
  const {data,calls,options}=await mock(t);
  const api=new PantheonProvider(options);
  await api.login('demo@example.test','mock-pass');
  data.ratings=[{id:100,title:names[0],rating:12,gamesPlayed:31,avgPlace:2}];
  data.finished=Array.from({length:31},(_,index)=>({sessionHash:'batch-'+index,
    finalResults:[{playerId:100,score:23000,place:2}]}));
  const requests=()=>calls.filter(call=>call.method==='GetLastGames');
  assert.equal((await api.ratings(81,{isOpen:()=>false})).ratings[0].completedGameScore,null);
  assert.equal(requests().length,0);
  assert.equal((await api.ratings(81)).ratings[0].completedGameScore,713000);
  assert.deepEqual(requests().map(call=>call.body.offset),[0,30]);
  assert.equal(calls.some(call=>call.method==='GetPlayerStats'),false);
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

test('Unsupported observer is probed again only after authentication',async t=>{
  const {calls,options}=await mock(t);
  const api=new PantheonProvider(options);
  await api.login('demo@example.test','mock-pass');
  await api.listTables(81);
  await api.listTables(81);
  const probes=()=>calls.filter(call=>call.method==='GetObservedTables').length;
  assert.equal(probes(),1);
  await api.login('demo@example.test','mock-pass');
  await api.listTables(81);
  assert.equal(probes(),2);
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

test('MahCaster opens Pantheon standings on demand, keeps the VS snapshot and returns to MCR',async t=>{
  const {options,data,calls}=await mock(t);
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
  const ratingCalls=()=>calls.filter(call=>['GetRatingTable','GetLastGames'].includes(call.method)).map(call=>call.method);
  await post({type:'refresh-ratings'});
  await post({type:'show',target:'preview',key:'vs'});
  assert.deepEqual(ratingCalls(),['GetLastGames']);
  data.ratings[0].gamesPlayed=1;
  data.ratings[0].avgPlace=2;
  data.finished=[{sessionHash:'prior-final',finalResults:[{playerId:101,score:29500,place:2}]}];
  await post({type:'show',target:'preview',key:'standings'});
  const withRating=await state();
  assert.equal(withRating.ratings.ratings[0].completedGameScore,29500);
  assert.deepEqual(withRating.vsSnapshot,active.vsSnapshot);
  assert.deepEqual(ratingCalls(),['GetLastGames','GetRatingTable','GetLastGames']);
  await post({type:'refresh-ratings'});
  assert.deepEqual(ratingCalls(),['GetLastGames','GetRatingTable','GetLastGames','GetRatingTable']);
  await post({type:'hide',target:'preview'});
  data.rows=[ron];data.overview={...ready,state:{...ready.state,scores:ron.scores}};
  await post({type:'settings',values:{gamePoll:1}});
  for(let i=0;i<100&&!(await state()).pendingEvents.length;i++)await sleep(25);
  assert.equal((await state()).pendingEvents[0].snapshot.outcome,'ron');
  assert.deepEqual(ratingCalls(),['GetLastGames','GetRatingTable','GetLastGames','GetRatingTable']);
  await post({type:'mode',mode:'demo',ruleset:'mcr'});
  assert.equal((await state()).provider,'demo');
  assert.equal((await state()).pendingEvents.length,0);
  assert.doesNotMatch(await fs.readFile(join(temp,'local.json'),'utf8'),/mock-pass|mock-private-token/);
});

test('Pantheon archive lists all sessions and uses confirmed tours without mixing results or polling historical tables',async t=>{
  const {options,data,calls}=await mock(t);
  data.events[0].finished=true;
  const schedule={complete:true,assignments:[]};
  for(let turn=1;turn<=3;turn++){
    for(let tableNo=1;tableNo<=2;tableNo++){
      const sessionHash=`finished-${turn}-${tableNo}`;
      const result=[30000+turn*1000+tableNo*100,25000,25000,20000-turn*1000-tableNo*100];
      const round=tableNo===1?ron:other;
      schedule.assignments.push({sessionHash,round:turn,table:tableNo});
      data.finished.push({sessionHash,date:`2026-01-17 1${turn}:00:00`,players:seats,
        finalResults:points(result).map((score,index)=>({...score,place:index+1}))});
      data.sessions.set(sessionHash,{...ready,tableIndex:tableNo,state:{...ready.state,finished:true,scores:points(result)}});
      data.roundsByGame.set(sessionHash,[{...round,sessionHash,scores:points(result)}]);
    }
  }
  // The spectator endpoint exposes only the two most recent tables.
  data.tables=data.finished.slice(-2).map((game,index)=>({...table,sessionHash:game.sessionHash,
    tableIndex:index+1,status:'SESSION_STATUS_FINISHED'}));
  data.ratings=seats.map(player=>({id:player.id,title:player.title,gamesPlayed:6,rating:1}));
  const reserve=await listener((req,res)=>res.end());
  const base=reserve.base;
  await reserve.close();
  const dir=await fs.mkdtemp(join(tmpdir(),'mahcaster-pantheon-archive-'));
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:new URL(base).port,
    BROADCAST_DATA:join(dir,'local.json')},windowsHide:true,stdio:'ignore'});
  t.after(async()=>{const exit=new Promise(resolve=>child.once('exit',resolve));child.kill();await exit;await fs.rm(dir,{recursive:true,force:true});});
  for(let i=0;i<100;i++){if(await fetch(base+'/api/identity').then(r=>r.ok).catch(()=>false))break;await sleep(25);}
  const read=()=>fetch(base+'/api/state').then(r=>r.json());
  const post=async value=>{
    const response=await fetch(base+'/api/command',{method:'POST',
      headers:{origin:base,'Content-Type':'application/json'},body:JSON.stringify(value)});
    assert.equal(response.status,200,await response.text());
  };
  const requests=method=>calls.filter(call=>call.method===method);
  await post({type:'connect-pantheon',...options,email:'demo@example.test',password:'mock-pass'});
  await post({type:'event',eventId:81});
  let state=await read();
  assert.equal(state.liveSetup.events[0].finished,true);
  assert.equal(state.liveSetup.historyComplete,true);
  assert.equal(state.liveSetup.games.length,6);
  assert.ok(state.liveSetup.games.every(game=>game.tournamentRound===null));
  assert.equal(state.liveSetup.games.find(game=>game.id==='finished-1-2').table,null);
  assert.equal(requests('GetObservedTables').length,1);
  assert.equal(requests('GetAllRounds').length,0);
  assert.equal(requests('GetLastGames').length,1);
  await post({type:'select',gameId:'finished-1-2'});
  assert.equal((await read()).manualTable,2);
  assert.equal((await read()).manualRound,null);
  await post({type:'schedule',schedule});
  assert.deepEqual([...new Set((await read()).liveSetup.games.map(game=>game.tournamentRound))].sort(),[1,2,3]);
  if(process.env.MACRA_TEST_JSDOM){
    const {JSDOM}=createRequire(import.meta.url)(process.env.MACRA_TEST_JSDOM);
    const url=base+'/control';
    const dom=new JSDOM(await fetch(url).then(r=>r.text()),{url,runScripts:'outside-only',pretendToBeVisual:true});
    const {window}=dom,{document}=window;
    const sockets=[];
    window.WebSocket=class extends WebSocket{
      constructor(...args){super(...args);sockets.push(this);}
    };
    window.scrollTo=()=>{};
    const modules=new Map();
    const load=(file,parent)=>{
      const id=new URL(file,parent?.identifier??url).href;
      if(!modules.has(id))modules.set(id,fetch(id).then(async response=>{
        assert.ok(response.ok,id);
        return new vm.SourceTextModule(await response.text(),{identifier:id,context:dom.getInternalVMContext()});
      }));
      return modules.get(id);
    };
    try {
      const entry=await load('/app.js');
      await entry.link(load);
      await entry.evaluate();
      for(let i=0;i<80&&!document.querySelector('#round option[value="3"]');i++)await sleep(25);
      for(const turn of ['1','2','3']){
        const select=document.querySelector('#round');
        select.value=turn;
        select.dispatchEvent(new window.Event('change',{bubbles:true}));
        const options=[...document.querySelectorAll('#game option')].slice(1);
        assert.deepEqual(options.map(option=>option.value),[`finished-${turn}-1`,`finished-${turn}-2`]);
        assert.ok(options.every(option=>option.textContent.includes('завершена')));
      }
    } finally {
      for(const socket of sockets){socket.onclose=null;socket.close();}
      window.close();
    }
  }
  await post({type:'settings',values:{animations:false,gamePoll:1,resultAutoShow:true}});
  await post({type:'select',gameId:'finished-2-1'});
  state=await read();
  assert.equal(state.game.status,'ended');
  assert.equal(state.manualRound,2);
  assert.equal(state.manualTable,1);
  assert.equal(state.vsSnapshot.ratings.ratings.find(row=>row.player_id===100).completedGameScore,62300);
  assert.equal(state.vsSnapshot.ratings.ratings.find(row=>row.player_id===101).averagePlace,2);
  assert.equal(state.vsSnapshot.ratings.ratings[0].rank,undefined);
  assert.deepEqual(state.pendingEvents,[]);
  assert.equal(state.diagnostics.cycles.game,false);
  assert.equal(state.resultCache[0].outcome,'ron');
  assert.deepEqual(state.resultCache[0].payments.direct,ron.payments.direct);
  const final=state.broadcastGameState.players;
  await post({type:'show',key:'result',resultId:state.resultCache[0].id});
  await post({type:'hide'});
  const exit=(await read()).programState;
  if(exit.phase==='exiting')await post({type:'exit-complete',target:'program',commandId:exit.commandId});
  assert.deepEqual((await read()).broadcastGameState.players,final);
  await post({type:'select',gameId:'finished-3-2'});
  state=await read();
  assert.equal(state.manualRound,3);
  assert.equal(state.manualTable,2);
  assert.equal(state.resultCache.length,1);
  assert.equal(state.resultCache[0].gameId,'finished-3-2');
  assert.equal(state.resultCache[0].outcome,'draw');
  assert.deepEqual(state.riichiVisual,{marks:[],tiles:[]});
  const overviews=requests('GetSessionOverview').length;
  await sleep(1450);
  assert.equal(requests('GetSessionOverview').length,overviews);
  assert.deepEqual(requests('GetAllRounds').map(call=>call.body.sessionHash),[
    'finished-1-2','finished-2-1','finished-3-2',
  ]);
  assert.equal(requests('GetLastRoundByHash').length,0);
  data.roundsByGame.set('finished-3-2',[{...other,sessionHash:'finished-3-2'},{...ron,sessionHash:'finished-3-2'}]);
  await post({type:'sync'});
  state=await read();
  assert.equal(state.resultCache.length,2);
  assert.deepEqual(state.pendingEvents,[]);
  assert.equal(state.programState.type,null);
  assert.equal(requests('GetAllRounds').length,4);
  await post({type:'show',target:'preview',key:'standings'});
  assert.equal(requests('GetLastGames').length,1);
  state=await read();
  assert.equal(state.ratings.ratings[0].games,6);
  const metric=method=>state.diagnostics.endpoints[`/v2/common.Mimir/${method}`];
  assert.equal(metric('GetAllRounds').count,requests('GetAllRounds').length);
  assert.equal(metric('GetLastGames').count,1);
  assert.equal(metric('GetObservedTables').errors,1);
  assert.equal(metric('GetLastRoundByHash'),undefined);
  assert.doesNotMatch(await fs.readFile(join(dir,'local.json'),'utf8'),/mock-pass|mock-private-token/);
});
