export const winds = ['東', '南', '西', '北'];
const fields = ['east_score', 'south_score', 'west_score', 'north_score'];
const mcrSeating = [[0,1,2,3],[1,0,3,2],[2,3,1,0],[3,2,0,1]];
export function roundInfo(num) {
  const valid = Number.isInteger(num) && num>=1 && num<=16;
  return {num, roundWind:valid?winds[Math.floor((num-1)/4)]:null, handNumber:valid?(num-1)%4+1:null};
}

export function mcrSeatOrder(num) {
  return roundInfo(num).roundWind ? mcrSeating[Math.floor((num-1)/4)] : null;
}

export function windAt(num, initialSeat) {
  const seat = mcrSeatOrder(num)?.indexOf(initialSeat);
  return seat>=0 ? winds[(seat-(num-1)%4+4)%4] : null;
}

export function seatState(players, physicalSeats, dealerId) {
  return {
    initialSeats:players.map(player=>player.id),
    physicalSeats,
    dealerId,
    players:players.map(player=>({...player,physicalSeat:physicalSeats?.indexOf(player.id)??null})),
  };
}

function mcrSeatState(players, num, supplied) {
  const expected=mcrSeatOrder(num)?.map(index=>players[index].id)??null;
  const physicalSeats=expected?.every((id,index)=>id===supplied?.[index]) ? supplied : expected;
  const seated=players.map((player,index)=>({...player,wind:windAt(num,index)}));
  return seatState(seated,physicalSeats,seated.find(player=>player.wind==='東')?.id??null);
}

export function restoreSeating(game) {
  if (!game || Object.hasOwn(game,'physicalSeats')) return game;
  const num=game.round?.num;
  return {...game,round:{...game.round,...roundInfo(num)},
    ...(game.ruleset==='riichi'
      ? seatState(game.players,game.players.map(player=>player.id),game.riichi?.dealerId??null)
      : mcrSeatState(game.players,num))};
}

export function handLabel(game) {
  const number=game?.round?.num;
  return game?.status==='live' && Number.isInteger(number) && number>=1 && number<=16
    ? `${winds[Math.floor((number-1)/4)]}${(number-1)%4+1}` : null;
}

export function ranks(scores) {
  return scores.map(score => 1 + scores.filter(other => other > score).length);
}

export function adaptGame(view) {
  if (!view?.log || !Array.isArray(view.log.players) || view.log.players.length !== 4 ||
      new Set(view.log.players.map(player=>player.id)).size!==4) {
    throw new Error('В ответе MaCRa отсутствуют четыре начальных места');
  }
  const players = view.log.players.map((player, seat) => {
    const current = view.player_scores?.find(item => item.id === player.id);
    if (!current || !Number.isFinite(current.score)) throw new Error('Неполный счёт игрока');
    return { id: player.id, name: player.name, seat, startingWind: winds[seat], score: current.score };
  });
  const places = ranks(players.map(player => player.score));
  players.forEach((player, index) => { player.place = places[index]; });
  let previous = [0, 0, 0, 0];
  const entries = (view.log.round_logs || []).map(entry => {
    const scores = fields.map(field => entry[field]);
    if (!scores.every(Number.isFinite)) throw new Error('Неполный счёт в журнале');
    const scoresBefore = [...previous];
    const delta = scores.map((score, index) => score - previous[index]);
    previous = scores;
    const placesBefore=ranks(scoresBefore);
    const seating=mcrSeatState(players.map((player,i)=>({...player,score:scoresBefore[i],place:placesBefore[i]})),entry.round);
    return { id: entry.id, sequence: entry.event_sequence, round: entry.round, ...roundInfo(entry.round), outcome: entry.outcome,
      winner: entry.winner || null, loser: entry.loser || null, value: entry.value, scores, scoresBefore, delta,
      registeredAt: entry.created_at || null,
      ...seating };
  });
  const num=view.round?.num;
  const seating=mcrSeatState(players,num,view.player_scores.map(player=>player.id));
  const seatWarnings=[];
  if(!seating.physicalSeats)seatWarnings.push('MaCRa: не подтверждён номер сдачи. Проверьте исходные места в настройках камер.');
  else if(seating.players.some(player=>view.player_scores.find(row=>row.id===player.id).wind!==player.wind))
    seatWarnings.push('MaCRa: ветра в API расходятся с порядком MCR для этой сдачи.');
  return { id: view.id, status: view.status, round:{...view.round,...roundInfo(num)}, ...seating, entries, seatWarnings };
}

export function reconcile(oldEntries, incoming) {
  const next = new Map(oldEntries.map(entry => [entry.id, { ...entry }]));
  const active = new Set(incoming.map(entry => entry.id));
  for (const entry of next.values()) if (!active.has(entry.id)) entry.cancelled = true;
  for (const entry of incoming) {
    const old = next.get(entry.id);
    next.set(entry.id, { ...entry, cancelled: false, corrected: old ? ['sequence', 'round', 'outcome', 'winner', 'loser', 'value', 'scores', 'delta'].some(key => JSON.stringify(old[key]) !== JSON.stringify(entry[key])) : false });
  }
  return [...next.values()];
}
