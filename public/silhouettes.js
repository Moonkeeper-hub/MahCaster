export const bundledSilhouettes = [
  {id:'samurai', file:'silhouettes/samurai.png', name:'Samurai', facesLeft:false},
  {id:'kitsune', file:'silhouettes/kitsune.png', name:'Kitsune', facesLeft:false},
  {id:'bearded-man', file:'silhouettes/bearded-man.png', name:'Bearded Man', facesLeft:false, autoOrient:false},
  {id:'riveter', file:'silhouettes/riveter.png', name:'Riveter', facesLeft:false},
  {id:'strategist', file:'silhouettes/strategist.png', name:'Стратег', facesLeft:false},
  {id:'challenger', file:'silhouettes/challenger.png', name:'Соперница', facesLeft:false},
  {id:'analyst', file:'silhouettes/analyst.png', name:'Аналитик', facesLeft:true}
];

// Positions in old configurations are tied to the original four portraits.
// Keep this list stable when reordering or extending the catalogue.
const legacySeats = ['strategist','challenger','analyst','riveter'];
const aliases = new Map([
  ['akagi','strategist'], ['saki','challenger'], ['ishida-uryu','analyst'], ['asuka','riveter']
]);

export function findSilhouette(value, available=bundledSilhouettes) {
  const id=Number.isInteger(value)?legacySeats[value]:(aliases.get(value)??value);
  return available.find(entry=>entry.id===id);
}

export function silhouetteFor(value, seat, available=bundledSilhouettes) {
  return findSilhouette(value,available)??findSilhouette(seat,available)??bundledSilhouettes[seat]??bundledSilhouettes[0];
}

export function silhouetteFlipped(silhouette, side, flip=false) {
  const automatic=side!==null&&silhouette.autoOrient!==false&&silhouette.facesLeft!==(side%2===1);
  return automatic!==Boolean(flip);
}
