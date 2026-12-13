import {normalizeFinishedSession,normalizePantheonGame,normalizeTable,tableStatus} from './pantheon-model.js';
import {completedStatistics,pantheonStandings} from './riichi-standings.js';

export const pantheonDefaults=Object.freeze({
  frey:'https://userapi.riichimahjong.org',
  mimir:'https://gameapi.riichimahjong.org',
});
const routes=new Set(['Authorize','GetEvents','GetGameConfig','GetTablesState','GetCurrentSessions',
  'GetObservedTables','GetObservedTable','GetSessionOverview','GetLastRoundByHash','GetAllRounds','GetRatingTable','GetLastGames']);
const knownCodes=new Set(['bad_route','unauthenticated','permission_denied','not_found','invalid_argument',
  'failed_precondition','resource_exhausted','unavailable','internal']);
const limit=8*1024*1024;
const completedPageSize=30;
const completedPageLimit=100;
const completedCacheMs=300_000;
const validId=value=>Number.isSafeInteger(value)&&value>0;

function origin(input,name) {
  let url;
  try {url=new URL(input);}catch{}
  const local=url&&['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if(!url||(url.protocol!=='https:'&&!(local&&url.protocol==='http:'))||
      url.username||url.password||url.pathname!=='/'||url.search||url.hash)
    throw new Error('Введите конечный адрес '+name+' без пути и учётных данных. Для удалённого сервера нужен HTTPS.');
  return url.origin;
}
class PantheonError extends Error {
  constructor(message,{status=null,code=null,retryAfter=0,retryable=false}={}) {
    super(message);
    Object.assign(this,{status,code,retryAfter,retryable});
  }
}
function rpcError(response,data) {
  const code=knownCodes.has(data?.code)?data.code:null;
  const status=code==='unauthenticated'?401:code==='permission_denied'?403:response.status;
  const retryHeader=response.headers.get('retry-after');
  const retryAfter=retryHeader?(Number(retryHeader)*1000||Math.max(0,Date.parse(retryHeader)-Date.now())||0):0;
  const text=status===401?'Сессия Pantheon недействительна. Войдите снова.':
    status===403?'У аккаунта нет доступа к этим данным Pantheon.':
    status===429?'Pantheon ограничил частоту запросов.':
    status>=300&&status<400?'Pantheon перенаправил запрос. Проверьте конечный адрес.':'Pantheon вернул HTTP '+status+'.';
  return new PantheonError(text,{status,code,retryAfter,retryable:status===429||status>=500});
}
async function boundedBody(response) {
  if(!response.body)return Buffer.alloc(0);
  const reader=response.body.getReader();
  let total=0;const chunks=[];
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)return Buffer.concat(chunks,total);
      total+=value.byteLength;
      if(total>limit){await reader.cancel();throw new PantheonError('Ответ Pantheon превышает 8 МБ.');}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
}
const optionalObserver=error=>['bad_route','permission_denied'].includes(error.code)||error.status===404||error.status===403;
const fingerprint=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)
  ?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);

export class PantheonProvider {
  ruleset='riichi';
  #session=null;
  #lifecycle=new AbortController();
  #poll=new AbortController();
  #rules=new Map();
  #tables=new Map();
  #observer=new Map();
  #observerMissing=false;
  #history=new Map();
  #seats=new Map();
  #unknownYaku=new Set();
  #completed=new Map();
  #ratingRevision=new Map();

  constructor({freyUrl=pantheonDefaults.frey,mimirUrl=pantheonDefaults.mimir}={}) {
    this.frey=origin(freyUrl,'Frey');
    this.base=origin(mimirUrl,'Mimir');
    this.metrics=[];
    this.totalRequests=0;
    this.totalErrors=0;
    this.totalBytes=0;
  }
  get diagnostics() {
    return {observer:this.#observerMissing?[false]:[...new Set(this.#observer.values())],unknownYaku:[...this.#unknownYaku].sort((a,b)=>a-b)};
  }
  #disableObserver(eventId,error) {
    this.#observer.set(eventId,false);
    if(error.status===404||error.code==='bad_route')this.#observerMissing=true;
  }
  cancelGame() {this.#poll.abort();this.#poll=new AbortController();}
  cancel() {this.#session=null;this.#lifecycle.abort();this.cancelGame();}

  async #rpc(method, body, eventId, signal) {
    if(!routes.has(method))throw new Error('Недоступный метод Pantheon.');
    const auth=method==='Authorize';
    if(!auth&&!this.#session)throw new PantheonError('Войдите в Pantheon.',{status:401});
    const service=auth?'Frey':'Mimir';
    const path='/v2/common.'+service+'/'+method;
    const metric={method:'POST',path,status:null,contentType:null,bytes:0,ms:0,at:Date.now(),failed:false};
    const headers={'Content-Type':'application/json',Accept:'application/json'};
    if(this.#session&&!auth){
      headers['X-Auth-Token']=this.#session.token;
      headers['X-Current-Person-Id']=String(this.#session.id);
      if(eventId)headers['X-Current-Event-Id']=String(eventId);
    }
    const signals=[this.#lifecycle.signal,AbortSignal.timeout(8000)];
    if(signal)signals.push(signal);
    try {
      const response=await fetch((auth?this.frey:this.base)+path,{method:'POST',body:JSON.stringify(body),headers,
        redirect:'manual',signal:AbortSignal.any(signals)});
      metric.status=response.status;
      metric.contentType=response.headers.get('content-type')?.split(';')[0]??null;
      const bytes=await boundedBody(response);
      metric.bytes=bytes.length;
      let value;
      try{value=JSON.parse(bytes.toString('utf8'));}catch{}
      if(!response.ok){
        const error=rpcError(response,value);
        if(error.status===401)this.#session=null;
        throw error;
      }
      if(metric.contentType!=='application/json'||!value||typeof value!=='object'||Array.isArray(value))
        throw new PantheonError('Pantheon вернул неожиданный формат ответа.');
      return value;
    } catch (problem) {
      metric.failed=true;
      if(problem instanceof PantheonError)throw problem;
      if(this.#lifecycle.signal.aborted||signal?.aborted)throw new PantheonError('Запрос Pantheon отменён.');
      throw new PantheonError(problem.name==='TimeoutError'?'Pantheon не ответил вовремя.':'Соединение с Pantheon недоступно.',{retryable:true});
    } finally {
      metric.ms=Date.now()-metric.at;
      this.totalRequests++;
      this.totalErrors+=Number(metric.failed);
      this.totalBytes+=metric.bytes;
      this.metrics.push(metric);
      if(this.metrics.length>250)this.metrics.shift();
    }
  }
  async login(email,password) {
    const data=await this.#rpc('Authorize',{email,password});
    if(!validId(data.personId)||typeof data.authToken!=='string'||!data.authToken)
      throw new PantheonError('Не удалось подтвердить сессию Pantheon.',{status:401});
    this.#session={id:data.personId,token:data.authToken};
    this.#observerMissing=false;
    for(const cache of [this.#rules,this.#tables,this.#observer,this.#history,this.#seats,this.#completed,this.#ratingRevision])cache.clear();
    return {id:data.personId};
  }
  async event() {
    const events=[];
    for(let offset=0;offset<500;offset+=100){
      const page=await this.#rpc('GetEvents',{limit:100,offset,filterUnlisted:false});
      if(!Array.isArray(page.events)){
        if(!page.total)break;
        throw new PantheonError('Pantheon не вернул список турниров.');
      }
      for(const row of page.events)if(validId(row.id)&&typeof row.title==='string')events.push({id:row.id,name:row.title,finished:row.finished===true});
      if(page.events.length<100||offset+100>=page.total)break;
    }
    return events;
  }

  async #readRules(eventId) {
    let rules=this.#rules.get(eventId);
    if(!rules){
      const config=await this.#rpc('GetGameConfig',{eventId},eventId);
      rules=config.rulesetConfig??{};
      this.#rules.set(eventId,rules);
    }
    if(rules.withSanma)throw new PantheonError('Турнир Pantheon использует санма. Поддерживаются партии на четырёх игроков.');
  }

  async listTables(eventId,{finished=false}={}) {
    await this.#readRules(eventId);
    let entries;
    let observed=!this.#observerMissing&&this.#observer.get(eventId)!==false;
    if(observed){
      try{
        const result=await this.#rpc('GetObservedTables',{eventId},eventId);
        entries=result.tables??[];
        this.#observer.set(eventId,true);
      }catch(error){
        if(!optionalObserver(error))throw error;
        observed=false;
        this.#disableObserver(eventId,error);
      }
    }
    if(!observed){
      try{
        entries=(await this.#rpc('GetTablesState',{eventId,omitLastRound:true},eventId)).tables??[];
      }catch(error){if(error.status!==403)throw error;entries=[];}
      if(!entries.length&&!finished){
        entries=(await this.#rpc('GetCurrentSessions',{eventId,playerId:this.#session.id},eventId)).sessions??[];
      }
    }
    if(!Array.isArray(entries))throw new PantheonError('Pantheon вернул неверный формат списка столов.');
    const previous=this.#tables.get(eventId)??new Map();
    const tables=entries.map(item=>{
      const prior=previous.get(item.sessionHash);
      const table=normalizeTable(item,prior);
      return table&&{...prior,...table,eventId};
    }).filter(Boolean);
    if(!tables.length&&entries.some(item=>item.players?.length===3))
      throw new PantheonError('Доступные столы Pantheon используют санма. ');
    for(const table of tables)previous.set(table.id,table);
    this.#tables.set(eventId,previous);
    return {games:tables,has_more:false};
  }

  async listGames(eventId,{refresh=false,finished=false}={}) {
    await this.#readRules(eventId);
    const [current,archive]=await Promise.allSettled([this.listTables(eventId,{finished}),this.#completedGames(eventId,{refresh})]);
    if(archive.status==='rejected')throw archive.reason;
    const completed=archive.value;
    if(current.status==='rejected'&&(!completed||current.reason.status===401))throw current.reason;
    const tables=current.value?.games??[];
    const known=this.#tables.get(eventId)??new Map();
    const history=completed?.catalogue??[];
    for(const archived of history){
      const prior=known.get(archived.id);
      if(prior?.status==='live'&&tables.includes(prior))continue;
      known.set(archived.id,{...prior,...archived,table:prior?.table??null});
    }
    this.#tables.set(eventId,known);
    const ids=new Set([...tables,...history].map(game=>game.id));
    return {games:[...ids].map(id=>known.get(id)),has_more:false,historyComplete:completed?.complete??false};
  }

  async game(hash,eventId,_status,{refresh=false}={}) {
    const selected=this.#tables.get(eventId)?.get(hash);
    if(!selected)throw new PantheonError('Выберите стол из доступного списка Pantheon.',{status:403});
    const signal=this.#poll.signal;
    const archived=selected.status==='ended';
    let overview, rounds;
    if(!archived&&!this.#observerMissing&&this.#observer.get(eventId)){
      try {
        const observed=await this.#rpc('GetObservedTable',{eventId,sessionHash:hash},eventId,signal);
        if(observed.view?.table?.sessionHash!==hash||!observed.view?.state)throw new PantheonError('Неполный ответ наблюдателя Pantheon.');
        overview={state:observed.view.state,players:observed.view.table.players};
        selected.status=tableStatus(observed.view.status);
        rounds=observed.rounds??[];
      }catch(error){if(!optionalObserver(error))throw error;this.#disableObserver(eventId,error);}
    }
    if(!overview){
      const body={sessionHash:hash};
      overview=await this.#rpc('GetSessionOverview',body,eventId,signal);
      if(overview.eventId!==eventId)throw new PantheonError('Стол относится к другому турниру Pantheon.',{status:403});
      if(Number.isSafeInteger(overview.tableIndex)&&overview.tableIndex>0)selected.table=overview.tableIndex;
      const previous=this.#history.get(hash);
      let result;
      if(!archived){
        try{result=await this.#rpc('GetLastRoundByHash',body,eventId,signal);}
        catch(error){if(error.code!=='not_found')throw error;}
      }
      const signature=fingerprint([result?.round??null,overview.state?.roundIndex??null,overview.state?.honbaCount??null]);
      if(refresh||!previous||(archived?!previous.archived:signature!==previous.signature||Date.now()-previous.checkedAt>=60000)){
        const history=await this.#rpc('GetAllRounds',body,eventId,signal);
        rounds=history.rounds??[];
        if(!Array.isArray(rounds))throw new PantheonError('Pantheon вернул неверный формат истории.');
        this.#history.set(hash,{rounds,signature,archived,checkedAt:Date.now()});
      }else rounds=previous.rounds;
    }
    const game=normalizePantheonGame(selected,overview,rounds,this.#rules.get(eventId),this.#seats.get(hash),this.#unknownYaku);
    this.#seats.set(hash,game.players.map(p=>p.id));
    return {...game,table:selected.table};
  }

  async ratings(eventId,{isOpen=()=>true}={}) {
    const result=await this.#rpc('GetRatingTable',{eventIdList:[eventId],orderBy:'rating',order:'desc',onlyMinGames:false},eventId);
    if(result.list&&!Array.isArray(result.list))throw new PantheonError('Pantheon вернул неверный формат рейтинга.');
    const list=result.list??[];
    if(!list.length||list.every(player=>player.gamesPlayed===0))return pantheonStandings(list,new Map());
    const revision=JSON.stringify(list.map(player=>[player.id,player.gamesPlayed,player.rating,player.avgPlace]).sort((a,b)=>a[0]-b[0]));
    const previous=this.#ratingRevision.get(eventId);
    const hadCatalogue=this.#completed.has(eventId);
    this.#ratingRevision.set(eventId,revision);
    let cached=await this.#completedGames(eventId,{isOpen,refresh:previous!=null&&previous!==revision});
    if(previous==null&&hadCatalogue&&cached?.statistics&&list.some(player=>
      player.gamesPlayed>(cached.statistics.get(player.id)?.games??0))){
      cached=await this.#completedGames(eventId,{isOpen,refresh:true});
    }
    return pantheonStandings(list,cached?.statistics);
  }

  async #completedGames(eventId,{isOpen=()=>true,refresh=false}={}) {
    let entry=this.#completed.get(eventId);
    if(!entry||(entry.expires!==Infinity&&(refresh||Date.now()>=entry.expires))){
      entry={expires:Infinity};
      this.#completed.set(eventId,entry);
      entry.pending=this.#readCompleted(eventId,isOpen).then(records=>{
        entry.expires=records===undefined ? 0 : Date.now()+completedCacheMs;
        return records??null;
      }).catch(error=>{
        entry.expires=Date.now()+completedCacheMs;
        if(error.status===401)throw error;
        return null;
      });
    }
    return entry.pending;
  }

  async #readCompleted(eventId,isOpen) {
    const games=new Map();
    let total;
    for(let page=0;page<completedPageLimit;page++){
      if(!isOpen())return undefined;
      const result=await this.#rpc('GetLastGames',{eventIdList:[eventId],limit:completedPageSize,
        offset:games.size,orderBy:'id',order:'asc'},eventId);
      // Twirp may omit empty repeated fields and the zero-valued total.
      const pageGames=result.games??[];
      const count=result.totalGames??0;
      if(!Array.isArray(pageGames)||!Number.isSafeInteger(count)||count<0||
        count>completedPageSize*completedPageLimit||count!==(total??count))return null;
      total=count;
      for(const game of pageGames){
        if(typeof game?.sessionHash!=='string'||!game.sessionHash||games.has(game.sessionHash))return null;
        const {sessionHash,date,players,finalResults}=game;
        games.set(sessionHash,{sessionHash,date,players,finalResults});
      }
      if(games.size===total){
        const all=[...games.values()];
        const catalogue=all.map(game=>normalizeFinishedSession(game,eventId)).filter(Boolean);
        const results=all.map(game=>game.finalResults);
        const valid=results.every(rows=>Array.isArray(rows)&&rows.length&&rows.every(row=>validId(row?.playerId))&&
          new Set(rows.map(row=>row.playerId)).size===rows.length);
        return {catalogue,complete:catalogue.length===all.length,statistics:valid?completedStatistics(results):null};
      }
      if(!pageGames.length||games.size>total)return null;
    }
    return null;
  }
}
