// Each list contains the final results of one completed game.
export function completedStatistics(games) {
  const players = new Map();
  for (const results of games) {
    for (const {playerId, score, place} of results) {
      const stats = players.get(playerId) ?? {games:0, scoreSum:0, placesSum:0};
      stats.games++;
      stats.scoreSum = stats.scoreSum != null && Number.isSafeInteger(score) ? stats.scoreSum + score : null;
      stats.placesSum = stats.placesSum != null && Number.isInteger(place) && place >= 1 && place <= 4 ?
        stats.placesSum + place : null;
      players.set(playerId,stats);
    }
  }
  return new Map([...players].map(([id,stats]) => [id,{
    games:stats.games,
    completedGameScore:stats.scoreSum,
    averagePlace:stats.placesSum == null ? null : stats.placesSum / stats.games,
  }]));
}

export function pantheonStandings(list, completed) {
  const ratings = [];
  for (let start=0; start<list.length;) {
    const first = list[start];
    let end = start+1;
    while (end<list.length && Math.abs(first.rating-list[end].rating)<0.0001 &&
      Number.isFinite(first.rating) && Number.isFinite(list[end].rating)) end++;
    // Keep the API order and display official equal-rating place ranges as Sigrun does.
    const ratingPlace = end>start+1 ? `${start+1}-${end}` : start+1;
    for (let index=start; index<end; index++) {
      const player = list[index];
      const stats = completed?.get(player.id);
      const games = stats?.games ?? (completed || player.gamesPlayed===0 ? 0 : null);
      // Pantheon can include prefinished games for administrators. Use avgPlace
      // when the official aggregate agrees with the completed results.
      const place = stats?.averagePlace;
      const official = games>0 && player.gamesPlayed === games &&
        Number.isFinite(player.avgPlace) && player.avgPlace>=1 && player.avgPlace<=4 &&
        (place==null || Math.abs(player.avgPlace-place)<0.0001);
      ratings.push({
        rank:index+1,ratingPlace,player_id:player.id,name:player.title,
        games,tp:player.rating??null,completedGameScore:stats?.completedGameScore??null,
        averagePlace:official ? player.avgPlace : place??null,
      });
    }
    start = end;
  }
  return {ratings,below_minimum:[]};
}
