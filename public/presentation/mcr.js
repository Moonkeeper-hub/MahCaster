import {eventSnapshot, otherTables, playerPlate, portrait, scoreRows, signed, standings, versus} from './contracts.js';

const rank = (scores, index) => 1 + scores.filter(value => value > scores[index]).length;
const outcomes = {
  'deal-in': ['result.winDiscard', 'МАДЖОНГ'],
  self: ['result.winSelfDraw', 'МАДЖОНГ СО СТЕНЫ'],
  draw: ['result.draw', 'НИЧЬЯ'],
  'false mahjong': [null, 'ЛОЖНЫЙ МАДЖОНГ'],
};

function result(state, id, type) {
  const event = eventSnapshot(state, id);
  if (!event) return null;
  const penalty = type === 'penalty' || event.outcome === 'penalty' || event.outcome === 'false mahjong';
  const find = id => event.players?.find(player => player.id === id);
  const loser = find(event.loser);
  const person = penalty ? loser : find(event.winner) ?? loser;
  const [lettering, label] = penalty ? ['result.penalty', 'ШТРАФ'] : outcomes[event.outcome] ?? [null, event.outcome];
  return {
    penalty, gold: event.outcome === 'self', draw:event.outcome==='draw', discard:event.outcome==='deal-in', lettering, label, round: event.round,
    title: penalty ? 'ШТРАФ' : 'РЕЗУЛЬТАТ РАЗДАЧИ',
    person: person && {name: person.name, portrait: portrait(state, person)},
    lines: [
      event.outcome === 'deal-in' ? 'Дискард ' + (loser?.name ?? '-') : null,
      event.value ? (penalty ? 'Штраф: ' : 'Стоимость: ') + event.value : null,
      penalty ? state.penaltyComments?.[state.gameKey + ':' + event.id] : null,
    ].filter(Boolean),
    scores: scoreRows(event, rank),
  };
}

export const mcr = {
  player: playerPlate,
  round: state => state.handLabel ? {label: state.handLabel, indicators: [], honba: 0, sticks: 0} : null,
  vs: state => versus(state, row => [
    {label: 'ТО', value: row?.games > 0 ? row.tp : '—'},
    {label: 'Среднее ТО', value: row?.games > 0 && row.tp != null ? (row.tp / row.games).toFixed(2).replace('.', ',') : '—'},
  ], {showMissingRank: true}),
  result,
  standings: state => standings(state, ['Место · Игрок', 'Игры', 'ТО', 'ИО', 'Среднее'],
    row => [row.games, row.tp, signed(row.gp), row.games ? (row.tp / row.games).toFixed(2) : '—']),
  tables: state => otherTables(state,
    game => game.status === 'live' && (state.manualRound == null || game.tournamentRound === state.manualRound),
    () => [], signed),
};
