// Saved bindings name the player who started at each camera's physical position.
export function initialCameraSeats(game, seatMap, gameKey) {
  const initial = game?.initialSeats ?? game?.players.map(player => player.id) ?? [];
  const saved = initial.map((_, slot) => seatMap?.[gameKey + ':' + slot]);
  const used = new Set();
  const mapped = saved.map(id => {
    if (!initial.includes(id) || used.has(id)) return null;
    used.add(id);
    return id;
  });
  const remaining = initial.filter(id => !used.has(id));
  return mapped.map(id => id ?? remaining.shift());
}

export function cameraSeats(game, seatMap, gameKey) {
  const initial = game?.initialSeats ?? game?.players.map(player => player.id) ?? [];
  const physical = game?.physicalSeats;
  const starting = initialCameraSeats(game, seatMap, gameKey);
  return physical ? starting.map(id => physical[initial.indexOf(id)]) : starting;
}
