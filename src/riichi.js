import {ranks,roundInfo,winds} from './model.js';

export const seatWinds = winds;
export const riichiOutcomes = new Set(['ron','tsumo','multiron','draw','abort','chombo','nagashi']);

export function riichiHandLabel(round) {
  return Number.isInteger(round) && round >= 1 && round <= 16
    ? seatWinds[Math.floor((round-1)/4)] + ((round-1)%4+1) : null;
}

export function riichiPlayers(seats, scores, dealerId) {
  if (seats.length !== 4 || new Set(seats.map(p=>p.id)).size !== 4 || seats.some(p=>!Number.isSafeInteger(p.id)||p.id<=0))
    throw new Error('MahCaster поддерживает только четырёхместный риичи. Санма недоступна.');
  const dealer = seats.findIndex(p=>p.id===dealerId);
  const values = seats.map(p=>scores.get(p.id));
  const places = values.every(Number.isFinite) ? ranks(values) : [];
  return seats.map((p, index)=>({
    id:p.id, name:p.name, seat:index, startingWind:seatWinds[index],
    wind:dealer < 0 ? null : seatWinds[(index-dealer+4)%4],
    score:values[index] ?? null, place:places[index] ?? null,
  }));
}

export function riichiGame(id, status, seats, scores, hand, entries) {
  const num=hand.number ?? null;
  const seating=riichiSeating(seats,scores,hand.dealerId);
  const warnings=seating.dealerId==null && status==='live' ? ['Pantheon: текущий дилер не подтверждён, ветра не показаны.'] : [];
  return {id,status,ruleset:'riichi',round:{...roundInfo(num),kanji:riichiHandLabel(num)},
    ...seating,entries,riichi:hand,seatWarnings:warnings};
}

export function riichiSeating(seats,scores,dealerId) {
  const ids=seats.map(player=>player.id);
  const players=riichiPlayers(seats,scores,dealerId).map(player=>({...player,physicalSeat:player.seat}));
  return {players,initialSeats:ids,physicalSeats:ids,dealerId:ids.includes(dealerId)?dealerId:null};
}

export function riichiHandKey(game) {
  if (game?.ruleset!=='riichi' || game.status!=='live') return null;
  const last = game.entries.at(-1);
  return JSON.stringify([game.id,game.round.num,game.riichi.honba,game.entries.length,last?.id??null,last?.outcome??null]);
}

export function scoreMap(players, scores) {
  return new Map(players.map((p,i)=>[p.id,scores[i]]));
}
