import {tournamentPoints} from './selection.js';

const WINDS = ['東', '南', '西', '北'];
const ROUND_WINDS = [[0,1,2,3],[1,2,3,0],[2,3,0,1],[3,0,1,2],[1,0,3,2],[0,3,2,1],[3,2,1,0],[2,1,0,3],[3,2,1,0],[2,1,0,3],[1,0,3,2],[0,3,2,1],[2,3,0,1],[3,0,1,2],[0,1,2,3],[1,2,3,0]];
const NAMES = ['Александр Морозов','Илья Соколов','Андрей Волков','Михаил Кузнецов','Никита Орлов','Дмитрий Федоров','Иван Смирнов','Алексей Попов','Сергей Новиков','Павел Козлов','Денис Лебедев','Максим Власов','Тимур Беляев','Владимир Елисеев','Егор Егоров','Кирилл Михайлов','Николай Громов','Роман Петров','Игорь Антонов','Олег Миронов','Юрий Лапин','Артём Борисов','Виктор Нестеров','Константин Зайцев','Георгий Семёнов','Евгений Степанов','Фёдор Комаров','Василий Захаров','Анатолий Белов','Леонид Фомин','Борис Титов','Ярослав Матвеев'];
const fields = ['east_score','south_score','west_score','north_score'];

export class DemoProvider {
  constructor(saved) {
    this.data = saved || { round: 1, nextId: 1, players: NAMES.map((name, i) => ({id:i+1,name,games:0,tp:0,gp:0})), games: [] };
    if (!saved) {
      this.startRound();
      for (const game of this.data.games) { this.action(game.id,'deal-in'); this.action(game.id,'self'); this.action(game.id,'finish'); }
      this.data.round=2; this.startRound();
    }
  }
  startRound() {
    if (this.data.games.some(g => g.tournamentRound === this.data.round)) return;
    this.data.preRoundRatings ||= {};
    this.data.preRoundRatings[this.data.round] = this.ratings();
    for (let table = 1; table <= 8; table++) {
      const shift = (this.data.round - 1) * 7;
      const players = Array.from({length:4}, (_, i) => this.data.players[((table - 1) * 4 + i + shift) % 32].id);
      this.data.games.push({id:this.data.nextId++, tournamentRound:this.data.round, table, players, entries:[], undone:[], status:'live', round:1, scores:[0,0,0,0]});
    }
  }
  event() { return [{id:1,name:'Кубок MaCRa — демонстрация',type:'tournament',visibility:'public'}]; }
  ratings() {
    const list = [...this.data.players].sort((a,b) => b.tp-a.tp || b.gp-a.gp).map((p,i) => ({rank:p.games ? i+1 : undefined,player_id:p.id,name:p.name,games:p.games,tp:p.tp,gp:p.gp}));
    return {ratings:list.filter(p=>p.games),below_minimum:list.filter(p=>!p.games),min_games:1};
  }
  listGames(all = false) {
    return {games:this.data.games.filter(g=>all===true||g.tournamentRound===this.data.round).map(g=>({id:g.id,status:g.status,tournamentRound:g.tournamentRound,table:g.table,round:{num:g.round,kanji:`${WINDS[Math.floor((g.round-1)/4)%4]}${(g.round-1)%4+1}`},hands:g.entries.length,players:g.players.map((id,i)=>({id,name:this.data.players[id-1].name,gp:g.scores[i],wind:WINDS[ROUND_WINDS[(g.round-1)%16][i]]}))})),has_more:false};
  }
  game(id) {
    const g = this.data.games.find(item=>item.id===Number(id));
    if (!g) throw new Error('Партия не найдена');
    const players = g.players.map(id=>({id,name:this.data.players[id-1].name}));
    return {id:g.id,status:g.status,round:{num:g.round,kanji:`${WINDS[Math.floor((g.round-1)/4)%4]}${(g.round-1)%4+1}`},log_size:g.entries.length,rules:{},player_scores:players.map((p,i)=>({...p,score:g.scores[i],wind:WINDS[ROUND_WINDS[(g.round-1)%16][i]]})),log:{id:g.id,players,round_logs:g.entries,undone:g.undone}};
  }
  action(id, type) {
    const g = this.data.games.find(item=>item.id===Number(id));
    if (!g) throw new Error('Партия не найдена');
    if (type==='undo') {
      if (g.status!=='live' || !g.entries.length) return;
      const removed=g.entries.pop(); g.undone.push(removed);
      g.scores=g.entries.length ? fields.map(f=>g.entries.at(-1)[f]) : [0,0,0,0];
      g.round=removed.round; return;
    }
    if (type==='finish') {
      if(g.status!=='live') return;
      g.status='ended'; const points=tournamentPoints(g.scores);
      g.players.forEach((id,i)=>{const p=this.data.players[id-1];p.games++;p.gp+=g.scores[i];p.tp+=points[i];}); return;
    }
    if(g.status!=='live') throw new Error('Партия завершена');
    const n=g.entries.length, winner=n%4, loser=(winner+1)%4, value=type==='penalty'?8:type==='false mahjong'?30:28;
    const delta=type==='deal-in' ? [0,1,2,3].map(i=>i===winner?value+24:i===loser?-value-8:-8) : type==='self' ? [0,1,2,3].map(i=>i===winner?3*(value+8):-value-8) : type==='penalty' ? [0,1,2,3].map(i=>i===loser?-value:0) : type==='false mahjong' ? [0,1,2,3].map(i=>i===loser?-value:value/3) : [0,0,0,0];
    g.scores=g.scores.map((v,i)=>v+delta[i]);
    const entry={id:this.data.nextId++,round:g.round,event_sequence:1+g.entries.filter(e=>e.round===g.round).length,outcome:type,winner:type==='self'||type==='deal-in'?g.players[winner]:0,loser:['deal-in','penalty','false mahjong'].includes(type)?g.players[loser]:0,value:type==='draw'?0:value,created_at:new Date().toISOString()};
    fields.forEach((field,i)=>entry[field]=g.scores[i]);g.entries.push(entry);
    if(!['penalty','false mahjong'].includes(type)) g.round=Math.min(16,g.round+1);
  }
  nextRound() { this.data.round++; this.startRound(); }
  newGame(id) {
    const previous=this.data.games.find(game=>game.id===Number(id));
    if(!previous)throw new Error('Партия не найдена');
    if(previous.status==='live')throw new Error('Текущая партия ещё не завершена');
    const game={id:this.data.nextId++,tournamentRound:this.data.round,table:previous.table,players:[...previous.players],entries:[],undone:[],status:'live',round:1,scores:[0,0,0,0]};
    this.data.games.push(game);return game.id;
  }
}

export {MacraApiProvider} from './macra-api.js';
