import {riichiOutcomes} from './riichi.js';
import {restoreSeating} from './model.js';
const RESULTS = new Set(['deal-in', 'self', 'draw']);
const copy = value => structuredClone(value);
function resultSignature(entry) {
  const {initialSeats,physicalSeats,dealerId,num,roundWind,handNumber,players,...result}=entry;
  return JSON.stringify({...Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b))),
    players:players?.map(player=>player.id)});
}

export class BroadcastState {
  constructor(saved = {}) {
    this.games = saved.games || {};
    this.key = null;
    this.authoritativeGameState = null;
    this.broadcastGameState = null;
    this.vsSnapshot = null;
    this.programState = { phase: 'hidden', type: null, commandId: 0 };
    this.previewState = { type: null, eventId: null, commandId: 0 };
    this.pendingSync = false;
    this.lastSync = null;
    this.nextCommand = Date.now();
  }
  select(eventId, gameId, namespace = '') {
    this.key = `${namespace}${eventId}:${gameId}`;
    this.games[this.key] ||= { resultCache: [], technicalEventState: {}, pendingEvents: [], initialized: false, broadcastGameState: null, vsSnapshot: null };
    const game = this.current;
    this.broadcastGameState = game.broadcastGameState = restoreSeating(game.broadcastGameState);
    this.vsSnapshot = game.vsSnapshot;
    this.authoritativeGameState = null;
    this.programState = { phase: 'hidden', type: null, commandId: ++this.nextCommand };
    this.pendingSync = false;
  }
  clear() {
    this.key=null;
    this.authoritativeGameState=null;
    this.broadcastGameState=null;
    this.vsSnapshot=null;
    this.pendingSync=false;
    this.programState={phase:'hidden',type:null,commandId:++this.nextCommand};
  }
  get current() { return this.games[this.key]; }
  fixTourSnapshot(metadata) {
    if (!this.vsSnapshot) return;
    const snapshot = this.vsSnapshot;
    const sameTour = snapshot.round === metadata.round;
    const keepRatings = sameTour && snapshot.ratingBasis === 'before-tour' && snapshot.ratings;
    this.vsSnapshot = {...snapshot, tournament:metadata.tournament, round:metadata.round, table:metadata.table,
      ratings:keepRatings || copy(metadata.preRoundRatings ?? null), ratingBasis:'before-tour',
      provenance:keepRatings ? snapshot.provenance : metadata.provenance};
    this.current.vsSnapshot = copy(this.vsSnapshot);
  }
  ingest(game, eventId, metadata = {}) {
    const slot = this.current;
    if (!slot) throw new Error('Партия не выбрана');
    const first = !slot.initialized;
    if (metadata.archive) slot.pendingEvents = [];
    const active = new Set(game.entries.map(entry => String(entry.id)));
    let cancellation = false;
    for (const [id, item] of Object.entries(slot.technicalEventState)) {
      if (item.valid && !active.has(id)) {
        item.valid = false; cancellation = true;
        const result = slot.resultCache.find(entry => String(entry.id) === id);
        if (result) result.valid = false;
        slot.pendingEvents = slot.pendingEvents.filter(entry => String(entry.id) !== id);
      }
    }
    for (const entry of game.entries) {
      const id = String(entry.id);
      const signature = JSON.stringify(entry);
      const prior = slot.technicalEventState[id];
      if (!prior || prior.signature !== signature || !prior.valid) {
        const snapshot = { ...copy(entry), tournamentId: eventId, gameId: game.id,
          physicalSeats:copy(entry.physicalSeats??game.initialSeats??game.players.map(p=>p.id)), valid: true };
        const kind = game.ruleset==='riichi' ? (riichiOutcomes.has(entry.outcome)?'result':null) :
          ['penalty','false mahjong'].includes(entry.outcome) ? 'penalty' : RESULTS.has(entry.outcome) ? 'result' : null;
        slot.technicalEventState[id] = { signature, valid: true, sequence: entry.sequence, kind };
        if (kind === 'result') {
          const index = slot.resultCache.findIndex(value => value.id === entry.id);
          if (index >= 0) slot.resultCache[index] = snapshot; else slot.resultCache.push(snapshot);
        }
        const queued=slot.pendingEvents.find(value=>value.id===entry.id);
        if(queued) {queued.snapshot=snapshot;queued.kind=kind;queued.sequence=entry.sequence;}
        else if (!first && kind && !metadata.archive &&
          (!prior?.valid||resultSignature(JSON.parse(prior.signature))!==resultSignature(entry))) {
          slot.pendingEvents.push({ id: entry.id, kind, sequence: entry.sequence, registeredAt: entry.registeredAt, snapshot, status: 'pending' });
        }
      }
    }
    this.authoritativeGameState = copy(game);
    if (first) {
      slot.initialized = true;
      if (!this.broadcastGameState) this.sync(game);
      if (!this.vsSnapshot) {
        this.vsSnapshot = { gameId: game.id, tournament: metadata.tournament || '', round: metadata.round || null, table: metadata.table || null, players: copy(game.players), physicalSeats:copy(metadata.physicalSeats||game.players.map(p=>p.id)), ratings: metadata.preRoundRatings ? copy(metadata.preRoundRatings) : null, comments:copy(metadata.comments||{}), portraits:copy(metadata.portraits||{}), portraitFlips:copy(metadata.portraitFlips||{}), ratingBasis:'before-tour', provenance: metadata.provenance ?? (metadata.preRoundRatings ? 'предтуровой снимок' : 'рейтинг до тура недоступен') };
        slot.vsSnapshot = copy(this.vsSnapshot);
      }
    }
    return { cancellation, cancelledOnAir: cancellation && this.programState.eventId != null && !active.has(String(this.programState.eventId)) };
  }
  sync(game) {
    if (!game) { this.pendingSync = true; return; }
    this.broadcastGameState = copy(game); this.current.broadcastGameState = copy(game);
    this.pendingSync = false; this.lastSync = new Date().toISOString();
  }
  result(id) { return this.current.resultCache.find(entry => entry.id === Number(id) && entry.valid); }
  queueEvent(id) { return this.current.pendingEvents.find(entry => entry.id === Number(id)); }
  processed(id) { this.current.pendingEvents = this.current.pendingEvents.filter(entry => entry.id !== Number(id)); }
  prepare(type, eventId = null, replay = false) { return {type, eventId: eventId == null ? null : Number(eventId), replay, commandId: ++this.nextCommand}; }
  preview(type, eventId = null) { this.previewState = this.prepare(type, eventId); }
}
