import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {DemoProvider, MacraApiProvider} from '../src/providers.js';
import {adaptGame, reconcile} from '../src/model.js';

test('симуляция, выплаты, ничья, штраф, отмена и новый тур',()=>{
  const demo=new DemoProvider(); assert.equal(demo.ratings().ratings.length,32); assert.equal(demo.listGames().games.length,8);
  const id=demo.listGames().games[0].id;
  demo.action(id,'deal-in'); let game=adaptGame(demo.game(id)); assert.deepEqual(game.entries[0].delta,[52,-36,-8,-8]);
  demo.action(id,'self'); game=adaptGame(demo.game(id)); assert.deepEqual(game.entries[1].delta,[-36,108,-36,-36]);
  demo.action(id,'draw'); game=adaptGame(demo.game(id)); assert.deepEqual(game.entries[2].delta,[0,0,0,0]);
  demo.action(id,'penalty'); game=adaptGame(demo.game(id)); assert.equal(game.entries[3].delta.reduce((a,b)=>a+b,0),-8);
  demo.action(id,'undo'); const updated=adaptGame(demo.game(id)); assert.equal(reconcile(game.entries,updated.entries).at(-1).cancelled,true);
  demo.action(id,'finish'); assert.equal(demo.ratings().ratings.length,32); demo.nextRound(); assert.equal(demo.listGames().games.length,8);
});

test('равный счёт делит турнирные очки MaCRa',()=>{
  const demo=new DemoProvider();const game=demo.data.games.find(item=>item.tournamentRound===demo.data.round);
  const before=game.players.map(id=>demo.data.players[id-1].tp);demo.action(game.id,'finish');
  assert.deepEqual(game.players.map((id,i)=>demo.data.players[id-1].tp-before[i]),[1.75,1.75,1.75,1.75]);
});

test('MacraApiProvider выполняет авторизацию и только GET игровых данных',async()=>{
  const calls=[];
  const server=http.createServer((req,res)=>{calls.push({path:req.url,method:req.method,cookie:req.headers.cookie});res.setHeader('content-type','application/json');if(req.url==='/auth/login'){res.setHeader('Set-Cookie','token=secret; HttpOnly; Path=/');res.end(JSON.stringify({id:1,name:'Operator'}));}else if(req.url.startsWith('/api/event/7/games'))res.end(JSON.stringify({games:[],has_more:false}));else if(req.url==='/api/event')res.end(JSON.stringify([{id:7,name:'Турнир'}]));else res.end(JSON.stringify({id:3,live:{round:{num:1},player_huds:[]}}));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {const provider=new MacraApiProvider(`http://127.0.0.1:${server.address().port}`);await provider.login('test@example.test','test');assert.equal((await provider.event())[0].id,7);assert.equal((await provider.listGames(7)).games.length,0);await provider.hud(3,7);assert.equal(calls[1].cookie,'token=secret');assert.ok(calls.slice(1).every(call=>call.method==='GET'));assert.equal(calls.filter(call=>call.path.includes('/games?')).length,2);} finally {server.close();}
});
