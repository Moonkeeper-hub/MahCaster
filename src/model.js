const winds = ['東', '南', '西', '北'];
const fields = ['east_score', 'south_score', 'west_score', 'north_score'];
const roundWinds = [[0,1,2,3],[1,2,3,0],[2,3,0,1],[3,0,1,2],[1,0,3,2],[0,3,2,1],[3,2,1,0],[2,1,0,3],[3,2,1,0],[2,1,0,3],[1,0,3,2],[0,3,2,1],[2,3,0,1],[3,0,1,2],[0,1,2,3],[1,2,3,0]];
export const windAt=(round,index)=>winds[roundWinds[(Math.max(1,round)-1)%16]?.[index]??index];

export function handLabel(game) {
  const number=game?.round?.num;
  return game?.status==='live' && Number.isInteger(number) && number>=1 && number<=16
    ? `${winds[Math.floor((number-1)/4)]}${(number-1)%4+1}` : null;
}

export function ranks(scores) {
  return scores.map(score => 1 + scores.filter(other => other > score).length);
}

export function adaptGame(view) {
  if (!view?.log || !Array.isArray(view.log.players) || view.log.players.length !== 4) {
    throw new Error('В ответе MaCRa отсутствуют четыре начальных места');
  }
  const players = view.log.players.map((player, seat) => {
    const current = view.player_scores?.find(item => item.id === player.id);
    if (!current || !Number.isFinite(current.score)) throw new Error('Неполный счёт игрока');
    return { id: player.id, name: player.name, seat, startingWind: winds[seat], wind: current.wind, score: current.score };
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
    return { id: entry.id, sequence: entry.event_sequence, round: entry.round, outcome: entry.outcome,
      winner: entry.winner || null, loser: entry.loser || null, value: entry.value, scores, scoresBefore, delta,
      registeredAt: entry.created_at || null,
      players: players.map((player, index) => ({id:player.id, name:player.name, seat:player.seat, startingWind:player.startingWind, wind: windAt(entry.round,index)})) };
  });
  return { id: view.id, status: view.status, round: view.round, players, entries };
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
