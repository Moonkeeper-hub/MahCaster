import http from 'node:http';
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {WebSocketServer, WebSocket} from 'ws';
import {DemoProvider, MacraApiProvider} from './providers.js';
import {adaptGame, handLabel} from './model.js';
import {RiichiDemoProvider} from './demo-riichi.js';
import {PantheonProvider,pantheonDefaults} from './pantheon-provider.js';
import {riichiHandKey} from './riichi.js';
import {BroadcastState} from './broadcast.js';
import {beforePantheonTour, beforeTour, catalogue, readSchedule} from './selection.js';
import {bundledSilhouettes, findSilhouette} from '../public/silhouettes.js';
import {localRequest, sameOrigin, requestId, readJson, writeJson, log} from './local-http.js';

import {cameraSeats,initialCameraSeats} from '../public/presentation/seating.js';
import {animationTime,getTheme,getLayout} from '../public/shared/theme-registry.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dataFile=process.env.BROADCAST_DATA || path.join(root,'data','state.json');
const release=JSON.parse(await readFile(path.join(root,'release.json'),'utf8'));
const silhouettes=bundledSilhouettes;
const port=Number(process.env.PORT)||4177;
const identity={
  name:'macra-broadcast', product:'MahCaster', ...release, instanceId:process.env.MACRA_OBS_INSTANCE||randomUUID(),
  pid:process.pid, startedAt:new Date(Date.now()-process.uptime()*1000).toISOString(),
  mode:process.env.MACRA_OBS_INSTANCE?'obs-managed':'standalone'
};
const sockets=new WebSocketServer({noServer:true,maxPayload:1024});
let stateRevision=0, stopping=false, ready=false, gameInterval, heartbeat;
let saved={}; try { saved=JSON.parse(await readFile(dataFile,'utf8')); } catch {}
const demos={mcr:new DemoProvider(saved.demo),riichi:new RiichiDemoProvider(saved.riichiDemo)};
let demoRuleset=saved.demoRuleset==='riichi'?'riichi':'mcr';
let demo=demos[demoRuleset], provider=demo, liveCandidate=null, activeGeneration=0;
const engine=new BroadcastState(saved.engine);
const settings={resultAutoShow:false,penaltyAutoShow:false,resultAutoHide:true,penaltyAutoHide:true,resultDuration:10,penaltyDuration:6,speed:1,resultSpeed:1,penaltySpeed:1,animations:true,scoreAnimation:true,gamePoll:3,standingsPoll:15,standingsScrollSpeed:30,tablesScrollSpeed:30,theme:'manga',vsLayout:'diagonal',...saved.settings};
settings.theme=getTheme(settings.theme).id;
settings.vsLayout=getLayout(getTheme(settings.theme),settings.vsLayout);
let pendingTheme=null;
const state={mode:'demo',ruleset:demoRuleset,provider:'demo',connection:'demo',error:null,lastSuccess:null,macraUrl:saved.macraUrl||'',pantheonUrls:saved.pantheonUrls??pantheonDefaults,eventId:1,gameId:null,manualRound:demo.data.round,manualTable:1,events:[],games:[],ratings:{ratings:[],below_minimum:[]},comments:saved.comments||{},penaltyComments:saved.penaltyComments||{},portraits:saved.portraits||{},seatMap:saved.seatMap||{},settings,scroll:{standings:{paused:false,position:0},tables:{paused:false,position:0}},simulating:false};
let setupAttempt=0;
const newSetup = () => ({provider:null,attempt:++setupAttempt,stage:'disconnected',error:null,events:[],eventId:null,games:[],restoreGameId:null,scheduleRevision:0,historyComplete:null});
let liveSetup = newSetup();
let portraitFlips=saved.portraitFlips||{};
const mcrAssignments={comments:state.comments,portraits:state.portraits,portraitFlips};
const riichiAssignments=saved.riichiAssignments??{};
function useAssignments(namespace=null){
  const settings=namespace?(riichiAssignments[namespace]??={comments:{},portraits:{},portraitFlips:{}}):mcrAssignments;
  state.comments=settings.comments;
  state.portraits=settings.portraits;
  portraitFlips=settings.portraitFlips;
}
useAssignments(demoRuleset==='riichi'?'demo':null);
const liveSelections=saved.liveSelections || {};
const liveSchedules=saved.liveSchedules || {};
const liveTourRatings=saved.liveTourRatings || {};
const demoSelections={
  mcr:{gameId:saved.demoGameId??(saved.stateVersion===2?saved.gameId:null),round:saved.demoRound??demos.mcr.data.round,table:saved.demoTable??1},
  riichi:saved.riichiDemoSelection??{gameId:null,round:demos.riichi.data.round,table:1},
};
let handVisual={key:null,marks:[],tiles:[]};
Object.assign(state,{gameId:demoSelections[demoRuleset].gameId,manualRound:demoSelections[demoRuleset].round,manualTable:demoSelections[demoRuleset].table});
const clients=new Set();let timer=null,holdTimer=null,simulationTimer=null,gameBusy=null,eventsBusy=null,ratingsBusy=null,tablesBusy=null,fastAt=0,ratingsAt=0,tablesAt=0,backoff=0,retryAt=0,demoDisconnected=false,transitionSerial=0,platesVisible=true,plateTransitionPending=false;
let savePromise=Promise.resolve();
function save(){
  if(provider===demo)demoSelections[demoRuleset]={gameId:state.gameId,round:state.manualRound,table:state.manualTable};
  const snapshot={demo:demos.mcr.data,riichiDemo:demos.riichi.data,demoRuleset,riichiDemoSelection:demoSelections.riichi,engine:{games:engine.games},settings:{...settings,theme:pendingTheme??settings.theme},stateVersion:4,macraUrl:state.macraUrl,pantheonUrls:state.pantheonUrls,liveSelections,liveSchedules,liveTourRatings,
    demoGameId:demoSelections.mcr.gameId,demoRound:demoSelections.mcr.round,demoTable:demoSelections.mcr.table,
    comments:mcrAssignments.comments,penaltyComments:state.penaltyComments,portraits:mcrAssignments.portraits,
    portraitFlips:mcrAssignments.portraitFlips,riichiAssignments,seatMap:state.seatMap};
  savePromise=savePromise.then(async()=>{await mkdir(path.dirname(dataFile),{recursive:true});const tmp=dataFile+'.tmp';await writeFile(tmp,JSON.stringify(snapshot));await rename(tmp,dataFile);}).catch(e=>console.error('Не удалось сохранить состояние:',e.message));
}
function diagnostics(){
  const api=liveCandidate?.api || (provider===demo ? null : provider);
  const list=(api?.metrics||[]).filter(item=>item.at>Date.now()-60000);
  const endpoints={};
  for(const item of list){const key=item.path.replace(/\/\d+/g,'/:id');const e=endpoints[key]||={count:0,errors:0,bytes:0,ms:0};e.count++;e.errors+=Number(item.failed);e.bytes+=item.bytes;e.ms+=item.ms;}
  for(const e of Object.values(endpoints))e.averageMs=Math.round(e.ms/e.count);
  return {perMinute:list.length,total:api?.totalRequests||0,errors:api?.totalErrors||0,decodedBytes:api?.totalBytes||0,wireBytes:null,
    endpoints,requests:list,provider:state.provider,ruleset:state.ruleset,pantheon:api?.diagnostics??null,clients:clients.size,lastSync:engine.lastSync,pendingSync:engine.pendingSync,
    gamePoll:settings.gamePoll,standingsPoll:settings.standingsPoll,
    cycles:{game:!!state.gameId&&!blocked.has('game')&&engine.authoritativeGameState?.status!=='ended',
      standings:engine.programState.type==='standings'&&engine.programState.phase!=='hidden',
      tables:state.ruleset==='riichi'&&engine.programState.type==='tables'&&engine.programState.phase!=='hidden'},retryAt:retryAt||null};
}
function publicState(){const current=engine.current||{};return {...state,liveSetup,silhouettes,portraitFlips,pendingTheme,
  cameraSeats:cameraSeats(engine.broadcastGameState,state.seatMap,engine.key),
  initialCameraSeats:initialCameraSeats(engine.broadcastGameState,state.seatMap,engine.key),
  seatWarnings:engine.authoritativeGameState?.seatWarnings??[],
  demoCatalogue:provider===demo&&!liveCandidate?demo.listGames(true).games:[],gameKey:engine.key,stateRevision,
  instanceId:identity.instanceId,buildId:identity.buildId,platesVisible,game:engine.authoritativeGameState,
  authoritativeGameState:engine.authoritativeGameState,broadcastGameState:engine.broadcastGameState,handLabel:state.ruleset==='riichi'?(engine.broadcastGameState?.status==='live'?engine.broadcastGameState.round.kanji:null):handLabel(engine.broadcastGameState),vsSnapshot:engine.vsSnapshot,
  riichiVisual:state.ruleset==='riichi'?{marks:handVisual.marks,tiles:handVisual.tiles}:null,
  resultCache:current.resultCache||[],pendingEvents:current.pendingEvents||[],programState:engine.programState,
  previewState:engine.previewState,diagnostics:{...diagnostics(),clients:clients.size+sockets.clients.size}};}
function applyPendingTheme(){
  if(pendingTheme&&engine.programState.phase==='hidden'&&!plateTransitionPending){
    settings.theme=pendingTheme;
    settings.vsLayout=getLayout(getTheme(settings.theme),settings.vsLayout);
    pendingTheme=null;
  }
}
function send(){
  if(stopping)return;
  applyPendingTheme();
  stateRevision++;
  const data=JSON.stringify(publicState());
  for(const client of clients) {
    if(client.writableLength>512*1024)client.destroy();
    else client.write(`id: ${stateRevision}\ndata: ${data}\n\n`);
  }
  for(const client of sockets.clients) {
    if(client.bufferedAmount>512*1024)client.terminate();
    else if(client.readyState===WebSocket.OPEN)client.send(data);
  }
}
const blocked = new Set();
const sideRetries = new Map();
function success(){state.connection=state.mode==='demo'?'demo':'connected';state.error=null;state.lastSuccess=new Date().toISOString();backoff=0;retryAt=0;blocked.delete('game');}
function failure(error, kind='game'){
  if(kind==='game'||error.status===401){state.connection='error';state.error=error.message;}
  else state.error=error.message;
  if(kind==='tables'&&error.status!==401)return;
  if(provider!==demo && !error.retryable){
    blocked.add(kind);
    if(error.status===401){
      for(const key of ['game','ratings','tables'])blocked.add(key);
      if(liveCandidate?.api===provider){liveCandidate.user=null;setupStage('error',error.message);}
    }
    if(kind==='game')retryAt=0;
    return;
  }
  const delay=Math.max(3000,error.retryAfter||0);
  if(kind==='game'){
    backoff=Math.min(backoff?backoff*2:3000,60000);
    retryAt=Date.now()+Math.max(backoff,delay);
  }else sideRetries.set(kind,Date.now()+delay);
  if(error.metric)error.metric.retryAt=kind==='game'?retryAt:sideRetries.get(kind);
}
function resetPolling(){retryAt=0;backoff=0;fastAt=0;ratingsAt=0;tablesAt=0;blocked.clear();sideRetries.clear();}
function offline(){if(provider===demo&&demoDisconnected)throw new Error('Демонстрационное отключение');}
function selectGame(id){
  const game=demo.listGames(true).games.find(item=>item.id===Number(id));
  if(!game)return;
  if(state.gameId!==game.id || !engine.current || engine.broadcastGameState?.ruleset!== (demoRuleset==='riichi'?'riichi':undefined)){
    clearTimers();transitionSerial++;plateTransitionPending=false;platesVisible=true;
    state.gameId=game.id;engine.select(state.eventId,game.id,demoRuleset==='riichi'?'demo:riichi:':'');
    engine.previewState={type:null,eventId:null,commandId:0};fastAt=0;
  }
  state.manualRound=game.tournamentRound;
  state.manualTable=game.table;
  state.games=demo.listGames(true).games.filter(item=>item.tournamentRound===game.tournamentRound);
}
async function loadEventsAndGames(){
  if(eventsBusy)return eventsBusy;
  eventsBusy=Promise.resolve().then(()=>{
    offline();
    state.events=demo.event();
    const list=demo.listGames().games;
    selectGame(demo.listGames(true).games.some(game=>game.id===state.gameId)?state.gameId:(list.find(game=>game.status==='live')||list[0])?.id);
    success();
  }).catch(failure).finally(()=>{eventsBusy=null;send();});
  return eventsBusy;
}
const ratingsOpen=()=>engine.previewState.type==='standings' ||
  (engine.programState.type==='standings' && ['entering','visible'].includes(engine.programState.phase));
async function refreshRatings(){
  if(!ratingsOpen())return;
  if(ratingsBusy)return ratingsBusy;
  const generation=activeGeneration;
  ratingsBusy=(async()=>{offline();const ratings=await provider.ratings(state.eventId,{isOpen:()=>generation===activeGeneration&&ratingsOpen()});
    if(generation!==activeGeneration)return;
    state.ratings=ratings;ratingsAt=Date.now();blocked.delete('ratings');sideRetries.delete('ratings');
  })().catch(error=>{if(generation===activeGeneration)failure(error,'ratings');}).finally(()=>{ratingsBusy=null;send();});
  return ratingsBusy;
}
async function refreshTables(){
  if(tablesBusy)return tablesBusy;
  const generation=activeGeneration;
  tablesBusy=(async()=>{offline();const source=provider;
    const list=source.listTables?await source.listTables(state.eventId):await source.listGames(state.eventId,['live']);
    if(generation!==activeGeneration)return;
    state.games=source===demo?demo.listGames(true).games.filter(game=>game.tournamentRound===state.manualRound):source.ruleset==='riichi'?list.games:
      [...catalogue(list.games,activeSchedule),...state.games.filter(game=>game.status==='ended'&&!list.games.some(live=>live.id===game.id))];
    tablesAt=Date.now();blocked.delete('tables');sideRetries.delete('tables');
  })().catch(error=>{if(generation===activeGeneration)failure(error,'tables');}).finally(()=>{tablesBusy=null;send();});
  return tablesBusy;
}
const archiveOnAir=()=>state.provider==='pantheon'&&engine.authoritativeGameState?.status==='ended';
async function fetchGame(refresh=false){
  if(!state.gameId)throw new Error('Партия не выбрана');offline();
  if(provider===demo&&demoRuleset==='mcr')return adaptGame(await demo.game(state.gameId,state.eventId));
  const previous=engine.authoritativeGameState??engine.broadcastGameState;
  return provider.game(state.gameId,state.eventId,engine.authoritativeGameState?.status,{refresh,previous});
}
let activeSchedule=null, activePreTour=null;
function snapshotMetadata(game){
  const preRoundRatings=provider===demo?demo.data.preRoundRatings?.[state.manualRound]||null:activePreTour;
  return {tournament:state.events.find(e=>e.id===state.eventId)?.name,round:state.manualRound,table:state.manualTable,
    preRoundRatings,provenance:preRoundRatings?(state.provider==='pantheon'?'завершённые партии предыдущих туров':'рейтинг до тура'):state.provider==='pantheon'?'предтуровые данные недоступны':'рейтинг до тура недоступен',comments:state.comments,
    portraits:state.portraits,portraitFlips,physicalSeats:initialCameraSeats(game,state.seatMap,engine.key)};
}
function remapCameras(change){
  const mapping=initialCameraSeats(engine.broadcastGameState,state.seatMap,engine.key);
  change(mapping);
  mapping.forEach((id,slot)=>state.seatMap[`${engine.key}:${slot}`]=id);
}
function ingestGame(game,{archive=false}={}){
  const key=riichiHandKey(game);
  if(key!==handVisual.key)handVisual={key,marks:[],tiles:[]};
  return engine.ingest(game,state.eventId,{...snapshotMetadata(game),archive});
}
async function refreshGame({sync=false,refresh=false}={}){
  if(gameBusy){
    const generation=activeGeneration, key=engine.key;
    const refreshed=await gameBusy;
    if(generation!==activeGeneration||key!==engine.key)return false;
    if(sync||(!refreshed&&!engine.authoritativeGameState))return refreshGame({sync,refresh});
    return refreshed;
  }
  const key=engine.key, generation=activeGeneration;
  const current=()=>key===engine.key&&generation===activeGeneration;
  const archive=archiveOnAir();
  gameBusy=(async()=>{try{const game=await fetchGame(refresh);if(!current())return false;
    if(archive&&game.table!=null&&!activeSchedule?.assignments.some(row=>row.gameId===game.id))state.manualTable=game.table;
    const previousError=state.connection==='error';
    const changes=ingestGame(game,{archive});success();
    if(sync || (previousError&&engine.pendingSync)){engine.sync(game);if(!sync&&previousError&&engine.programState.phase==='hidden'&&!plateTransitionPending)platesVisible=true;}
    if(changes.cancellation){engine.pendingSync=true;if(changes.cancelledOnAir)setTimeout(()=>changeProgram(null,true),0);else if(engine.programState.phase==='hidden')engine.sync(game);}
    const onAir=engine.broadcastGameState;
    if(engine.programState.phase==='hidden'&&!engine.current.pendingEvents.length&&
        (onAir?.status!==game.status||onAir?.round?.num!==game.round?.num))engine.sync(game);
    save();return true;
  }catch(error){if(current()){failure(error);if(sync)engine.pendingSync=true;}return false;}finally{if(current())fastAt=Date.now();gameBusy=null;send();}})();
  return gameBusy;
}

function setupStage(stage, error=null){
  liveSetup.stage=stage;
  liveSetup.error=error;
  send();
}
function setupFailure(candidate,error){
  if(candidate!==liveCandidate)return;
  if(error.status===401)candidate.user=null;
  setupStage('error',error.message);
  throw error;
}
async function loadLiveEvents(candidate){
  setupStage('loading-events');
  const events=await candidate.api.event();
  if(candidate!==liveCandidate)return;
  Object.assign(liveSetup,{events,eventId:null,games:[],restoreGameId:null});
  setupStage('choose-event');
}
async function connectLive(body){
  const type=body.type==='connect-pantheon'?'pantheon':'macra';
  if(liveCandidate?.api!==provider)liveCandidate?.api?.cancel?.();
  const candidate={api:null,user:null,historyByEvent:new Map()};
  liveCandidate=candidate;
  liveSetup={...newSetup(),provider:type};
  setupStage('validating');
  try{
    candidate.api=type==='pantheon'?new PantheonProvider({freyUrl:body.freyUrl,mimirUrl:body.mimirUrl}):new MacraApiProvider(body.url);
    const email=typeof body.email==='string'?body.email.trim():'';
    if(!email||typeof body.password!=='string'||!body.password)throw new Error('Введите email и пароль.');
    setupStage('authenticating');
    const user=await candidate.api.login(email,body.password);
    if(candidate!==liveCandidate)return;
    setupStage('verifying');
    const profile=type==='pantheon'?user:await candidate.api.profile(user.id);
    if(candidate!==liveCandidate)return;
    candidate.user=profile;
    candidate.namespace=createHash('sha256').update(type==='pantheon'?candidate.api.frey+'|'+candidate.api.base+'/'+profile.id:candidate.api.base+'/'+profile.id).digest('hex').slice(0,24);
    candidate.gamesByEvent=new Map();
    setupStage('authenticated');
    await loadLiveEvents(candidate);
    if(candidate!==liveCandidate)return;
    if(type==='pantheon')state.pantheonUrls={frey:candidate.api.frey,mimir:candidate.api.base};
    else state.macraUrl=candidate.api.base;
    const restore=liveSelections[candidate.namespace];
    if(restore&&liveSetup.events.some(event=>event.id===restore.eventId))await chooseLiveEvent(restore.eventId,{restoreGameId:restore.gameId});
  }catch(error){setupFailure(candidate,error);}
}
const setupBusy = () => ['validating','authenticating','verifying','authenticated','loading-events','loading-games','loading-game'].includes(liveSetup.stage);
const scheduleKey=(candidate,eventId)=>`${candidate.namespace}:${eventId}`;
function preTourRating(candidate,event,schedule,round){
  if(!schedule?.complete||!round||liveSetup.games.some(game=>game.tournamentRound===null))return null;
  const previous=schedule.assignments.filter(row=>row.round<round).map(row=>row.gameId).sort((a,b)=>a-b);
  const evidence=createHash('sha256').update(JSON.stringify(previous)).digest('hex').slice(0,24);
  const key=`${scheduleKey(candidate,event.id)}:${round}:${evidence}`;
  const rating=liveTourRatings[key]??beforeTour(liveSetup.games,schedule,round,event.settings?.min_rating_games);
  if(rating)liveTourRatings[key]=rating;
  return rating;
}
async function chooseLiveEvent(eventId,{refresh=false,restoreGameId=null}={}){
  const candidate=liveCandidate;
  if(setupBusy())throw new Error('Дождитесь окончания загрузки MaCRa.');
  if(!candidate?.user)throw new Error('Войдите в MaCRa.');
  const event=liveSetup.events.find(item=>item.id===Number(eventId));
  if(!event)throw new Error('Выберите доступный турнир.');
  const key=scheduleKey(candidate,event.id);
  Object.assign(liveSetup,{eventId:event.id,games:[],restoreGameId:null,historyComplete:null});
  setupStage('loading-games');
  try{
    const pantheon=candidate.api.ruleset==='riichi';
    let games=refresh||pantheon?null:candidate.gamesByEvent.get(event.id);
    if(!games){
      const listing=await candidate.api.listGames(event.id,pantheon?{refresh,finished:event.finished}:event.finished_at?['ended']:undefined);
      games=listing.games;
      if(pantheon)candidate.historyByEvent.set(event.id,listing.historyComplete);
    }
    if(candidate!==liveCandidate)return;
    candidate.gamesByEvent.set(event.id,games);
    liveSetup.games=catalogue(games,liveSchedules[key],{pantheon});
    if(pantheon)liveSetup.historyComplete=candidate.historyByEvent.get(event.id);
    if(liveSetup.games.some(game=>game.id===restoreGameId))liveSetup.restoreGameId=restoreGameId;
    setupStage('choose-game');
  }catch(error){setupFailure(candidate,error);}
}
function importSchedule(input){
  const candidate=liveCandidate;
  if(setupBusy()||!candidate?.user||!liveSetup.eventId)throw new Error('Сначала загрузите партии турнира.');
  const games=candidate.gamesByEvent.get(liveSetup.eventId);
  if(!games)throw new Error('Сначала загрузите партии турнира.');
  const pantheon=candidate.api.ruleset==='riichi';
  const schedule=readSchedule(input,{pantheon});
  if(pantheon){
    const hashes=new Set(games.map(game=>game.id));
    if(schedule.assignments.some(row=>!hashes.has(row.gameId)))
      throw new Error('В рассадке есть sessionHash, которого нет в каталоге выбранного турнира.');
  }
  liveSchedules[scheduleKey(candidate,liveSetup.eventId)]=schedule;
  liveSetup.games=catalogue(games,schedule,{pantheon});
  liveSetup.restoreGameId=null;
  liveSetup.scheduleRevision++;
  setupStage('choose-game');
}
async function applyLiveGame(body){
  const candidate=liveCandidate;
  if(setupBusy())throw new Error('Дождитесь окончания загрузки MaCRa.');
  if(!candidate?.user)throw new Error('Войдите в MaCRa.');
  const eventId=liveSetup.eventId;
  const selected=liveSetup.games.find(item=>String(item.id)===String(body.gameId));
  if(!selected)throw new Error('Выберите партию из доступного списка.');
  const ruleset=candidate.api.ruleset??'mcr';
  const {tournamentRound:round}=selected;
  setupStage('loading-game');
  try{
    candidate.api.cancelGame?.();
    const game=await candidate.api.game(selected.id,eventId,selected.status);
    if(candidate!==liveCandidate)return;
    clearTimers();clearInterval(simulationTimer);transitionSerial++;plateTransitionPending=false;
    activeGeneration++;
    if(provider!==candidate.api)provider.cancel?.();
    provider=candidate.api;
    useAssignments(ruleset==='riichi'?candidate.namespace+':'+eventId:null);
    activeSchedule=liveSchedules[scheduleKey(candidate,eventId)]||null;
    const event=liveSetup.events.find(item=>item.id===eventId);
    if(ruleset==='riichi'&&game.table!=null){
      const raw=candidate.gamesByEvent.get(eventId).find(item=>item.id===selected.id);
      if(raw)raw.table=game.table;
      const manual=activeSchedule?.assignments.some(row=>row.gameId===selected.id);
      if(!manual)selected.table=game.table;
    }
    activePreTour=ruleset==='mcr'?preTourRating(candidate,event,activeSchedule,round):
      beforePantheonTour(liveSetup.games,activeSchedule,round,liveSetup.historyComplete);
    liveSelections[candidate.namespace]={eventId,gameId:game.id};
    liveSetup.restoreGameId=game.id;
    Object.assign(state,{mode:'live',provider:ruleset==='riichi'?'pantheon':'macra',ruleset,eventId,gameId:game.id,manualRound:round,manualTable:selected.table,events:liveSetup.events,
      games:liveSetup.games,ratings:{ratings:[],below_minimum:[]},simulating:false});
    engine.select(eventId,game.id,`${candidate.namespace}:`);
    handVisual={key:null,marks:[],tiles:[]};
    engine.previewState={type:null,eventId:null,commandId:0};
    resetPolling();
    ingestGame(game,{archive:ruleset==='riichi'&&game.status==='ended'});
    engine.fixTourSnapshot(snapshotMetadata(game));
    engine.sync(game);
    platesVisible=true;
    fastAt=Date.now();
    success();
    setupStage('connected');
  }catch(error){setupFailure(candidate,error);}
}
async function switchToDemo(ruleset=demoRuleset){
  if(!Object.hasOwn(demos,ruleset))throw new Error('Выберите MCR или Riichi.');
  liveCandidate?.api?.cancel?.();
  liveCandidate=null;
  liveSetup=newSetup();
  if(provider===demo&&ruleset===demoRuleset)return;
  provider.cancel?.();
  demoRuleset=ruleset;
  demo=demos[ruleset];
  const demoSelection=demoSelections[ruleset];
  useAssignments(ruleset==='riichi'?'demo':null);
  clearTimers();clearInterval(simulationTimer);transitionSerial++;plateTransitionPending=false;
  activeGeneration++;
  provider=demo;
  activeSchedule=null;activePreTour=null;
  Object.assign(state,{mode:'demo',provider:'demo',ruleset,eventId:1,gameId:demoSelection.gameId,manualRound:demoSelection.round,
    manualTable:demoSelection.table,ratings:{ratings:[],below_minimum:[]},simulating:false});
  if(state.gameId)engine.select(1,state.gameId,ruleset==='riichi'?'demo:riichi:':'');
  else engine.clear();
  handVisual={key:null,marks:[],tiles:[]};
  engine.previewState={type:null,eventId:null,commandId:0};
  resetPolling();
  platesVisible=true;
  await loadEventsAndGames();
  if(engine.current)await refreshGame();
}
function clearTimers(){clearTimeout(timer);clearTimeout(holdTimer);timer=null;holdTimer=null;}
function duration(type,phase){return animationTime(getTheme(settings.theme),settings,type,phase);}
function scheduleAuto(){const p=engine.programState;const kind=p.type;if(kind==='riichi'){const id=p.commandId;holdTimer=setTimeout(()=>{if(engine.programState.commandId===id)changeProgram(null);},2400);return;}if(!['result','penalty'].includes(kind))return;const enabled=kind==='result'?settings.resultAutoHide:settings.penaltyAutoHide;if(!enabled)return;const ms=1000*(kind==='result'?settings.resultDuration:settings.penaltyDuration);p.until=Date.now()+ms;const id=p.commandId;holdTimer=setTimeout(()=>{if(engine.programState.commandId===id)changeProgram(null);},ms);}
async function syncAfterResult(){
  if(archiveOnAir())engine.sync(engine.authoritativeGameState);
  else {engine.pendingSync=true;await refreshGame({sync:true});}
}
async function finishExit(commandId){const p=engine.programState;if(p.phase!=='exiting'||p.commandId!==commandId)return;clearTimeout(timer);const next=p.next;const oldType=p.type,oldEvent=p.eventId;engine.programState={phase:'hidden',type:null,commandId:p.commandId};if(['result','penalty'].includes(oldType)){if(oldEvent!=null)engine.processed(oldEvent);await syncAfterResult();}else if(engine.pendingSync)await refreshGame({sync:true});if(commandId!==engine.programState.commandId)return;applyPendingTheme();if(next){platesVisible=false;await activate(next);}else {save();const serial=transitionSerial;await processAuto();if(serial===transitionSerial&&engine.programState.phase==='hidden')platesVisible=!engine.pendingSync;send();}}
async function activate(next){const id=next.commandId;engine.programState={...next,phase:'entering'};if(next.type==='standings')await refreshRatings();if(next.type==='tables')await refreshTables();if(engine.programState.commandId!==id)return;send();const ms=duration(next.type,'entering');timer=setTimeout(()=>{if(engine.programState.commandId!==id)return;engine.programState.phase='visible';scheduleAuto();send();},ms);save();}
async function changeProgram(next,immediate=false){clearTimers();const serial=++transitionSerial;plateTransitionPending=false;const current=engine.programState;if(immediate){engine.programState={phase:'hidden',type:null,commandId:++engine.nextCommand};if(['result','penalty'].includes(current.type)){if(current.eventId!=null)engine.processed(current.eventId);await syncAfterResult();}if(serial===transitionSerial){if(next){platesVisible=false;await activate(next);}else platesVisible=!engine.pendingSync;}send();save();return;}if(current.phase==='hidden'){if(next){plateTransitionPending=true;platesVisible=false;send();if(settings.animations)await new Promise(resolve=>setTimeout(resolve,getTheme(settings.theme).animation.compactExit/settings.speed));if(serial===transitionSerial){plateTransitionPending=false;await activate(next);}}else{platesVisible=!engine.pendingSync;send();}return;}const id=++engine.nextCommand;engine.programState={...current,phase:'exiting',commandId:id,next};send();timer=setTimeout(()=>finishExit(id),duration(current.type,'exiting')+300);}
async function showEvent(id,replay=false,allowCached=false){
  const queued=engine.queueEvent(id);let snapshot=queued?.snapshot||engine.result(id);if(!snapshot)throw new Error('Событие отсутствует или отменено');
  if(replay&&!archiveOnAir()){const ok=await refreshGame();if(!ok&&!allowCached)throw new Error('Нет связи для проверки результата. Для показа копии включите подтверждение кеша.');snapshot=engine.result(id);if(!snapshot)throw new Error('Результат отменён');}
  const type=queued?.kind||'result';await changeProgram(engine.prepare(type,id,replay));
}
async function processAuto(){if(engine.programState.phase!=='hidden')return;const item=engine.current?.pendingEvents[0];if(item && (item.kind==='penalty'?settings.penaltyAutoShow:settings.resultAutoShow))await showEvent(item.id);}
function setRiichiVisual(body){
  if(state.ruleset!=='riichi'||!handVisual.key)throw new Error('Нет текущей раздачи риичи.');
  if(body.type==='riichi-mark'){
    const id=Number(body.playerId);
    if(!engine.authoritativeGameState.players.some(p=>p.id===id)||typeof body.value!=='boolean')throw new Error('Выберите игрока.');
    handVisual.marks=body.value?[...new Set([...handVisual.marks,id])]:handVisual.marks.filter(value=>value!==id);
  }else if(body.type==='dora-add'){
    if(!/^(?:[1-9][mps]|[1-7]z)$/.test(body.tile)||handVisual.tiles.length>=5)throw new Error('Допустимо до пяти стандартных индикаторов дор.');
    handVisual.tiles.push(body.tile);
  }else if(body.type==='dora-remove'){
    if(!Number.isInteger(body.index)||body.index<0||body.index>=handVisual.tiles.length)throw new Error('Индикатор не найден.');
    handVisual.tiles.splice(body.index,1);
  }else handVisual.tiles=[];
}

async function command(body){
  switch(body.type){
    case 'show': {const key=body.key;if(key==='riichi'){
      const id=Number(body.playerId);
      if(state.ruleset!=='riichi'||!handVisual.key||!engine.authoritativeGameState.players.some(p=>p.id===id))throw new Error('Выберите игрока текущей раздачи.');
      if(body.target==='preview')engine.preview(key,id);
      else await changeProgram(engine.prepare(key,id));
      break;
    }if(!['vs','result','penalty','standings','tables'].includes(key))throw new Error('Неизвестная врезка');if(body.target==='preview'){engine.preview(key,body.resultId);if(key==='standings'&&(state.ruleset==='mcr'||provider===demo||Date.now()-ratingsAt>=settings.standingsPoll*1000))await refreshRatings();if(key==='tables'&&(state.ruleset==='mcr'||provider===demo))await refreshTables();break;}if(key==='result'||key==='penalty'){const item=body.resultId!=null?Number(body.resultId):key==='result'?engine.current?.pendingEvents.find(e=>e.kind==='result')?.id??engine.current?.resultCache.filter(e=>e.valid).at(-1)?.id:engine.current?.pendingEvents.find(e=>e.kind==='penalty')?.id;if(item==null)throw new Error('Нет доступного события');await showEvent(item,!engine.queueEvent(item),Boolean(body.allowCached));}else await changeProgram(engine.prepare(key));break;}
    case 'show-next': {const item=engine.current?.pendingEvents[0];if(!item)throw new Error('Очередь пуста');await showEvent(item.id);break;}
    case 'hide': if(body.target==='preview')engine.previewState={type:null,eventId:null,commandId:++engine.nextCommand};else await changeProgram(null);break;
    case 'exit-complete': if(body.target==='program')await finishExit(Number(body.commandId));break;
    case 'emergency': await changeProgram(null,true);break;
    case 'skip': {const item=engine.queueEvent(body.id);if(!item)throw new Error('Событие отсутствует');engine.processed(item.id);engine.pendingSync=true;if(engine.programState.phase==='hidden')await refreshGame({sync:true});break;}
    case 'sync': engine.pendingSync=true;if(await refreshGame({sync:true,refresh:archiveOnAir()})&&engine.programState.phase==='hidden'&&!plateTransitionPending)platesVisible=true;break;
    case 'refresh-ratings': await refreshRatings();break;
    case 'refresh-tables': await refreshTables();break;
    case 'refresh-games': {
      if(setupBusy())throw new Error('Дождитесь окончания загрузки MaCRa.');
      const candidate=liveCandidate;
      if(!candidate){await loadEventsAndGames();break;}
      if(!candidate.user)throw new Error('Войдите в MaCRa.');
      const {eventId,restoreGameId}=liveSetup;
      try{
        candidate.gamesByEvent.clear();
        await loadLiveEvents(candidate);
        if(candidate===liveCandidate&&eventId&&liveSetup.events.some(event=>event.id===eventId))await chooseLiveEvent(eventId,{refresh:true,restoreGameId});
      }catch(error){setupFailure(candidate,error);}
      break;
    }
    case 'settings': for(const key of Object.keys(settings))if(key!=='theme'&&Object.hasOwn(body.values,key))settings[key]=body.values[key];if(Object.hasOwn(body.values,'theme')){const requested=getTheme(body.values.theme).id;pendingTheme=requested===settings.theme?null:requested;}settings.vsLayout=getLayout(getTheme(settings.theme),settings.vsLayout);for(const key of ['gamePoll','standingsPoll'])settings[key]=Math.max(1,Number(settings[key])||3);for(const key of ['speed','resultSpeed','penaltySpeed'])settings[key]=Math.max(.25,Math.min(3,Number(settings[key])||1));for(const key of ['resultDuration','penaltyDuration'])settings[key]=Math.max(1,Math.min(120,Number(settings[key])||6));break;
    case 'select': {
      if(liveCandidate){await applyLiveGame(body);break;}
      if(provider!==demo)throw new Error('Войдите в MaCRa.');
      if(!demo.listGames(true).games.some(game=>game.id===Number(body.gameId)))throw new Error('Выберите партию Demo.');
      selectGame(body.gameId);await refreshGame();break;
    }
    case 'seat': {
      const index=Number(body.seat),playerId=Number(body.playerId);
      const players=engine.broadcastGameState?.players??[];
      if(!Number.isInteger(index)||index<0||index>=4||!players.some(player=>player.id===playerId))throw new Error('Неверное место');
      remapCameras(mapping=>{const other=mapping.indexOf(playerId);[mapping[index],mapping[other]]=[mapping[other],mapping[index]];});
      break;
    }
    case 'snapshot': {
      const game=engine.broadcastGameState;
      if(!game||!engine.vsSnapshot)throw new Error('Нет данных игры');
      const {physicalSeats,comments,portraits,portraitFlips}=snapshotMetadata(game);
      engine.vsSnapshot={...engine.vsSnapshot,players:structuredClone(game.players),physicalSeats,comments:structuredClone(comments),portraits:structuredClone(portraits),portraitFlips:structuredClone(portraitFlips)};
      engine.current.vsSnapshot=structuredClone(engine.vsSnapshot);break;
    }
    case 'comment': state.comments[String(body.playerId)]=String(body.value||'').slice(0,120);break;
    case 'penalty-comment': if(engine.queueEvent(body.id)?.kind!=='penalty')throw new Error('Штраф не найден');state.penaltyComments[`${engine.key}:${Number(body.id)}`]=String(body.value||'').slice(0,120);break;
    case 'portrait': {
      const silhouette=findSilhouette(body.value,silhouettes);
      const playerId=Number(body.playerId);
      if(!silhouette||!engine.broadcastGameState?.players.some(player=>player.id===playerId))throw new Error('Силуэт или игрок не найден.');
      state.portraits[playerId]=silhouette.id;
      break;
    }
    case 'portrait-flip': {
      const playerId=Number(body.playerId);
      if(!engine.broadcastGameState?.players.some(player=>player.id===playerId)||typeof body.value!=='boolean')throw new Error('Неверные параметры отражения.');
      if(body.value)portraitFlips[playerId]=true;
      else delete portraitFlips[playerId];
      break;
    }
    case 'reset-portraits': for(const key of Object.keys(state.portraits))delete state.portraits[key];for(const key of Object.keys(portraitFlips))delete portraitFlips[key];break;
    case 'scroll': if(!state.scroll[body.key])throw new Error('Неизвестная панель');state.scroll[body.key]={paused:Boolean(body.paused),position:Number(body.position)||0};break;
    case 'mode': if(body.mode!=='demo')throw new Error('Для Live используйте вход в MaCRa.');await switchToDemo(body.ruleset);break;
    case 'riichi-mark': case 'dora-add': case 'dora-remove': case 'dora-clear': setRiichiVisual(body);break;
    case 'connect': case 'connect-pantheon': await connectLive(body);break;
    case 'event': await chooseLiveEvent(body.eventId);break;
    case 'schedule': importSchedule(body.schedule);break;
    case 'simulate': if(provider!==demo)throw new Error('Симуляция доступна только в Demo');if(body.action==='disconnect')demoDisconnected=true;else if(body.action==='reconnect')demoDisconnected=false;else if(body.action==='correct'){demo.action(state.gameId,'undo');demo.action(state.gameId,demoRuleset==='riichi'?'tsumo':'self');}else if(body.action==='reseat'){remapCameras(mapping=>{if(mapping.length===4)mapping.unshift(mapping.pop());});}else if(demoRuleset==='riichi'&&body.action==='undo-result')demo.action(state.gameId,'undo');else if(body.action==='undo-result'||body.action==='undo-penalty'){const last=demo.data.games.find(g=>g.id===state.gameId)?.entries.at(-1);const penalty=['penalty','false mahjong'].includes(last?.outcome);if(!last||penalty!==(body.action==='undo-penalty'))throw new Error('Последнее событие имеет другой тип');demo.action(state.gameId,'undo');}else if(body.action==='next-round'){demo.nextRound();state.manualRound=demo.data.round;state.gameId=null;await loadEventsAndGames();}else if(body.action==='start-round'){const current=demo.data.games.find(g=>g.id===state.gameId);if(current?.status==='ended'){const id=demo.newGame(state.gameId);await loadEventsAndGames();selectGame(id);}else demo.startRound();}else demo.action(state.gameId,body.action==='next'?(demoRuleset==='riichi'?'ron':'deal-in'):body.action);retryAt=0;await refreshGame();break;
    case 'auto-simulate': if(body.enabled&&provider!==demo)throw new Error('Симуляция доступна только в Demo');clearInterval(simulationTimer);state.simulating=Boolean(body.enabled);if(state.simulating)simulationTimer=setInterval(async()=>{for(const game of demo.listGames().games.filter(item=>item.status==='live'))demo.action(game.id,(demoRuleset==='riichi'?['ron','tsumo','draw','chombo']:['deal-in','self','draw','penalty'])[Math.floor(Math.random()*4)]);await refreshGame();},12000);break;
    default:throw new Error('Неизвестная команда');
  }
  send();save();if(!['exit-complete','show','show-next'].includes(body.type))await processAuto();
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const publicFiles=new Map([
  ['/app.js','app.js'], ['/assets.js','assets.js'], ['/silhouettes.js','silhouettes.js'], ['/style.css','style.css'],
  ['/shared/graphics.js','shared/graphics.js'],
  ['/shared/program.js','shared/program.js'],
  ['/layouts/mcr/layout.css','themes/manga/layout.css'],
  ...['riichi-controls.js','themes/manga/manifest.js','themes/manga/layout.css','themes/sport/manifest.js','themes/sport/layout.css','shared/animation-controller.js',
    'shared/rendering.js','shared/theme-registry.js','presentation/contracts.js','presentation/mcr.js',
    'presentation/riichi.js','presentation/seating.js','components/tiles.js','components/permanent.js','components/program-views.js']
    .map(file=>['/'+file,file]),
  ['/diagnostics','diagnostics.html'], ['/diagnostics.js','diagnostics.js'], ['/client.js','client.js']
]);
const pageRoutes=new Set(['/','/control','/preview','/preview/assets','/overlay/program','/overlay/round',
  ...[1,2,3,4].map(i=>`/overlay/player/${i}`),
  ...['vs','result','penalty','standings','tables'].map(name=>`/overlay/${name}`)]);
const server=http.createServer(async(req,res)=>{
  const id=requestId(req);
  let commandType='unknown';
  try{
    const url=new URL(req.url,'http://localhost');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(!localRequest(req,port))return writeJson(res,403,{error:'Недопустимый адрес сервера'});
    if(req.method==='GET'&&url.pathname==='/api/identity')return writeJson(res,ready?200:503,{...identity,ready});
    if(req.method==='GET'&&url.pathname==='/api/state')return writeJson(res,200,publicState());
    if(req.method==='GET'&&url.pathname==='/api/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      clients.add(res);
      res.write(`retry: 1000\nid: ${stateRevision}\ndata: ${JSON.stringify(publicState())}\n\n`);
      res.on('close',()=>clients.delete(res));
      return;
    }
    if(req.method==='GET'&&url.pathname==='/api/diagnostics')return writeJson(res,200,{...identity,stateRevision,api:diagnostics()});
    if(req.method==='POST'&&['/api/command','/api/diagnostics'].includes(url.pathname)){
      log('http-received',{id,path:url.pathname,method:req.method,
        contentType:req.headers['content-type']==='application/json'?'json':'other',
        origin:req.headers.origin?req.headers.origin===`http://${req.headers.host}`?'same':'different':'absent',
        referer:req.headers.referer?'present':'absent',fetchSite:['same-origin','same-site','cross-site','none'].includes(req.headers['sec-fetch-site'])?req.headers['sec-fetch-site']:'absent',
        browser:req.headers['user-agent']?.includes(' OBS/')?'OBS CEF':'other'});
      if(!sameOrigin(req)){
        log('http-rejected',{id,status:403});
        return writeJson(res,403,{id,error:'Запрос должен исходить из этого приложения'});
      }
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')){
        log('http-rejected',{id,status:415});
        return writeJson(res,415,{id,error:'Ожидается Content-Type application/json'});
      }
      const body=await readJson(req);
      if(url.pathname==='/api/diagnostics')return writeJson(res,200,{id,ok:true,...identity,stateRevision});
      if(stopping||!ready)return writeJson(res,503,{id,error:'Сервер ещё не готов'});
      if(typeof body.type!=='string')throw new Error('Команда не указана');
      commandType=body.type.replace(/[^a-z-]/g,'').slice(0,32);
      log('command-execute',{id,type:commandType,stateRevision});
      await command(body);
      log('command-completed',{id,type:commandType,stateRevision,program:engine.programState.type,phase:engine.programState.phase});
      return writeJson(res,200,{id,stateRevision});
    }
    if(req.method!=='GET')return writeJson(res,405,{error:'Метод не поддерживается'});
    let file=publicFiles.has(url.pathname)?path.join('public',publicFiles.get(url.pathname)):null;
    if(pageRoutes.has(url.pathname))file='public/index.html';
    if(url.pathname.startsWith('/assets/')){
      const requested=decodeURIComponent(url.pathname.slice(8));
      const relative=requested==='frames/penalty-base.png'?'frames/result-base.png':requested;
      if(relative==='manifest.json'||/^(silhouettes|effects|lettering|winds|backgrounds|frames)\/[a-zA-Z0-9._-]+\.(png|svg|webp)$/.test(relative)||/^tiles\/(?:[1-9][mps]|[1-7]z)\.svg$/.test(relative))
        file=path.join('assets',relative);
    }
    if(!file)return writeJson(res,404,{error:'Ресурс не найден'});
    const content=await readFile(path.join(root,file));
    const html=file.endsWith('.html');
    res.writeHead(200,{'Content-Type':path.extname(file)==='.json'?'application/json; charset=utf-8':mime[path.extname(file)]||'image/webp','Cache-Control':'no-store'});
    res.end(html?content.toString('utf8').replaceAll('__MACRA_BUILD_ID__',release.buildId):content);
  }catch(error){
    if(req.method==='POST')log('command-rejected',{id,type:commandType,stateRevision});
    writeJson(res,error.code==='ENOENT'?404:400,{id,error:error.code==='ENOENT'?'Ресурс не найден':error.message});
  }
});
server.on('upgrade',(req,socket,head)=>{
  if(req.url!=='/api/updates'||!localRequest(req,port)||!sameOrigin(req)||!ready||stopping||sockets.clients.size>=128){
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  sockets.handleUpgrade(req,socket,head,client=>{
    client.alive=true;
    client.on('pong',()=>{client.alive=true;});
    client.on('error',()=>client.terminate());
    client.send(JSON.stringify(publicState()));
  });
});
async function shutdown(){
  if(stopping)return;
  stopping=true;
  log('server-stopping',{pid:process.pid,instanceId:identity.instanceId});
  clearInterval(gameInterval);
  clearInterval(heartbeat);
  clearInterval(simulationTimer);
  clearTimers();
  for(const client of clients)client.end();
  for(const client of sockets.clients)client.terminate();
  server.close();
  await savePromise;
  process.exitCode=0;
  process.stdin.pause();
}
if(identity.mode==='obs-managed'){
  process.stdin.on('end',shutdown);
  process.stdin.on('error',shutdown);
  process.stdin.resume();
}
process.on('SIGINT',shutdown);
process.on('SIGTERM',shutdown);
server.on('error',async error=>{
  if(error.code!=='EADDRINUSE'){console.error(`Не удалось запустить MahCaster: ${error.message}`);process.exitCode=1;return;}
  if(identity.mode==='obs-managed'){log('listen-failed',{code:error.code,port});process.exit(1);}
  try{
    const response=await fetch(`http://127.0.0.1:${port}/api/identity`,{signal:AbortSignal.timeout(2000)});
    const identity=await response.json();
    if(response.ok&&identity.name==='macra-broadcast'){
      console.log(`MahCaster уже запущен. Операторская панель: http://127.0.0.1:${port}/control`);
      return;
    }
  }catch{}
  console.error(`Порт 127.0.0.1:${port} занят другим приложением. Для Broadcast выберите другой порт, например: $env:PORT=4180; node src/server.js`);
  process.exitCode=1;
});
const startupDelay=Math.min(10000,Math.max(0,Number(process.env.MACRA_TEST_STARTUP_MS)||0));
if(startupDelay)await new Promise(resolve=>setTimeout(resolve,startupDelay));
if(!stopping)server.listen(port,'127.0.0.1',async()=>{
  await loadEventsAndGames();
  if(engine.current)await refreshGame();
  if(stopping)return;
  ready=true;
  log('http-ready',{port,...identity});
  heartbeat=setInterval(()=>{
    for(const client of clients)client.write(': keepalive\n\n');
    for(const client of sockets.clients){
      if(client.alive===false)client.terminate();
      else {client.alive=false;client.ping();}
    }
  },15000);
  gameInterval=setInterval(async()=>{
    const now=Date.now();
    if(!gameBusy&&!blocked.has('game')&&now>=retryAt&&state.gameId&&engine.authoritativeGameState?.status!=='ended'&&now-fastAt>=settings.gamePoll*1000){
      await refreshGame();await processAuto();
    }
    const p=engine.programState;
    if(p.phase==='hidden')return;
    if(state.ruleset==='riichi'&&p.type==='tables'&&!blocked.has('tables')&&now>=(sideRetries.get('tables')||0)&&now-tablesAt>=6000)await refreshTables();
    if(p.type==='standings'&&!blocked.has('ratings')&&now>=(sideRetries.get('ratings')||0)&&now-ratingsAt>=settings.standingsPoll*1000)await refreshRatings();
  },500);
});
