import {riichiGame, riichiSeating, scoreMap, riichiHandLabel} from './riichi.js';
import {roundInfo} from './model.js';
import {completedStatistics} from './riichi-standings.js';

const title = 'Демо · Чемпионат риичи';
const names = Array.from({length:32},(_,i)=>'Демо игрок '+(i+1));
names[0]='Александра Лебедева-Воскресенская';

function newTable(id, turn, table) {
  const seats=names.slice((table-1)*4,table*4).map((name,i)=>({name,id:(table-1)*4+i+1}));
  return {id,turn,table,seats,start:[25000,25000,25000,25000],status:'live',entries:[],undone:[]};
}

function collect(game) {
  return game.entries.at(-1)?.after ?? {scores:game.start,number:1,honba:0,sticks:0,dealer:0};
}

const payout=(from,to,amount)=>({from,to,amount});
const commonYaku=[{id:33,name:'Риичи',han:1},{id:8,name:'Пинфу',han:1},{id:9,name:'Иипэйко',han:1}];
function hand(winner,details={}) {
  return {winner,han:4,fu:30,category:null,yaku:commonYaku,dora:1,uradora:0,akadora:0,...details};
}

function scenario(action, ids, before) {
  const {dealer}=before;
  const next=(dealer+1)%4, other=(dealer+2)%4, far=(dealer+3)%4;
  const [oya,child,third,fourth]=[dealer,next,other,far].map(i=>ids[i]);
  switch(action) {
    case 'dealer-tsumo':
      return {outcome:'tsumo',winners:[hand(oya,{value:12000,category:'Манган',han:5,fu:30,dora:2})],
        direct:[child,third,fourth].map(id=>payout(id,oya,4000)),retain:true};
    case 'tsumo':
      return {outcome:'tsumo',winners:[hand(child,{value:7900,han:4,fu:30})],
        direct:[payout(oya,child,3900),payout(third,child,2000),payout(fourth,child,2000)]};
    case 'multiple-ron':
      return {outcome:'multiron',loser:fourth,winners:[
        hand(child,{value:8000,category:'Манган',han:5,fu:40,dora:2}),
        hand(third,{value:2600,han:2,fu:40,dora:0,yaku:[{id:33,name:'Риичи',han:1},{id:13,name:'Якухай',han:1}]})],
        direct:[payout(fourth,child,8000),payout(fourth,third,2600)]};
    case 'draw':
      return {outcome:'draw',tenpai:[oya,child],noten:[third,fourth],
        direct:[payout(third,oya,1500),payout(fourth,child,1500)],retain:true};
    case 'draw-no-payments':
      return {outcome:'draw',tenpai:[],noten:ids,direct:[]};
    case 'draw-sticks':
      return {outcome:'draw',tenpai:[],noten:ids,direct:[],nextSticks:before.sticks+2};
    case 'abortive-draw':
      return {outcome:'abort',reason:'Абортивная ничья',direct:[],retain:true};
    case 'chombo':
      return {outcome:'chombo',offenders:[third],direct:[payout(third,oya,4000),payout(third,child,2000),payout(third,fourth,2000)],retain:true};
    case 'nagashi':
      return {outcome:'nagashi',winners:[{winner:child,category:'Манган',value:8000}],
        direct:[payout(oya,child,4000),payout(third,child,2000),payout(fourth,child,2000)]};
    case 'yakuman':
      return {outcome:'ron',loser:third,winners:[hand(child,{value:64000,category:'Двойной якуман',han:null,fu:null,dora:0,
        yaku:[{id:45,name:'Сууанко танки'}]})],direct:[payout(third,child,64000)]};
    case 'ron':
      return {outcome:'ron',loser:third,winners:[hand(child,{value:7700})],direct:[payout(third,child,7700)]};
    default:
      throw new Error('Неизвестный сценарий Demo Riichi');
  }
}

export class RiichiDemoProvider {
  ruleset='riichi';
  constructor(saved) {
    this.data=saved ?? {round:2,nextId:9,games:Array.from({length:8},(_,i)=>newTable(i+1,2,i+1))};
    this.data.preRoundRatings ??= {2:this.ratings()};
  }

  event() { return [{id:1,name:title,type:'tournament',visibility:'public'}]; }
  ratings() {
    const finished=this.data.games.filter(game=>game.status==='ended').map(game=>{
      const {scores}=collect(game);
      return riichiPlayers(game.seats,scoreMap(game.seats,scores),null)
        .map(player=>({playerId:player.id,score:player.score,place:player.place}));
    });
    const completed=completedStatistics(finished);
    return {ratings:names.map((name,i)=>({player_id:i+1,name,rank:i+1,
      games:0,...completed.get(i+1)})),below_minimum:[]};
  }
  listGames(all=false) {
    return {games:this.data.games.filter(g=>all===true||g.turn===this.data.round).map(g=>{
      const hand=collect(g);
      return {id:g.id,table:g.table,tournamentRound:g.turn,status:g.status,
        round:{num:hand.number,kanji:riichiHandLabel(hand.number)},honba:hand.honba,hands:g.entries.length,
        players:g.seats.map((p,i)=>({...p,gp:hand.scores[i]}))};
    }),has_more:false};
  }
  table(id) {
    const table=this.data.games.find(g=>g.id===id);
    if(!table)throw new Error('Выберите стол Demo Riichi');
    return table;
  }
  game(id) {
    const game=this.table(id),now=collect(game);
    return riichiGame(game.id,game.status,game.seats,scoreMap(game.seats,now.scores),
      {number:now.number,honba:now.honba,sticks:now.sticks,dealerId:game.seats[now.dealer].id},
      game.entries.map(item=>item.result));
  }
  action(id, action) {
    const game=this.table(id);
    if(action==='undo'){if(game.status==='live'&&game.entries.length)game.undone.push(game.entries.pop());return;}
    if(action==='finish'){game.status='ended';return;}
    if(game.status!=='live')throw new Error('Партия завершена');
    const before=collect(game),ids=game.seats.map(p=>p.id);
    const result=scenario(action,ids,before);
    const won=result.winners?.[0]?.winner;
    const contribution=(result.nextSticks??before.sticks)-before.sticks;
    const bets=ids.slice(0,contribution).map(from=>payout(from,null,1000));
    const award=won&&before.sticks?[payout(null,won,before.sticks*1000)]:[];
    const honba=[];
    if(won&&before.honba&&['ron','tsumo','multiron'].includes(result.outcome)){
      for(const row of result.direct)honba.push(payout(row.from,row.to,before.honba*(result.outcome==='tsumo'?100:300)));
    }
    const payments={direct:result.direct,honba,riichi:[...bets,...award]};
    const delta=ids.map(id=>Object.values(payments).flat().reduce((sum,p)=>sum+(p.to===id?p.amount:0)-(p.from===id?p.amount:0),0));
    const scores=before.scores.map((value,i)=>value+delta[i]);
    const honbaCount=result.outcome==='chombo' ? before.honba
      : result.retain || ['draw','nagashi'].includes(result.outcome) ? before.honba+1 : 0;
    const after={scores,number:before.number+(result.retain?0:1),honba:honbaCount,
      dealer:(before.dealer+(result.retain?0:1))%4,sticks:won?0:result.nextSticks??before.sticks};
    const seating=riichiSeating(game.seats,scoreMap(game.seats,before.scores),ids[before.dealer]);
    game.entries.push({after,result:{
      id:this.data.nextId++,sequence:game.entries.length+1,round:riichiHandLabel(before.number),outcome:result.outcome,
      ...seating,...roundInfo(before.number),scoresBefore:before.scores,scores,delta,registeredAt:new Date().toISOString(),
      winners:result.winners??[],loser:result.loser??null,offenders:result.offenders??[],
      tenpai:result.tenpai??null,noten:result.noten??null,reason:result.reason??null,payments,
    }});
  }
  startRound() {}
  nextRound() {
    this.data.round++;
    this.data.preRoundRatings[this.data.round]=this.ratings();
    for(let i=1;i<=8;i++)this.data.games.push(newTable(this.data.nextId++,this.data.round,i));
  }
  newGame(id) {
    const previous=this.table(id);
    if(previous.status!=='ended')throw new Error('Партия ещё не завершена');
    const game=newTable(this.data.nextId++,this.data.round,previous.table);
    this.data.games.push(game);
    return game.id;
  }
}
