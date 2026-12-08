import {assets} from '/assets.js';
import {silhouetteFor, silhouetteFlipped} from '/silhouettes.js';
import {esc, score, image, windTile} from '/shared/graphics.js';

const gameStatuses={created:'не начата',live:'в процессе',ended:'завершена'};

export function createMcrLayout({app, seat, isPlayer, isRound, isPreview, isProgram, legacy, legacyType, command}) {
  let state, priorPlayer=null, renderedId=null, renderedType=null, exitSent=null, currentMarkup='';

  function portrait(player,side=null){
    const silhouette=silhouetteFor(state.portraits[player.id],player.seat,state.silhouettes);
    const flip=silhouetteFlipped(silhouette,side,state.portraitFlips[player.id]);
    return `<div class="portrait portrait-asset ${flip?'portrait-flipped':''}">${image(silhouette.file,'',silhouette.name)}</div>`;
  }
  function vs(){
    const snapshot=state.vsSnapshot;
    if(!snapshot)return '<section class="result-card"><header>ПРЕДСТАВЛЕНИЕ</header><p>Нет снимка</p></section>';
    const ratings=snapshot.ratingBasis==='before-tour' ? [...(snapshot.ratings?.ratings||[]),...(snapshot.ratings?.below_minimum||[])] : [];
    const seats=snapshot.physicalSeats||snapshot.players.map(player=>player.id);
    return `<section class="vs-screen"><div class="vs-panels">${seats.map(id=>snapshot.players.find(player=>player.id===id)).filter(Boolean).map((player,index)=>{
      const rating=ratings.find(row=>row.player_id===player.id);
      const tp=rating?.games>0?rating.tp:null;
      const average=tp!=null?(tp/rating.games).toFixed(2).replace('.',','):'—';
      const place=player.place??(1+snapshot.players.filter(other=>other.score>player.score).length);
      return `<article class="vs-player side-${index}"><span class="vs-rank">${esc(rating?.rank??'—')}</span>
        ${portrait(player,index)}<div class="vs-info"><div class="black-ribbon">${windTile(player.startingWind)}
        <span class="seat-number">${esc(place)}</span><strong title="${esc(player.name)}">${esc(player.name)}</strong></div>
        <div class="cream-ribbon">ТО: ${esc(tp??'—')} · Среднее ТО: ${average}
        ${snapshot.comments?.[player.id]?`<span>${esc(snapshot.comments[player.id])}</span>`:''}</div></div></article>`;
    }).join('')}</div>${image(assets.effects.cloud,'vs-cloud','')}
      <div class="vs-heading">${esc(snapshot.tournament)}<br>ТУР ${esc(snapshot.round??'—')} / СТОЛ ${esc(snapshot.table??'—')}</div>
      ${image(assets.lettering.vs,'vs-mark','VS')}</section>`;
  }
  function eventSnapshot(id){return state.pendingEvents.find(e=>e.id===id)?.snapshot||state.resultCache.find(e=>e.id===id&&e.valid);}
  function result(eventId,penalty=false){const entry=eventSnapshot(eventId);if(!entry)return '<section class="result-card"><header>\u041d\u0415\u0422 \u0421\u041e\u0411\u042b\u0422\u0418\u042f</header></section>';const players=entry.players||[];const winner=players.find(p=>p.id===entry.winner);const loser=players.find(p=>p.id===entry.loser);const labels={'draw':'\u041d\u0418\u0427\u042c\u042f','false mahjong':'\u041b\u041e\u0416\u041d\u042b\u0419 \u041c\u0410\u0414\u0416\u041e\u041d\u0413'};const person=penalty?loser:winner||loser;const lettering=penalty?assets.lettering.penalty:entry.outcome==='deal-in'?assets.lettering.dealIn:entry.outcome==='self'?assets.lettering.selfDraw:entry.outcome==='draw'?assets.lettering.draw:null;return `<section class="result-card ${entry.outcome==='self'?'gold':''} ${penalty?'penalty':''}"><header>${penalty?'\u0428\u0422\u0420\u0410\u0424':'\u0420\u0415\u0417\u0423\u041b\u042c\u0422\u0410\u0422 \u0420\u0410\u0417\u0414\u0410\u0427\u0418'} <small>${entry.round}</small></header><div class="result-main">${person?portrait(person):''}<div class="result-title">${lettering?image(lettering,'result-lettering',entry.outcome==='draw'?labels.draw:penalty?'\u0428\u0422\u0420\u0410\u0424':entry.outcome==='self'?'\u041c\u0410\u0414\u0416\u041e\u041d\u0413 \u0421\u041e \u0421\u0422\u0415\u041d\u042b':'\u041c\u0410\u0414\u0416\u041e\u041d\u0413'):`<b>${esc(labels[entry.outcome]||entry.outcome)}</b>`}<p>${esc(person?.name||'')}</p></div><div class="result-value">${entry.outcome==='deal-in'?`\u0414\u0438\u0441\u043a\u0430\u0440\u0434 ${esc(loser?.name||'-')}<br>`:''}${entry.value?`${penalty?'\u0428\u0442\u0440\u0430\u0444':'\u0421\u0442\u043e\u0438\u043c\u043e\u0441\u0442\u044c'}: ${entry.value}`:''}${penalty&&state.penaltyComments[`${state.gameKey}:${entry.id}`]?`<br>${esc(state.penaltyComments[`${state.gameKey}:${entry.id}`])}`:''}</div></div><div class="result-scores">${players.map((player,i)=>`<div>${windTile(player.wind)} <span class="seat-number">${1+entry.scores.filter(other=>other>entry.scores[i]).length}</span> ${esc(player.name)}<strong class="${entry.delta[i]>=0?'positive':'negative'}">${score(entry.delta[i])}</strong><small>\u0418\u0442\u043e\u0433\u043e ${score(entry.scores[i])} / \u043c\u0435\u0441\u0442\u043e ${1+entry.scores.filter(other=>other>entry.scores[i]).length}</small></div>`).join('')}</div></section>`;}
  function standings(){let rows=[...state.ratings.ratings,...state.ratings.below_minimum];return `<section class="panel leaderboard"><header>ТУРНИРНАЯ ТАБЛИЦА</header><div class="column-head"><span>Место · Игрок</span><span>Игры</span><span>ТО</span><span>ИО</span><span>Среднее</span></div><div class="scroll-window" data-scroll="standings"><div>${rows.map((p,i)=>`<div class="standing-row ${state.broadcastGameState?.players.some(x=>x.id===p.player_id)?'selected':''}" style="--i:${Math.min(i,12)}"><span>${p.rank||'—'} &nbsp; ${esc(p.name)}</span><span>${p.games}</span><span>${p.tp}</span><span>${score(p.gp)}</span><span>${p.games?(p.tp/p.games).toFixed(2):'—'}</span></div>`).join('')}</div></div></section>`;}
  function tables(){
    const list=state.games.filter(game=>game.id!==state.gameId&&game.status==='live'&&(state.manualRound==null||game.tournamentRound===state.manualRound));
    return `<section class="panel tables"><header>ДРУГИЕ СТОЛЫ</header><div class="scroll-window" data-scroll="tables"><div>${list.map((game,index)=>
      `<article class="table-card" style="--i:${index}"><b>${game.table!=null?`СТОЛ ${esc(game.table)}`:'СТОЛ БЕЗ НОМЕРА'} <small>${esc(gameStatuses[game.status])}</small></b>
      <div class="table-players">${game.players.map(player=>`<div class="table-player"><span>${esc(player.name)}</span>
      <strong class="${player.gp>=0?'positive':'negative'}">${score(player.gp)}</strong></div>`).join('')}</div></article>`).join('')}</div></div></section>`;
  }
  function displayPlayer(){const players=state.broadcastGameState?.players||[];const id=state.seatMap[`${state.gameKey}:${seat}`];return players.find(p=>p.id===id)||(!id?players[seat]:null);}
  function player(player){
    return `<div class="player-strip">${windTile(player.wind)}<span class="seat-number">${esc(player.place)}</span>
      <strong>${esc(player.name)}</strong><span class="delta"></span><span class="player-score">${score(player.score)}</span></div>`;
  }
  function updatePlayer(){
    if(!state.platesVisible){app.firstElementChild?.classList.add('plate-hidden');return;}
    const next=displayPlayer();
    if(!next){app.innerHTML='';priorPlayer=null;return;}
    if(!app.firstElementChild){app.innerHTML=player(next);priorPlayer=next;return;}
    const root=app.firstElementChild;
    root.classList.remove('plate-hidden');
    root.querySelector('strong').textContent=next.name;
    root.querySelector('.seat-number').textContent=next.place;
    const wind=root.querySelector('.wind');
    if(priorPlayer?.wind!==next.wind){
      wind.src='/assets/'+assets.winds[next.wind];
      wind.alt=next.wind;
      if(state.settings.animations)wind.animate([{opacity:0},{opacity:1}],{duration:400});
    }
    const target=root.querySelector('.player-score');
    target.textContent=score(next.score);
    const delta=root.querySelector('.delta');
    if(priorPlayer?.id!==next.id){
      delta.textContent='';
      if(state.settings.animations)root.animate([{opacity:.25,transform:'translateX(-20px)'},{opacity:1,transform:'translateX(0)'}],{duration:350});
    }else if(priorPlayer.score!==next.score){
      const change=next.score-priorPlayer.score;
      const label=score(change);
      delta.textContent=label;
      delta.className=`delta ${change>0?'positive':'negative'}`;
      if(state.settings.scoreAnimation)target.animate([{opacity:.45},{opacity:1}],{duration:650});
      clearTimeout(deltaTimer);
      deltaTimer=setTimeout(()=>{if(delta.isConnected)delta.textContent='';},1800);
    }
    priorPlayer=next;
  }
  let deltaTimer;
  function updateRound(){
    if(!state.platesVisible||!state.handLabel){app.replaceChildren();return;}
    if(!app.firstElementChild)app.innerHTML=`<div class="hand-plate">${image(assets.effects.handCloud,'','')}<span></span></div>`;
    app.querySelector('span').textContent=state.handLabel;
  }
  const views={vs,standings,tables,result:id=>result(id),penalty:id=>result(id,true)};
  function updateProgram(){let p=isPreview?state.previewState:state.programState;if(legacy){if(p.type!==legacyType)p={phase:'hidden',type:null,commandId:p.commandId};}if(isPreview)p={...p,phase:p.type?'visible':'hidden'};
   if(!p.type||p.phase==='hidden'){app.innerHTML='';renderedId=null;renderedType=null;currentMarkup='';return;}
   const next=views[p.type]?.(p.eventId)||'';
   if(p.phase==='exiting'&&!isPreview){if(app.firstElementChild&&!app.firstElementChild.classList.contains('exit')){app.firstElementChild.classList.remove('enter');app.firstElementChild.classList.add('exit');}if(isProgram&&exitSent!==p.commandId){exitSent=p.commandId;const id=p.commandId;const transitionSpeed=p.type==='result'?state.settings.resultSpeed:p.type==='penalty'?state.settings.penaltySpeed:state.settings.speed;const delay=state.settings.animations?500/transitionSpeed:0;setTimeout(()=>command({type:'exit-complete',target:'program',commandId:id}),delay);}return;}
   if(renderedId!==p.commandId||renderedType!==p.type||!app.firstElementChild){app.innerHTML=next;if(app.firstElementChild)app.firstElementChild.classList.add(p.phase==='entering'?'enter':'visible');renderedId=p.commandId;renderedType=p.type;currentMarkup=next;return;}
   if(next!==currentMarkup){const scroll=app.querySelector('.scroll-window')?.scrollTop||0;app.innerHTML=next;app.firstElementChild?.classList.add('visible');if(app.querySelector('.scroll-window'))app.querySelector('.scroll-window').scrollTop=scroll;currentMarkup=next;}
  }

  return {
    render(snapshot) {
      state=snapshot;
      if(isPlayer)updatePlayer();else if(isRound)updateRound();else updateProgram();
    },
    reset() { renderedId=null; exitSent=null; }
  };
}
