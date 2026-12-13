import {silhouetteFor, silhouetteFlipped} from '../silhouettes.js';
import {cameraSeats} from './seating.js';

export const signed = value => value == null ? '—' : Number(value) > 0 ? '+' + value : String(value);
export const numeric = value => Number.isFinite(value) ? String(value).replace('.', ',') : '—';
const pointFormat = new Intl.NumberFormat('ru-RU');
export const absoluteScore = value => Number.isFinite(value) ? pointFormat.format(value).replace('-', '−') : '—';
export const averagePlace = value => Number.isFinite(value) ? value.toFixed(2).replace('.', ',') : '—';
export const ratingRows = ratings => [...(ratings?.ratings ?? []), ...(ratings?.below_minimum ?? [])];
export const eventSnapshot = (state, id) => state.pendingEvents.find(e => e.id === id)?.snapshot ??
  state.resultCache.find(e => e.id === id && e.valid);
export const statusLabel = status => ({
  created: 'не начата', live: 'в процессе', ended: 'завершена', cancelled: 'отменена',
})[status] ?? '';

export function portrait(state, player, side, snapshot) {
  const assignment = snapshot?.portraits ?? state.portraits;
  const silhouette = silhouetteFor(assignment?.[player.id], player.seat, state.silhouettes);
  const flips = snapshot?.portraitFlips ?? state.portraitFlips;
  return {...silhouette, flip: silhouetteFlipped(silhouette, side, flips?.[player.id])};
}

export function playerPlate(state, seat, marks = []) {
  const players = state.broadcastGameState?.players ?? [];
  const id = (state.cameraSeats ?? cameraSeats(state.broadcastGameState, state.seatMap, state.gameKey))[seat];
  const player = players.find(p => p.id === id);
  return player && {
    id: player.id, wind: player.wind, name: player.name, rank: player.place, score: player.score,
    accent: {comment: state.comments?.[player.id], declared: marks.includes(player.id)},
  };
}

export function versus(state, statistics, {showMissingRank = false} = {}) {
  const snapshot = state.vsSnapshot;
  if (!snapshot) return null;
  const byId = new Map(snapshot.players.map(player => [player.id, player]));
  const ratings = snapshot.ratingBasis === 'before-tour' ? ratingRows(snapshot.ratings) : [];
  return {
    tournament: snapshot.tournament, round: snapshot.round, table: snapshot.table,
    cards: (snapshot.physicalSeats ?? [...byId.keys()]).flatMap((id, side) => {
      const player = byId.get(id);
      if (!player) return [];
      const rating = ratings.find(row => row.player_id === id);
      return [{
        name: player.name, wind: player.startingWind,
        rank: rating?.rank ?? (showMissingRank ? '—' : null),
        place: player.place,
        portrait: portrait(state, player, side, snapshot),
        statistics: statistics(rating),
        comment: snapshot.comments?.[id],
      }];
    }),
  };
}

export function scoreRows(event, rankFor) {
  const byId = new Map((event.players ?? []).map((p, index) => [p.id, {
    id: p.id, name: p.name, wind: p.wind, delta: event.delta?.[index], total: event.scores?.[index],
    rank: rankFor?.(event.scores, index),
  }]));
  return (event.physicalSeats ?? [...byId.keys()]).map(id=>byId.get(id)).filter(Boolean);
}

export function standings(state, columns, values, {splitIdentity = false} = {}) {
  const players = new Set(state.broadcastGameState?.players.map(player => player.id));
  return {
    columns, splitIdentity,
    rows: ratingRows(state.ratings).map(row => ({
      selected: players.has(row.player_id),
      rank: splitIdentity ? row.ratingPlace ?? row.rank : row.rank,
      name: row.name,
      cells: [...(splitIdentity ? [row.ratingPlace ?? row.rank, row.name] : [`${row.rank ?? '—'}   ${row.name}`]), ...values(row)],
    })),
  };
}

export function otherTables(state, include, details, format) {
  return state.games.filter(game => game.id !== state.gameId && include(game)).map(game => ({
    table: game.table, status: statusLabel(game.status), details: details(game),
    players: game.players.map(p => ({name: p.name, value: format(p.gp), delta: p.gp})),
  }));
}
