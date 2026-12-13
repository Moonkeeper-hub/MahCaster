import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {access} from 'node:fs/promises';
import {createServer} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {DemoProvider} from '../src/providers.js';

test('занятый другим приложением порт не изменяет данные',async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'broadcast-port-'));
  const server=http.createServer((req,res)=>{res.writeHead(404);res.end();});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:String(server.address().port),BROADCAST_DATA:path.join(tmp,'state.json')},stdio:['ignore','pipe','pipe']});let output='';child.stderr.on('data',chunk=>{output+=chunk;});
  try {const code=await new Promise(r=>child.once('exit',r));assert.equal(code,1);assert.match(output,/занят другим приложением/);await assert.rejects(access(path.join(tmp,'state.json')));}
  finally {await new Promise(r=>server.close(r));await rm(tmp,{recursive:true,force:true});}
});

test('эфирная очередь сохраняет плашки до завершения выхода',async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'broadcast-test-'));
  const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  const env={...process.env,PORT:String(port),BROADCAST_DATA:path.join(tmp,'state.json')};let child=spawn(process.execPath,['src/server.js'],{env,stdio:'ignore'});
  const base=`http://127.0.0.1:${port}`;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const state=async()=>await (await fetch(base+'/api/state')).json();
  const command=async body=>{const response=await fetch(base+'/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200,await response.text());};
  try{
    let start;for(let i=0;i<30;i++){try{start=await state();break;}catch{await sleep(100);}}assert.ok(start);
    assert.equal(start.games.length,8);assert.equal(start.ratings.ratings.length,0);assert.equal(start.platesVisible,true);
    assert.equal(start.settings.theme,'manga');
    const east=start.broadcastGameState.initialSeats[0];
    await command({type:'seat',seat:3,playerId:east});
    assert.equal((await state()).initialCameraSeats[3],east);
    await command({type:'show',target:'preview',key:'vs'});assert.equal((await state()).platesVisible,true);
    await command({type:'settings',values:{theme:'sport',vsLayout:'player-cards'}});
    assert.equal((await state()).settings.theme,'sport');
    const initial=start.broadcastGameState.players.map(p=>p.score);
    await command({type:'simulate',action:'deal-in'});let s=await state();assert.equal(s.pendingEvents.length,1);assert.deepEqual(s.broadcastGameState.players.map(p=>p.score),initial);
    await command({type:'show-next'});s=await state();assert.equal(s.programState.type,'result');assert.equal(s.platesVisible,false);
    await command({type:'simulate',action:'penalty'});s=await state();assert.equal(s.pendingEvents.length,2);assert.equal(s.resultCache.length,1);assert.deepEqual(s.broadcastGameState.players.map(p=>p.score),initial);
    const queued=s.pendingEvents.map(event=>event.id);
    await command({type:'settings',values:{theme:'manga'}});
    s=await state();assert.equal(s.settings.theme,'sport');assert.equal(s.pendingTheme,'manga');
    assert.deepEqual(s.pendingEvents.map(event=>event.id),queued);
    await command({type:'hide'});s=await state();assert.equal(s.programState.phase,'exiting');await command({type:'exit-complete',target:'program',commandId:s.programState.commandId});s=await state();assert.equal(s.programState.phase,'hidden');assert.equal(s.platesVisible,true);assert.equal(s.pendingEvents.length,1);assert.notDeepEqual(s.broadcastGameState.players.map(p=>p.score),initial);
    assert.equal(s.settings.theme,'manga');assert.equal(s.pendingTheme,null);assert.equal(s.settings.vsLayout,'player-cards');
    await command({type:'settings',values:{theme:'sport'}});
    const updatedScores=s.broadcastGameState.players.map(p=>p.score);await command({type:'show-next'});await command({type:'hide'});s=await state();await command({type:'exit-complete',target:'program',commandId:s.programState.commandId});s=await state();assert.equal(s.pendingEvents.length,0);assert.equal(s.resultCache.length,1);assert.deepEqual(s.broadcastGameState.players.map(p=>p.score),updatedScores);
    await command({type:'simulate',action:'penalty'});s=await state();assert.equal(s.pendingEvents.length,1);await command({type:'skip',id:s.pendingEvents[0].id});s=await state();assert.equal(s.pendingEvents.length,0);assert.equal(s.resultCache.length,1);
    const program=JSON.stringify(s.programState);await command({type:'show',target:'preview',key:'vs'});assert.equal(JSON.stringify((await state()).programState),program);
    await command({type:'settings',values:{animations:false}});await command({type:'simulate',action:'draw'});s=await state();const draw=s.pendingEvents.at(-1);await command({type:'show',key:'result',resultId:draw.id});await command({type:'simulate',action:'undo-result'});await sleep(600);s=await state();assert.equal(s.programState.phase,'hidden');assert.equal(s.resultCache.find(e=>e.id===draw.id).valid,false);assert.equal(s.pendingEvents.some(e=>e.id===draw.id),false);
    await command({type:'simulate',action:'self'});s=await state();await command({type:'show-next'});await command({type:'hide'});await sleep(500);s=await state();assert.equal(s.programState.phase,'hidden');assert.equal(s.pendingEvents.length,0);
    const scores=s.broadcastGameState.players.map(p=>p.score);await command({type:'simulate',action:'disconnect'});s=await state();assert.equal(s.connection,'error');assert.deepEqual(s.broadcastGameState.players.map(p=>p.score),scores);await command({type:'simulate',action:'reconnect'});assert.equal((await state()).connection,'demo');
    await sleep(350);child.kill();await new Promise(r=>child.once('exit',r));child=spawn(process.execPath,['src/server.js'],{env,stdio:'ignore'});let restored;for(let i=0;i<30;i++){try{restored=await state();break;}catch{await sleep(100);}}assert.ok(restored);assert.deepEqual(restored.broadcastGameState.players.map(p=>p.score),scores);assert.equal(restored.resultCache.filter(entry=>entry.valid).length,2);assert.equal(restored.pendingEvents.length,0);
    await command({type:'settings',values:{animations:false,resultAutoHide:true,resultDuration:1}});await command({type:'show',key:'result',resultId:restored.resultCache.find(e=>e.valid).id});await sleep(1600);restored=await state();assert.equal(restored.programState.phase,'hidden');assert.deepEqual(restored.broadcastGameState.players.map(p=>p.score),scores);
    assert.equal(restored.initialCameraSeats[3],east);
  }finally{child.kill();await new Promise(r=>child.once('exit',r));await rm(tmp,{recursive:true,force:true});}
});

test('polling игры централизован, рейтинг и другие столы запрашиваются по показу',async()=>{
  const demo=new DemoProvider(),counts={};
  const mock=http.createServer((req,res)=>{const url=new URL(req.url,'http://mock');counts[url.pathname]=(counts[url.pathname]||0)+1;res.setHeader('content-type','application/json');if(url.pathname==='/auth/login'){req.resume();res.setHeader('set-cookie','token=fixture; Path=/; HttpOnly');return res.end('{"id":9,"name":"Test"}');}if(url.pathname==='/api/profile')return res.end('{"id":9,"name":"Test"}');if(url.pathname==='/api/event')return res.end(JSON.stringify(demo.event()));if(url.pathname==='/api/event/1/ratings')return res.end(JSON.stringify(demo.ratings()));if(url.pathname==='/api/event/1/games')return res.end(JSON.stringify(url.searchParams.get('status')==='live'?demo.listGames():{games:[],has_more:false}));const match=url.pathname.match(/^\/api\/event\/1\/game\/(\d+)\/live$/);if(match)return res.end(JSON.stringify(demo.game(Number(match[1]))));res.writeHead(404);res.end('{}');});
  await new Promise(r=>mock.listen(0,'127.0.0.1',r));const tmp=await mkdtemp(path.join(os.tmpdir(),'broadcast-poll-'));const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:String(port),BROADCAST_DATA:path.join(tmp,'state.json')},stdio:'ignore'});const base=`http://127.0.0.1:${port}`;const sleep=ms=>new Promise(r=>setTimeout(r,ms));const command=async body=>{const response=await fetch(base+'/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200,await response.text());};
  try{
    for(let i=0;i<30;i++){try{await fetch(base+'/api/state');break;}catch{await sleep(100);}}
    await command({type:'settings',values:{gamePoll:1,standingsPoll:1,tablesPoll:1,animations:false}});
    await command({type:'connect',url:`http://127.0.0.1:${mock.address().port}`,email:'test@example.test',password:'fixture'});
    await command({type:'event',eventId:1});
    const gameId=demo.listGames().games[0].id;
    await command({type:'select',gameId,round:1,table:1});
    const gameList=counts['/api/event/1/games'];await sleep(1600);
    assert.equal(counts['/api/event/1/ratings']||0,0);assert.equal(counts['/api/event/1/games'],gameList);
    const livePath=`/api/event/1/game/${gameId}/live`,before=counts[livePath]||0,controllers=[new AbortController(),new AbortController(),new AbortController()];
    await Promise.all(controllers.map(controller=>fetch(base+'/api/events',{signal:controller.signal})));await sleep(1600);controllers.forEach(controller=>controller.abort());assert.ok((counts[livePath]||0)-before<=2,'SSE-клиенты не должны создавать дополнительные запросы');
    await command({type:'show',key:'standings'});await sleep(1300);assert.ok(counts['/api/event/1/ratings']>=1);
    await command({type:'hide'});await sleep(450);const afterHide=counts['/api/event/1/ratings'];await sleep(1300);assert.equal(counts['/api/event/1/ratings'],afterHide);
    await command({type:'show',key:'tables'});
    const shown=counts['/api/event/1/games'];assert.equal(shown,gameList+1);
    await sleep(1300);assert.equal(counts['/api/event/1/games'],shown);
  }finally{child.kill();await new Promise(r=>child.once('exit',r));await new Promise(r=>mock.close(r));await rm(tmp,{recursive:true,force:true});}
});

test('видимость плашек централизована и не мерцает при смене врезки',async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'broadcast-plates-'));
  const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:String(port),BROADCAST_DATA:path.join(tmp,'state.json')},stdio:'ignore'});const base=`http://127.0.0.1:${port}`;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));const state=async()=>await(await fetch(base+'/api/state')).json();const command=async body=>{const r=await fetch(base+'/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200,await r.text());};
  try{
    for(let i=0;i<30;i++){try{await state();break;}catch{await sleep(100);}}
    await command({type:'settings',values:{animations:false}});
    await command({type:'show',target:'preview',key:'vs'});assert.equal((await state()).platesVisible,true);
    for(const key of ['vs','standings','tables']){await command({type:'show',key});assert.equal((await state()).platesVisible,false);await command({type:'hide'});const exiting=await state();await command({type:'exit-complete',target:'program',commandId:exiting.programState.commandId});assert.equal((await state()).platesVisible,true);}
    // Keep the exit observable even when the test runner shares CPU with browsers.
    await command({type:'settings',values:{animations:true,speed:.25}});
    await command({type:'show',key:'vs'});await command({type:'show',key:'tables'});let s=await state();assert.equal(s.platesVisible,false);assert.equal(s.programState.phase,'exiting');await command({type:'exit-complete',target:'program',commandId:s.programState.commandId});s=await state();assert.equal(s.programState.type,'tables');assert.equal(s.platesVisible,false);
    await command({type:'emergency'});assert.equal((await state()).platesVisible,true);
    await command({type:'simulate',action:'penalty'});await command({type:'show-next'});assert.equal((await state()).platesVisible,false);await command({type:'simulate',action:'disconnect'});await command({type:'hide'});s=await state();await command({type:'exit-complete',target:'program',commandId:s.programState.commandId});s=await state();assert.equal(s.platesVisible,false);assert.equal(s.diagnostics.pendingSync,true);
    await command({type:'simulate',action:'reconnect'});assert.equal((await state()).platesVisible,true);
  }finally{child.kill();await new Promise(r=>child.once('exit',r));await rm(tmp,{recursive:true,force:true});}
});
