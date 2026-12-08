import {ranks} from './model.js';

export const seatWinds = ['東', '南', '西', '北'];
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
  return {id,status,ruleset:'riichi',round:{num,kanji:riichiHandLabel(num)},
    players:riichiPlayers(seats,scores,hand.dealerId),entries,riichi:hand};
}

export function riichiHandKey(game) {
  if (game?.ruleset!=='riichi' || game.status!=='live') return null;
  const last = game.entries.at(-1);
  return JSON.stringify([game.id,game.round.num,game.riichi.honba,game.entries.length,last?.id??null,last?.outcome??null]);
}

export function scoreMap(players, scores) {
  return new Map(players.map((p,i)=>[p.id,scores[i]]));
}
