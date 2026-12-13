import {completedStatistics} from './riichi-standings.js';

export const positiveId = value => Number.isSafeInteger(value) && value > 0;

export function readSchedule(input,{pantheon=false}={}) {
  if (!input || typeof input.complete !== 'boolean' || !Array.isArray(input.assignments)) {
    throw new Error('В рассадке нужны complete и массив assignments.');
  }
  const slots = new Set(), ids = new Set();
  const assignments = input.assignments.map(row => {
    const {gameId, sessionHash, round, table} = row ?? {};
    const id=pantheon ? sessionHash : gameId;
    if (![round,table].every(positiveId) || (pantheon ? typeof id!=='string'||!id||id.length>256 : !positiveId(id)))
      throw new Error(pantheon?'Укажите sessionHash и положительные целые round и table.':'gameId, round и table должны быть целыми положительными числами.');
    const slot = `${round}:${table}`;
    if (ids.has(id) || slots.has(slot)) throw new Error('В рассадке повторяется партия или стол внутри тура.');
    ids.add(id);
    slots.add(slot);
    return {gameId:id, round, table};
  });
  return {complete:input.complete, assignments};
}

export function catalogue(games, schedule, {pantheon=false}={}) {
  const byId = new Map((schedule?.assignments || []).map(row => [row.gameId, row]));
  return [...new Map(games.map(game => [game.id,game])).values()].map(game => {
    const entry = byId.get(game.id);
    return {...game, tournamentRound:entry?.round ?? null, table:entry?.table ?? (pantheon?game.table:null)};
  });
}

export function beforePantheonTour(games,schedule,round,historyComplete) {
  if(!historyComplete||!schedule?.complete||!positiveId(round)||games.some(game=>game.tournamentRound===null))return null;
  const previous=games.filter(game=>game.tournamentRound<round);
  if(previous.some(game=>game.status!=='ended'||game.finalResults?.length!==4||
    !game.players.every(player=>game.finalResults.some(row=>row.playerId===player.id &&
      Number.isSafeInteger(row.score)&&positiveId(row.place)&&row.place<=4))))return null;
  const statistics=completedStatistics(previous.map(game=>game.finalResults));
  return {ratings:[...statistics].map(([player_id,stats])=>({player_id,...stats})),below_minimum:[]};
}

const placePoints = [4, 2, 1, 0];

// Matches GameScore.CalculateTP and the numeric(4,3) storage of MaCRa.
export function tournamentPoints(scores) {
  const ordered = [...scores].sort((a,b) => b-a);
  return scores.map(score => {
    const start = ordered.indexOf(score), end = ordered.lastIndexOf(score) + 1;
    const total = placePoints.slice(start, end).reduce((sum, points) => sum + points, 0);
    return Math.round(total / (end - start) * 1000) / 1000;
  });
}

function compareBestGames(a, b) {
  for (let i=0;i<Math.min(a.length,b.length);i++) if (a[i] !== b[i]) return b[i]-a[i];
  return b.length-a.length;
}

export function beforeTour(games, schedule, round, minGames) {
  if (!schedule?.complete || !positiveId(round) || !positiveId(minGames) ||
      games.some(game => game.tournamentRound === null)) return null;
  const previous = schedule.assignments.filter(row => row.round < round);
  const byId = new Map(games.map(game => [game.id, game]));
  const totals = new Map();
  for (const {gameId} of previous.sort((a,b) => a.gameId-b.gameId)) {
    const game = byId.get(gameId);
    if (game?.status !== 'ended' || game.players.length !== 4 ||
        new Set(game.players.map(player => player.id)).size !== 4 ||
        !game.players.every(player => Number.isSafeInteger(player.gp))) return null;
    const points = tournamentPoints(game.players.map(player => player.gp));
    game.players.forEach((player,index) => {
      const row = totals.get(player.id) || {player_id:player.id, name:player.name, games:0, tp:0, gp:0, best:[]};
      row.games++;
      row.tp = Math.fround(row.tp+Math.fround(points[index]));
      row.gp += player.gp;
      row.best.push(player.gp);
      totals.set(player.id,row);
    });
  }
  for (const row of totals.values()) row.best.sort((a,b) => b-a);
  const ordered = [...totals.values()].sort((a,b) => b.tp-a.tp || b.gp-a.gp ||
    compareBestGames(a.best,b.best) || a.player_id-b.player_id);
  const ratings = [], below_minimum = [];
  for (const {best, ...row} of ordered) {
    row.tp = Math.round(row.tp*1000)/1000;
    if (row.games >= minGames) ratings.push({...row, rank:ratings.length+1});
    else below_minimum.push(row);
  }
  return {ratings, below_minimum, min_games:minGames};
}
