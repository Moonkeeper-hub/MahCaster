import {riichiGame,riichiHandLabel,riichiSeating} from './riichi.js';
import {roundInfo} from './model.js';

const yakuNames={
  1:'Тойтой',2:'Хонрото',3:'Сананко',4:'Сансёку доко',5:'Санканцу',6:'Сууканцу',7:'Сууанко',
  8:'Пинфу',9:'Иипэйко',10:'Рянпэйко',11:'Сансёку додзюн',12:'Иццу',
  13:'Якухай',14:'Якухай ×2',15:'Якухай ×3',16:'Якухай ×4',18:'Сёсангэн',19:'Дайсангэн',
  20:'Сёсуси',21:'Дайсуси',22:'Цуисо',23:'Танъяо',24:'Тянта',25:'Дзюнтян',26:'Тинрото',
  27:'Хоницу',28:'Тиницу',29:'Тюрэнпото',30:'Рюисо',31:'Титойцу',32:'Кокуси мусо',
  33:'Риичи',34:'Дабуру риичи',35:'Иппацу',36:'Мэндзэн цумо',37:'Хайтэй',38:'Ринсян кайхо',
  39:'Тэнхо',40:'Тихо',41:'Хотэй',42:'Тянкан',43:'Рэнхо',44:'Открытое риичи',45:'Сууанко танки',
  46:'Дзюнсэй тюрэнпото',47:'Кокуси мусо, 13 ожиданий',48:'Восток места',49:'Восток раунда',
  50:'Юг места',51:'Юг раунда',52:'Запад места',53:'Запад раунда',54:'Север места',
  55:'Север раунда',56:'Красный дракон',57:'Зелёный дракон',58:'Белый дракон',
};
const yakuman=new Set([6,7,19,20,21,22,26,29,30,32,39,40,45,46,47]);
const outcomes=['ron','tsumo','multiron','draw','abort','chombo','nagashi'];
const validId=value=>Number.isSafeInteger(value)&&value>0;
const finite=value=>Number.isFinite(value)?value:null;
const integer=value=>Number.isSafeInteger(value)?value:null;
const list=value=>Array.isArray(value)?value:[];
const scores=values=>new Map(list(values).filter(item=>validId(item?.playerId)&&Number.isFinite(item.score)).map(item=>[item.playerId,item.score]));

function normalizePayments(raw) {
  return Object.fromEntries(['direct','honba','riichi'].map(kind=>[kind,list(raw?.[kind])
    .filter(row=>Number.isFinite(row?.amount)&&row.amount!==0)
    .map(row=>({from:validId(row.from)?row.from:null,to:validId(row.to)?row.to:null,amount:row.amount}))]));
}

function classify(win, rules, ids) {
  const special=ids.filter(id=>yakuman.has(id));
  if(special.length){
    const multiplicity=special.reduce((sum,id)=>sum+(rules?.doubleYakuman?.includes(id)?2:1),0);
    return {special:true,category:rules?.withMultiYakumans&&multiplicity>1?multiplicity+'× якуман':'Якуман'};
  }
  const han=finite(win.han),fu=finite(win.fu);
  if(!rules||han===null)return {category:null};
  if(han>=13&&rules.withKazoe)return {category:'Кадзоэ-якуман'};
  if(han>=11)return {category:'Санбайман'};
  if(han>=8)return {category:'Байман'};
  if(han>=6)return {category:'Ханэман'};
  if(han===5||(fu>0&&fu*2**(han+2)>=2000)||rules.withKiriageMangan&&(han===4&&fu===30||han===3&&fu===60))
    return {category:'Манган'};
  return {category:null};
}

function normalizeWin(raw, rules, payments, unknownYaku) {
  const ids=list(raw.yaku).filter(id=>Number.isSafeInteger(id)&&id!==-1);
  const {category,special}=classify(raw,rules,ids);
  const yaku=ids.map(id=>{
    if(!Object.hasOwn(yakuNames,id))unknownYaku.add(id);
    return {id,name:yakuNames[id]??'Яку №'+id};
  });
  const value=payments.direct.filter(row=>row.to===raw.winnerId).reduce((sum,row)=>sum+row.amount,0);
  return {winner:raw.winnerId,yaku,category,value:value||null,han:special?null:finite(raw.han),
    fu:special?null:finite(raw.fu),open:typeof raw.openHand==='boolean'?raw.openHand:null,
    dora:finite(raw.dora),uradora:finite(raw.uradora),akadora:finite(raw.akadora),
    kandora:finite(raw.kandora),kanuradora:finite(raw.kanuradora)};
}

export function tableStatus(status) {
  const key=typeof status==='string'?status.replace(/^SESSION_STATUS_/,'').toLowerCase():status;
  if(key===1||key==='inprogress')return 'live';
  if(key===3||key==='finished'||key===2||key==='prefinished')return 'ended';
  if(key===4||key==='cancelled')return 'cancelled';
  if(key===5||key==='planned')return 'created';
  return 'unknown';
}

export function normalizeTable(raw, prior) {
  if(typeof raw.sessionHash!=='string'||!raw.sessionHash.length)return null;
  const points=scores(raw.scores);
  const players=list(raw.players).filter(p=>validId(p?.id)).map(p=>({id:p.id,name:p.title??'',gp:points.get(p.id)??finite(p.score)}));
  if(players.length!==4||new Set(players.map(p=>p.id)).size!==4)return null;
  return {id:raw.sessionHash,table:integer(raw.tableIndex??prior?.table),tournamentRound:null,
    status:tableStatus(raw.status??(raw.planned?'planned':null)),players,
    round:{num:integer(raw.currentRoundIndex),kanji:riichiHandLabel(raw.currentRoundIndex)}};
}

export function normalizeFinishedSession(raw,eventId) {
  const players=list(raw.players).filter(p=>validId(p?.id));
  if(players.length!==4||new Set(players.map(p=>p.id)).size!==4)return null;
  const finalResults=list(raw.finalResults).filter(row=>validId(row?.playerId));
  const scoresById=new Map(finalResults.map(row=>[row.playerId,row.score]));
  return {
    id:raw.sessionHash,eventId,status:'ended',table:null,tournamentRound:null,startedAt:null,
    endedAt:typeof raw.date==='string'&&raw.date ? raw.date : null,
    players:players.map(p=>({id:p.id,name:p.title??'',gp:finite(scoresById.get(p.id))})),
    finalResults,
  };
}

// Pantheon supplies the starting wind order in SessionOverview. Keep its IDs
// for the entire session, even when individual response arrays arrive reordered.
export function normalizePantheonGame(session, overview, rows, rules, knownSeats, unknownYaku=new Set()) {
  const saved=list(overview.players);
  const people=new Map(saved.map(p=>[p.id,p]));
  if(rules?.withSanma||saved.length!==4||people.size!==4||saved.some(p=>!validId(p.id)))
    throw new Error('В Pantheon выбран неподдерживаемый стол. Нужны четыре реальных игрока.');
  const order=knownSeats?.length===4&&new Set(knownSeats).size===4&&knownSeats.every(id=>people.has(id))?knownSeats:saved.map(p=>p.id);
  const seats=order.map(id=>({id,name:people.get(id).title??''}));
  const state=overview.state;
  if(!state||typeof state!=='object')throw new Error('Pantheon вернул неполное состояние партии.');
  const current=scores(state.scores);
  for(const p of saved)if(!current.has(p.id)&&Number.isFinite(p.score))current.set(p.id,p.score);
  const entries=[];
  let before=Number.isFinite(rules?.startPoints)?order.map(()=>rules.startPoints):order.map(()=>null);
  for(const [index,row] of list(rows).entries()){
    const outcome=outcomes.find(key=>row?.round?.[key]&&typeof row.round[key]==='object');
    if(!outcome)continue;
    const hand=row.round[outcome];
    const after=scores(row.scores),delta=scores(row.scoresDelta);
    const payments=normalizePayments(row.payments);
    const winnersRaw=outcome==='multiron'?list(hand.wins):['ron','tsumo'].includes(outcome)?[hand]:[];
    const winners=winnersRaw.filter(w=>people.has(w.winnerId)).map(w=>normalizeWin(w,rules,payments,unknownYaku));
    const tenpai=['draw','nagashi'].includes(outcome)&&Array.isArray(hand.tempai)?hand.tempai.filter(id=>people.has(id)):null;
    const round=roundInfo(integer(row.roundIndex)||integer(hand.roundIndex)||null);
    entries.push({id:index+1,sequence:index+1,round:riichiHandLabel(round.num),...round,outcome,winners,
      loser:people.has(hand.loserId)?hand.loserId:null,
      offenders:list(hand.loserIds).filter(id=>people.has(id)),tenpai,noten:tenpai&&order.filter(id=>!tenpai.includes(id)),
      reason:typeof hand.reason==='string'?hand.reason:null,payments,
      scores:order.map(id=>after.get(id)??null),scoresBefore:before,
      delta:order.map((id,i)=>delta.get(id)??(after.has(id)&&before[i]!==null?after.get(id)-before[i]:null)),
      ...riichiSeating(seats,new Map(order.map((id,i)=>[id,before[i]])),row.dealer),
    });
    before=order.map(id=>after.get(id)??null);
  }
  const status=state.finished?'ended':session.status==='unknown'?'live':session.status;
  const game=riichiGame(session.id,status,seats,current,{number:integer(state.roundIndex),dealerId:integer(state.dealer),
    honba:integer(state.honbaCount),sticks:integer(state.riichiCount)},entries);
  if(entries.some(entry=>entry.dealerId==null))game.seatWarnings.push('Pantheon: у некоторых сдач не подтверждён дилер, исторические ветра не показаны.');
  return game;
}
