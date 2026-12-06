import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ranks, adaptGame, reconcile } from '../src/model.js';

test('места учитывают равенство очков', () => assert.deepEqual(ranks([24, 24, -12, -36]), [1, 1, 3, 4]));
test('журнал сохраняет реальные дельты и идентификаторы', () => {
  const players = [1,2,3,4].map(id => ({ id, name: String(id) }));
  const game = adaptGame({ id: 8, status: 'live', round: { num: 2 }, player_scores: players.map((p, i) => ({...p, wind: ['東','南','西','北'][i], score: [52,-36,-8,-8][i]})), log: { players, round_logs: [{id: 42, event_sequence: 1, round: 1, outcome: 'deal-in', winner: 1, loser: 2, value: 28, east_score: 52, south_score: -36, west_score: -8, north_score: -8}] } });
  assert.deepEqual(game.entries[0].delta, [52,-36,-8,-8]);
  assert.equal(reconcile(game.entries, game.entries).length, 1);
  assert.equal(reconcile(game.entries, [])[0].cancelled, true);
});
