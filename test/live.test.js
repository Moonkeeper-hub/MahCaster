import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import http from 'node:http';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {setTimeout as delay} from 'node:timers/promises';
import {MacraApiProvider} from '../src/providers.js';
import WebSocket from 'ws';

const user={id:81,name:'OBS Observer'};
const email='observer@example.test';
const password='fixture-password-never-log';
const token='fixture-session-never-log';
const rotated='fixture-rotated-never-log';
const players=['East','South','West','North'].map((name,i)=>({id:i+201,name}));
const winds=['東','南','西','北'];
const liveView={id:17,status:'live',round:{num:1,kanji:'東1'},log_size:0,rules:{hands:16,min_hand:8},
  player_scores:players.map((player,i)=>({...player,wind:winds[i],score:0})),log:{id:17,players,round_logs:[],undone:[]}};
const liveItem={id:17,status:'live',round:liveView.round,hands:16,players:players.map((player,i)=>({...player,gp:0,wind:winds[i]}))};
const endedItem={id:19,status:'ended',round:null,players:players.map(player=>({...player,gp:0}))};
const events=[{id:42,name:'Current tournament',type:'tournament',finished_at:null,settings:{min_rating_games:1}},
  {id:43,name:'Past tournament',type:'tournament',finished_at:'2026-03-19T13:00:00Z'}];

async function listen(server){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function mockMacra(t, {eventList=events}={}){
  const calls=[];
  const behavior={denyList:false,gameError:null,profileError:null,gameEnded:false,slowLogin:false,earlierGames:[],emptyGames:false};
  const server=http.createServer(async(req,res)=>{
    calls.push({method:req.method,url:req.url,cookie:req.headers.cookie});
    const url=new URL(req.url,'http://fixture');
    const send=(status,value,headers={})=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',...headers});
      res.end(JSON.stringify(value));
    };
    const legacy='token=; Path=/; Domain=macra.pro; Max-Age=0; Secure; HttpOnly; SameSite=None';
    const cookie=value=>`token=${value}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax`;
    if(url.pathname==='/auth/login'){
      assert.equal(req.method,'POST');
      const chunks=[];
      for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks));
      if(body.email!==email||body.password!==password)return send(400,{error:'bad_credentials'});
      if(behavior.slowLogin)await delay(250);
      return send(200,user,{'Set-Cookie':[cookie(token),legacy]});
    }
    assert.equal(req.method,'GET');
    if(url.pathname==='/api/profile'){
      if(behavior.profileError||req.headers.cookie!==`token=${token}`)return send(401,{error:'session_expired'},
        {'Set-Cookie':['token=; Path=/; Max-Age=0; HttpOnly',legacy]});
      return send(200,user,{'Set-Cookie':[legacy,cookie(rotated)]});
    }
    if(req.headers.cookie!==`token=${rotated}`)return send(401,{error:'login_required'});
    if(url.pathname==='/api/event')return send(200,eventList);
    if(/^\/api\/event\/(42|43)\/games$/.test(url.pathname)){
      if(behavior.denyList)return send(403,{error:'event_forbidden'});
      assert.equal(url.searchParams.get('limit'),'50');
      assert.equal(url.searchParams.get('offset'),'0');
      const status=url.searchParams.get('status');
      const games=status==='live'?[liveItem]:url.pathname.includes('/43/')?[endedItem]:behavior.earlierGames;
      return send(200,{games:behavior.emptyGames?[]:games,has_more:false});
    }
    if(url.pathname==='/api/event/42/game/17/live'){
      if(behavior.gameError==='network')return req.socket.destroy();
      if(behavior.gameError===401)return send(401,{error:'session_expired'},{'Set-Cookie':['token=; Path=/; Max-Age=0; HttpOnly',legacy]});
      if(behavior.gameError===404)return send(404,{error:'game_not_found'});
      if(behavior.gameEnded)return send(404,{error:'game_not_live'});
      return send(200,liveView);
    }
    if(url.pathname==='/api/event/42/game/17/status')return send(200,{id:17,status:'ended'});
    const ended=url.pathname.match(/^\/api\/event\/(?:43\/game\/19|42\/game\/17)\/(result|logs)$/);
    if(ended){
      const gameId=url.pathname.includes('/43/')?19:17;
      return send(200,ended[1]==='logs'?{id:gameId,players,round_logs:null,undone:null}:
        {id:gameId,finished_at:'2026-03-19T13:00:00Z',player_results:endedItem.players.map(player=>({...player,tp:1.75}))});
    }
    return send(404,{error:'event_not_found'});
  });
  const base=await listen(server);
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {base,calls,behavior};
}

async function waitFor(check, timeout=8000){
  const expires=Date.now()+timeout;
  do{
    try {const value=await check();if(value)return value;}catch(error){if(error.code!=='ECONNREFUSED'&&error.cause?.code!=='ECONNREFUSED')throw error;}
    await delay(50);
  }while(Date.now()<expires);
  assert.fail('Timed out waiting for expected Broadcast state');
}

async function broadcast(t, previousState){
  const tmp=await mkdtemp(path.join(os.tmpdir(),'macra-live-'));
  const data=path.join(tmp,'state.json');
  await writeFile(data,previousState??JSON.stringify({stateVersion:2,eventId:991,gameId:990,settings:{gamePoll:1,animations:false}}));
  const probe=http.createServer();
  const base=await listen(probe);
  await new Promise(resolve=>probe.close(resolve));
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:new URL(base).port,BROADCAST_DATA:data},stdio:['ignore','pipe','pipe']});
  let output='';
  child.stdout.on('data',chunk=>{output+=chunk;});
  child.stderr.on('data',chunk=>{output+=chunk;});
  t.after(async()=>{
    if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited;}
    await rm(tmp,{recursive:true,force:true});
  });
  const state=async()=>await (await fetch(`${base}/api/state`)).json();
  const command=async(body,expected=200)=>{
    const response=await fetch(`${base}/api/command`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const json=await response.json();
    assert.equal(response.status,expected,JSON.stringify(json));
    return json;
  };
  await waitFor(async()=>(await fetch(`${base}/api/identity`)).ok);
  return {base,state,command,connect:(mock,expected=200,pass=password)=>command({type:'connect',url:mock.base,email,password:pass},expected),
    select:(gameId,expected=200)=>command({type:'select',gameId,round:2,table:3},expected),data,output:()=>output};
}

test('Live follows login, profile and tournaments before explicit event and game selection',async t=>{
  const mock=await mockMacra(t);
  const app=await broadcast(t);
  const initial=await app.state();
  assert.equal(initial.eventId,1);
  mock.behavior.slowLogin=true;
  const connect=app.connect(mock);
  await waitFor(async()=>(await app.state()).liveSetup.stage==='authenticating');
  await connect;
  let current=await app.state();
  assert.equal(current.mode,'demo');
  assert.equal(current.liveSetup.eventId,null);
  assert.deepEqual(current.liveSetup.events.map(item=>item.id),[42,43]);
  assert.deepEqual(mock.calls.map(call=>call.url),['/auth/login','/api/profile','/api/event']);
  assert.equal(mock.calls[1].cookie,`token=${token}`);
  assert.equal(mock.calls[2].cookie,`token=${rotated}`);
  await app.command({type:'event',eventId:991},400);
  await app.command({type:'event',eventId:42});
  await app.select(990,400);
  assert.ok(mock.calls.every(call=>!call.url.includes('/game/')));
  await app.select(17);
  current=await app.state();
  assert.equal(current.mode,'live');
  assert.equal(current.game.id,17);
  assert.equal(current.liveSetup.stage,'connected');
  assert.ok(current.gameKey.endsWith(':42:17'));
  assert.equal(current.diagnostics.requests.at(-1).url,`${mock.base}/api/event/42/game/17/live`);
  assert.ok(current.diagnostics.endpoints['/api/event/:id/games']);
  await app.command({type:'mode',mode:'demo'});
  current=await app.state();
  assert.equal(current.mode,'demo');
  assert.equal(current.gameId,initial.gameId);
  assert.equal(current.liveSetup.events.length,0);
  assert.doesNotMatch(JSON.stringify(current)+await readFile(app.data,'utf8')+app.output(),/fixture-(password|session|rotated)-never-log/);
});

test('wrong password, empty list, denied event and expired session preserve on-air state',async t=>{
  const mock=await mockMacra(t);
  const empty=await mockMacra(t,{eventList:[]});
  const app=await broadcast(t);
  await app.command({type:'show',key:'vs'});
  await waitFor(async()=>(await app.state()).programState.phase==='visible');
  const before=await app.state();
  const rejection=await app.connect(mock,400,'wrong');
  assert.match(rejection.error,/Неверный email/);
  let current=await app.state();
  assert.equal(current.diagnostics.requests[0].status,400);
  assert.equal(current.liveSetup.stage,'error');
  assert.equal(mock.calls.length,1);
  await app.connect(empty);
  assert.deepEqual((await app.state()).liveSetup.events,[]);
  assert.equal(empty.calls.length,3);
  mock.behavior.profileError=true;
  await app.connect(mock,400);
  assert.equal((await app.state()).diagnostics.requests.at(-1).status,401);
  mock.behavior.profileError=false;
  await app.connect(mock);
  mock.behavior.denyList=true;
  await app.command({type:'event',eventId:42},400);
  current=await app.state();
  assert.equal(current.diagnostics.requests.at(-1).status,403);
  assert.equal(current.diagnostics.requests.at(-1).retryAt,null);
  assert.deepEqual(current.programState,before.programState);
  assert.deepEqual(current.broadcastGameState,before.broadcastGameState);
});

test('ended tournament reads results and logs, server change isolates identical IDs',async t=>{
  const first=await mockMacra(t);
  const second=await mockMacra(t);
  const app=await broadcast(t);
  await app.connect(first);
  await app.command({type:'event',eventId:43});
  await app.select(19);
  const before=await app.state();
  assert.equal(before.game.status,'ended');
  assert.deepEqual(first.calls.slice(3).map(call=>call.url),['/api/event/43/games?status=ended&limit=50&offset=0',
    '/api/event/43/game/19/result','/api/event/43/game/19/logs']);
  await app.connect(second);
  await app.select(19,400);
  assert.equal((await app.state()).liveSetup.eventId,null);
  assert.equal(second.calls.length,3);
  assert.equal(second.calls[0].cookie,undefined);
  await app.command({type:'event',eventId:43});
  await app.select(19);
  assert.notEqual((await app.state()).gameKey,before.gameKey);
});

test('a visible event with no games keeps Demo on air and cannot select or poll a game',async t=>{
  const mock=await mockMacra(t);
  mock.behavior.emptyGames=true;
  const app=await broadcast(t);
  await app.connect(mock);
  await app.command({type:'event',eventId:42});
  const current=await app.state();
  assert.deepEqual(current.liveSetup.games,[]);
  assert.equal(current.mode,'demo');
  await app.select(17,400);
  assert.ok(mock.calls.every(call=>!call.url.includes('/game/')));
});

test('operator panel displays an inline login rejection and reaches Live after explicit choices',{
  skip:!process.env.MACRA_TEST_JSDOM
},async t=>{
  const mock=await mockMacra(t);
  mock.behavior.earlierGames=[{...endedItem,id:21},{...endedItem,id:22}];
  const app=await broadcast(t);
  const {JSDOM}=createRequire(import.meta.url)(process.env.MACRA_TEST_JSDOM);
  const documentUrl=`${app.base}/control`;
  const html=await (await fetch(documentUrl)).text();
  const dom=new JSDOM(html,{url:documentUrl,runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom,{document}=window;
  const sockets=[];
  window.WebSocket=class extends WebSocket {
    constructor(url){super(url);sockets.push(this);}
  };
  window.AbortSignal=AbortSignal;
  window.fetch=(url,options)=>fetch(new URL(url,documentUrl),options);
  window.scrollTo=()=>{};
  t.after(()=>{for(const socket of sockets){socket.onclose=null;socket.terminate();}window.close();});
  const modules=new Map();
  const load=(file,parent)=>{
    const url=new URL(file,parent?.identifier??documentUrl).href;
    if(!modules.has(url)){
      modules.set(url,(async()=>{
        const response=await fetch(url);
        assert.ok(response.ok,`Cannot load browser module ${url}: ${response.status}`);
        return new vm.SourceTextModule(await response.text(),{context:dom.getInternalVMContext(),identifier:url});
      })());
    }
    return modules.get(url);
  };
  const module=await load('/app.js');
  await module.link(load);
  await module.evaluate();
  await waitFor(()=>document.querySelector('#connect'));
  const enter=secret=>{
    const form=document.querySelector('#connect');
    form.elements.url.value=mock.base;
    form.elements.email.value=email;
    form.elements.password.value=secret;
    form.requestSubmit();
  };
  enter('wrong password');
  await waitFor(()=>!document.querySelector('#macra-connection-error').hidden &&
    document.querySelector('#macra-connection-error').textContent.includes('Неверный email'));
  enter(password);
  await waitFor(()=>document.querySelector('#event option[value="42"]'));
  const event=document.querySelector('#event');
  event.value='42';
  event.dispatchEvent(new window.Event('change',{bubbles:true}));
  await waitFor(()=>document.querySelector('#round option[value="unassigned"]'));
  assert.equal(document.querySelector('#select').disabled,true);
  const select=(id,value)=>{
    const field=document.getElementById(id);
    field.value=value;
    field.dispatchEvent(new window.Event(id==='round'?'change':'input',{bubbles:true}));
  };
  select('round','unassigned');
  assert.equal(document.querySelector('#select').disabled,true);
  assert.ok(document.querySelector('#game option[value="17"]'));
  const schedule=document.querySelector('#schedule-json');
  schedule.value=JSON.stringify({complete:false,assignments:[{gameId:21,round:2,table:12},{gameId:22,round:2,table:15},{gameId:17,round:6,table:9}]});
  document.querySelector('#import-schedule').click();
  await waitFor(()=>document.querySelector('#round option[value="6"]'));
  select('round','2');
  assert.ok(document.querySelector('#game option[value="21"]')?.textContent.includes('Стол 12'));
  select('game','21');
  assert.equal(document.querySelector('#select').disabled,false);
  select('game','22');
  assert.ok(document.querySelector('#game').selectedOptions[0].textContent.includes('Стол 15'));
  select('round','6');
  assert.equal(document.querySelector('#select').disabled,true);
  assert.ok(document.querySelector('#game option[value="17"]')?.textContent.includes('Стол 9'));
  select('game','17');
  document.querySelector('#select').click();
  await waitFor(()=>document.querySelector('#macra-connection-state').textContent==='Live подключён');
  assert.equal((await app.state()).game.id,17);
  assert.equal(document.querySelector('#connect').elements.password.value,'');
});

test('schedule assigns sparse tours and tables, freezes the previous rating and restores selection on reconnect',async t=>{
  const mock=await mockMacra(t);
  mock.behavior.earlierGames=[{...endedItem,id:21,players:players.map((player,index)=>({...player,gp:[30,20,-10,-40][index]}))}];
  const app=await broadcast(t);
  await app.connect(mock);
  await app.command({type:'event',eventId:42});
  const cases=[{gameId:21,round:2,table:12},{gameId:17,round:6,table:9}];
  await app.command({type:'schedule',schedule:{complete:true,assignments:cases}});
  let state=await app.state();
  assert.deepEqual(state.liveSetup.games.map(game=>[game.id,game.tournamentRound,game.table]),[[17,6,9],[21,2,12]]);
  assert.equal(mock.calls.filter(call=>call.url.includes('/games?')).length,2);
  await app.select(17);
  state=await app.state();
  assert.equal(state.manualRound,6);
  assert.equal(state.manualTable,9);
  assert.equal(state.handLabel,'東1');
  assert.equal((await fetch(`${app.base}/overlay/round`)).status,200);
  assert.deepEqual(state.vsSnapshot.ratings.ratings.map(row=>[row.player_id,row.rank,row.tp]),
    [[201,1,4],[202,2,2],[203,3,1],[204,4,0]]);
  assert.ok(mock.calls.every(call=>!call.url.endsWith('/ratings')&&!call.url.endsWith('/result')));
  const stored=await waitFor(async()=>{
    const raw=await readFile(app.data,'utf8');
    return Object.values(JSON.parse(raw).liveSelections||{}).some(entry=>entry.gameId===17)&&raw;
  });
  const restarted=await broadcast(t,stored);
  await restarted.connect(mock);
  state=await restarted.state();
  assert.equal(state.liveSetup.eventId,42);
  assert.equal(state.liveSetup.restoreGameId,17);
  assert.equal(state.mode,'demo');
  await restarted.select(17);
  assert.equal((await restarted.state()).vsSnapshot.ratings.ratings[0].tp,4);
  await restarted.command({type:'event',eventId:43});
  assert.equal((await restarted.state()).liveSetup.restoreGameId,null);
  await restarted.select(17,400);
});

test('network error backs off and recovers, ordinary 404 and 401 stop polling',async t=>{
  const mock=await mockMacra(t);
  const app=await broadcast(t);
  await app.connect(mock);
  await app.command({type:'event',eventId:42});
  await app.select(17);
  mock.behavior.gameError='network';
  const failed=await waitFor(async()=>{
    const current=await app.state();
    return current.diagnostics.requests.find(item=>item.category==='network'&&item.retryAt);
  });
  assert.ok(failed.retryAt>failed.at);
  mock.behavior.gameError=null;
  await waitFor(async()=>(await app.state()).connection==='connected');
  mock.behavior.gameError=404;
  await waitFor(async()=>(await app.state()).diagnostics.requests.some(item=>item.category==='http_404'));
  let count=mock.calls.length;
  await delay(1200);
  assert.equal(mock.calls.length,count);
  await app.command({type:'sync'});
  assert.ok(mock.calls.every(call=>!call.url.endsWith('/status')));
  mock.behavior.gameError=401;
  await app.command({type:'sync'});
  assert.equal((await app.state()).liveSetup.stage,'error');
  count=mock.calls.length;
  await delay(1200);
  assert.equal(mock.calls.length,count);
});

test('game_not_live alone triggers transition to the completed game',async t=>{
  const mock=await mockMacra(t);
  const app=await broadcast(t);
  await app.connect(mock);
  await app.command({type:'event',eventId:42});
  await app.select(17);
  mock.behavior.gameEnded=true;
  await app.command({type:'sync'});
  assert.equal((await app.state()).game.status,'ended');
  assert.deepEqual(mock.calls.slice(-4).map(call=>call.url.split('/').at(-1)),['live','status','result','logs']);
});

test('request diagnostics distinguish protocol, HTTP, JSON, schema, TLS and timeout failures',async t=>{
  assert.throws(()=>new MacraApiProvider('http://example.test/'),{category:'url'});
  assert.throws(()=>new MacraApiProvider('https://user:password@example.test/?token=secret'),{category:'url'});
  const remote=new MacraApiProvider('https://example.test/');
  const failures=[
    [()=>new Response('busy',{status:429,headers:{'Retry-After':'12'}}),'http_429'],
    [()=>new Response('down',{status:500}),'http_500'],
    [()=>new Response('<html>',{headers:{'Content-Type':'text/html'}}),'content_type'],
    [()=>new Response('{',{headers:{'Content-Type':'application/json'}}),'json'],
    [()=>Response.json({events:[]}),'schema'],
    [()=>{throw new TypeError('fetch failed',{cause:{code:'CERT_HAS_EXPIRED'}});},'tls'],
    [()=>{throw new DOMException('timeout','TimeoutError');},'timeout']
  ];
  for(const [response,category] of failures){
    const fetchMock=t.mock.method(globalThis,'fetch',response);
    await assert.rejects(remote.event(),{category});
    fetchMock.mock.restore();
    const metric=remote.metrics.at(-1);
    assert.equal(metric.category,category);
    assert.equal(metric.url,'https://example.test/api/event');
    assert.equal(metric.method,'GET');
    assert.ok(metric.ms>=0&&metric.bytes>=0);
  }
});
