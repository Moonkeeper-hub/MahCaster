import {absoluteScore, averagePlace, eventSnapshot, numeric, otherTables, playerPlate, portrait, scoreRows, standings, versus} from './contracts.js';

const outcomes = {
  ron: ['result.ron', 'РОН'], multiron: ['result.ron', 'МНОЖЕСТВЕННЫЙ РОН'],
  tsumo: ['result.tsumo', 'ЦУМО'], draw: ['result.draw', 'НИЧЬЯ'], abort: ['result.draw', 'АБОРТИВНАЯ НИЧЬЯ'],
  chombo: ['result.penalty', 'ЧОМБО'], nagashi: [null, 'НАГАСИ-МАНГАН'],
};

function result(state, id, type) {
  const event = eventSnapshot(state, id);
  if (!event) return null;
  const players = new Map((event.players ?? []).map(player => [player.id, player]));
  const name = id => id == null ? 'Стол' : players.get(id)?.name ?? 'Игрок ' + id;
  const person = id => id == null ? null : {
    name: name(id), portrait: players.has(id) ? portrait(state, players.get(id)) : null,
  };
  const transfers = (rows = []) => rows.map(row => ({from: name(row.from), to: name(row.to), amount: numeric(row.amount)}));
  const [lettering, label] = outcomes[event.outcome] ?? [null, event.outcome];
  const penalty = type === 'penalty' || event.outcome === 'chombo';
  const winners = (event.winners ?? []).map(win => ({
    ...person(win.winner),
    value: win.value == null ? null : numeric(win.value),
    facts: [win.category, win.han == null ? null : win.han + ' хан', win.fu == null ? null : win.fu + ' фу',
      win.open == null ? null : win.open ? 'Открытая рука' : 'Закрытая рука'].filter(Boolean),
    yaku: (win.yaku ?? []).map(item => item.name + (Number.isFinite(item.han) ? ' · ' + item.han + ' хан' : '')),
    bonuses: [['Доры', win.dora], ['Урадоры', win.uradora], ['Акадоры', win.akadora],
      ['Кандоры', win.kandora], ['Канурадоры', win.kanuradora]]
      .filter(([, value]) => value > 0).map(([label, value]) => label + ' ×' + value),
    payments: transfers(event.payments?.direct?.filter(row => row.to === win.winner)),
  }));
  const playersLabel = ids => ids.map(name).join(', ') || '—';
  const paidWinners = new Set((event.winners ?? []).map(win => win.winner));
  const primary = winners[0] ?? person((event.offenders ?? [])[0] ?? event.loser);
  return {
    title: penalty ? label : event.outcome === 'multiron' || event.outcome === 'abort' ? label : 'РЕЗУЛЬТАТ РАЗДАЧИ',
    label, lettering, penalty, gold: event.outcome === 'tsumo', draw:['draw','abort'].includes(event.outcome),
    discard:!penalty&&event.loser!=null, round: event.round,
    person: primary, winners,
    lines: [
      event.loser == null || penalty ? null : 'Дискард ' + name(event.loser),
      winners.length === 1 && primary.value != null ? 'Стоимость: ' + primary.value : null,
      penalty && event.value != null ? 'Штраф: ' + numeric(event.value) : null,
      event.reason,
      event.tenpai ? 'Тенпай · ' + playersLabel(event.tenpai) : null,
      event.noten ? 'Нотен · ' + playersLabel(event.noten) : null,
      event.offenders?.length > 1 ? 'Игроки · ' + playersLabel(event.offenders) : null,
      penalty ? state.penaltyComments?.[state.gameKey + ':' + event.id] : null,
    ].filter(Boolean),
    payments: [
      ['Выплаты', transfers(event.payments?.direct?.filter(row => !paidWinners.has(row.to)))],
      ['Хонба', transfers(event.payments?.honba)],
      ['Палочки риичи', transfers(event.payments?.riichi)],
    ].filter(([, rows]) => rows.length),
    scores: scoreRows(event),
  };
}

export const riichi = {
  player: (state, seat) => playerPlate(state, seat, state.riichiVisual?.marks),
  round: state => state.handLabel ? {
    label: state.handLabel,
    indicators: state.riichiVisual?.tiles ?? [],
    honba: state.broadcastGameState?.riichi?.honba ?? 0,
    sticks: state.broadcastGameState?.riichi?.sticks ?? 0,
  } : null,
  vs: state => versus(state, row => [
    {label:'Сумма игровых очков', value:row?.completedGameScore, format:absoluteScore},
    {label:'Среднее место', value:row?.averagePlace, format:averagePlace},
  ].filter(({value}) => Number.isFinite(value)).map(({label,value,format}) => ({label, value:format(value)}))),
  result,
  riichi: (state, id) => {
    const player = state.broadcastGameState?.players.find(item => item.id === id);
    return player && {label: 'РИИЧИ', lettering: 'riichi.lettering', person: {name: player.name, portrait: portrait(state, player)}, scores: []};
  },
  standings: state => standings(state, ['Место', 'Игрок', 'Игры', 'Сумма игровых очков', 'Среднее место'],
    row => [numeric(row.games), absoluteScore(row.completedGameScore), averagePlace(row.averagePlace)], {splitIdentity:true}),
  tables: state => otherTables(state, () => true,
    game => [game.round?.kanji, game.honba > 0 ? '×' + game.honba : null].filter(Boolean), numeric),
};
