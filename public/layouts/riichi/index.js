import {assets} from '/assets.js';
import {silhouetteFor,silhouetteFlipped} from '/silhouettes.js';
import {esc,score,image,windTile} from '/shared/graphics.js';
import {createProgramRenderer} from '/shared/program.js';

const labels={ron:'Рон',tsumo:'Цумо',multiron:'Множественный рон',draw:'Ничья',
  abort:'Абортивная ничья',chombo:'Чомбо',nagashi:'Нагаси-манган'};
const statusLabels={live:'в процессе',ended:'завершена',created:'ожидает начала',cancelled:'отменена'};
const graphics={honba:'effects/honba-stick.png',stick:'effects/riichi-stick.png',
  ron:'lettering/ron.webp',tsumo:'lettering/tsumo.webp',riichi:'lettering/riichi.webp'};
const tileNames={m:'ман',p:'пин',s:'со',z:['','восток','юг','запад','север','белый дракон','зелёный дракон','красный дракон']};
export const tileCodes=['m','p','s','z'].flatMap(suit=>Array.from({length:suit==='z'?7:9},(_,i)=>(i+1)+suit));
export const tileName=code=>code[1]==='z'?tileNames.z[Number(code[0])]:code[0]+' '+tileNames[code[1]];
const tile=(code,cls)=>tileCodes.includes(code)?image('tiles/'+code+'.svg',cls,tileName(code)):'';
const numeric=value=>Number.isFinite(value)?String(value).replace('.',','):'—';

function portrait(state, player, side) {
  const silhouette=silhouetteFor(state.portraits[player.id],player.seat,state.silhouettes);
  return image(silhouette.file,'ri-portrait'+(silhouetteFlipped(silhouette,side,state.portraitFlips[player.id])?' ri-flipped':''),silhouette.name);
}

export function createRiichiLayout(context) {
  const {app,isPlayer,isRound,seat}=context;
  let previous=null;
  const program=createProgramRenderer(context);
  function player(state) {
    const players=state.broadcastGameState?.players??[];
    const id=state.seatMap?.[state.gameKey+':'+seat];
    const next=id!=null?players.find(p=>p.id===id):players[seat];
    if(!next){app.replaceChildren();previous=null;return;}
    if(!app.firstElementChild)app.innerHTML='<div class="ri-player"><span class="ri-wind"></span><span class="ri-place"></span><strong></strong><span class="ri-score"></span>'+image(graphics.stick,'ri-declared','Риичи')+'</div>';
    const root=app.firstElementChild;
    root.classList.toggle('ri-hidden',!state.platesVisible);
    root.classList.toggle('ri-marked',state.riichiVisual?.marks.includes(next.id)??false);
    if(previous?.wind!==next.wind)root.querySelector('.ri-wind').innerHTML=next.wind?windTile(next.wind):'—';
    const name=root.querySelector('strong');
    name.textContent=next.name;
    name.title=next.name;
    root.querySelector('.ri-place').textContent=next.place??'—';
    const points=root.querySelector('.ri-score');
    points.textContent=numeric(next.score);
    if(previous?.id===next.id&&previous.score!==next.score&&state.settings.scoreAnimation)
      points.animate([{opacity:.45},{opacity:1}],{duration:480});
    previous=next;
  }
  function round(state) {
    const hand=state.broadcastGameState?.riichi;
    if(!state.platesVisible||!hand||!state.handLabel){app.replaceChildren();return;}
    if(!app.firstElementChild)app.innerHTML='<div class="ri-round"><div class="ri-dora"></div><div class="ri-cloud">'+image(assets.effects.handCloud)+'<b></b></div><div class="ri-counters"></div></div>';
    const indicators=state.riichiVisual?.tiles??[];
    const dora=app.querySelector('.ri-dora'),list=indicators.join(',');
    if(dora.dataset.tiles!==list){dora.dataset.tiles=list;dora.innerHTML=indicators.map(code=>tile(code,'ri-tile')).join('');}
    const root=app.firstElementChild;
    root.style.setProperty('--dora-count',indicators.length);
    root.classList.toggle('ri-dora-visible',indicators.length>0);
    app.querySelector('.ri-cloud b').textContent=state.handLabel;
    const counters=app.querySelector('.ri-counters');
    const counts=hand.honba+':'+hand.sticks;
    if(counters.dataset.counts===counts)return;
    counters.dataset.counts=counts;
    counters.innerHTML=[[hand.honba,graphics.honba,'Хонба'],[hand.sticks,graphics.stick,'Палочки на столе']]
      .filter(([value])=>value>0).map(([value,file,label])=>'<span title="'+label+'">'+image(file,'',label)+' ×'+value+'</span>').join('');
    counters.hidden=!counters.firstElementChild;
  }
  function versus(state) {
    const v=state.vsSnapshot;
    if(!v)return '<section class="ri-program"><header>VS · Снимок недоступен</header></section>';
    const order=v.physicalSeats??v.players.map(p=>p.id);
    const rating=[...(v.ratings?.ratings??[]),...(v.ratings?.below_minimum??[])];
    return '<section class="ri-program ri-vs"><header>'+esc(v.tournament)+
      '<small>'+[v.round!=null?'Тур '+v.round:'',v.table!=null?'Стол '+v.table:''].filter(Boolean).map(esc).join(' · ')+'</small></header>'+
      '<div class="ri-versus">'+order.map((id,i)=>{
        const p=v.players.find(item=>item.id===id);
        if(!p)return '';
        const row=rating.find(item=>item.player_id===p.id);
        const facts=[row?.rank!=null?'Место '+row.rank:'',row?.tp!=null?numeric(row.tp)+' турнирных баллов':'',row?.games!=null?row.games+' игр':''];
        return '<article style="--seat:'+i+'">'+portrait(state,p,i)+
          '<div class="ri-vs-name">'+(p.startingWind?windTile(p.startingWind):'')+'<strong>'+esc(p.name)+'</strong></div>'+
          '<div class="ri-vs-details">'+facts.filter(Boolean).map(esc).join(' · ')+
          (v.comments?.[id]?'<p>'+esc(v.comments[id])+'</p>':'')+'</div></article>';
      }).join('')+'</div>'+image(assets.lettering.vs,'ri-vs-mark','VS')+'</section>';
  }
  function standings(state) {
    const rows=[...state.ratings.ratings,...state.ratings.below_minimum];
    return '<section class="ri-program ri-panel"><header>Турнирная таблица</header>'+
      '<div class="ri-rating-head"><span>Игрок</span><span>Игры</span><span>Турнирные баллы</span><span>Среднее</span></div>'+
      '<div class="scroll-window ri-viewport" data-scroll="standings">'+
      rows.map(row=>'<div class="ri-rating-row"><strong>'+esc(row.rank??'—')+' · '+esc(row.name)+'</strong><span>'+
        numeric(row.games)+'</span><span>'+numeric(row.tp)+'</span><span>'+
        numeric(row.averageTournamentPoints)+'</span></div>').join('')+
      (rows.length?'':'<p class="ri-empty">Рейтинг пока недоступен</p>')+'</div></section>';
  }
  function tables(state) {
    const games=state.games.filter(game=>game.id!==state.gameId);
    return '<section class="ri-program ri-panel"><header>Другие столы</header><div class="scroll-window ri-viewport" data-scroll="tables">'+
      '<div class="ri-tables">'+games.map(game=>'<article><h2>'+esc(game.table!=null?'Стол '+game.table:'Стол без номера')+
        ' <small>'+esc(statusLabels[game.status]??'')+'</small></h2><p>'+
        [game.round?.kanji,game.honba>0?'×'+game.honba:null].filter(Boolean).map(esc).join(' · ')+'</p>'+
        game.players.map(p=>'<div><span>'+esc(p.name)+'</span><strong>'+numeric(p.gp)+'</strong></div>').join('')+'</article>').join('')+
      (games.length?'':'<p class="ri-empty">Доступные столы отсутствуют</p>')+'</div></div></section>';
  }
  function callout(state,id) {
    const p=state.broadcastGameState?.players.find(item=>item.id===id);
    return p?'<section class="ri-program ri-callout">'+portrait(state,p,null)+
      image(graphics.riichi,'ri-lettering','Риичи')+'<strong>'+esc(p.name)+'</strong></section>':'';
  }
  function result(state,id) {
    const result=state.pendingEvents.find(e=>e.id===id)?.snapshot??state.resultCache.find(e=>e.id===id&&e.valid);
    if(!result)return '<section class="ri-program"><header>Результат недоступен</header></section>';
    const players=result.players??[];
    const name=id=>id==null?'Стол':players.find(p=>p.id===id)?.name??'Игрок '+id;
    const names=ids=>ids?.map(name).join(', ');
    const outcome=labels[result.outcome]??result.outcome;
    const lettering=['ron','multiron','tsumo'].includes(result.outcome)?graphics[result.outcome==='tsumo'?'tsumo':'ron']:
      ['draw','abort'].includes(result.outcome)?assets.lettering.draw:null;
    const payments=result.payments??{};
    const transfers=(rows=[])=>rows.map(p=>'<li>'+esc(name(p.from))+' → '+esc(name(p.to))+' <strong>'+numeric(p.amount)+'</strong></li>').join('');
    const yaku=win=>(win.yaku??[]).map(item=>'<li>'+esc(item.name)+(Number.isFinite(item.han)?' · '+item.han+' хан':'')+'</li>').join('');
    const bonus=win=>[['Доры',win.dora],['Урадоры',win.uradora],['Акадоры',win.akadora],['Кандоры',win.kandora],['Канурадоры',win.kanuradora]]
      .filter(([,n])=>n>0).map(([tag,n])=>tag+' ×'+n).join(' · ');
    const winners=result.winners??[];
    const cards=winners.map(win=>{
      const p=players.find(player=>player.id===win.winner);
      const points=[win.category,win.han!=null?win.han+' хан':null,win.fu!=null?win.fu+' фу':null,win.value!=null?numeric(win.value)+' очков за руку':null].filter(Boolean).map(esc);
      return '<article class="ri-win"><div class="ri-win-summary">'+(p?portrait(state,p,null):'')+
        '<div><h2>'+esc(name(win.winner))+'</h2><p>'+points.join(' · ')+'</p>'+
        (win.open!=null?'<small>'+(win.open?'Открытая рука':'Закрытая рука')+'</small>':'')+
        '<ul class="ri-transfers">'+transfers(payments.direct?.filter(row=>row.to===win.winner))+'</ul></div></div>'+
        (yaku(win)?'<div class="ri-yaku"><h3>Яку</h3><ul'+(win.yaku.length>18?' class="ri-yaku-long"':'')+'>'+yaku(win)+'</ul></div>':'')+
        (bonus(win)?'<p class="ri-bonus">'+esc(bonus(win))+'</p>':'')+'</article>';
    });
    const details=[
      result.reason, result.loser!=null?'С дискарда · '+name(result.loser):null,
      result.tenpai?'Тенпай · '+(names(result.tenpai)||'—'):null,
      result.noten?'Нотен · '+(names(result.noten)||'—'):null,
      result.offenders?.length?'Игроки · '+names(result.offenders):null,
    ].filter(Boolean);
    return '<section class="ri-program ri-result '+(result.outcome==='tsumo'?'ri-gold':'')+'">'+
      '<header><span>'+esc(lettering&&result.outcome!=='multiron'?'Раздача':outcome)+' <small>'+esc(result.round??'')+'</small></span>'+
      (lettering?image(lettering,'ri-lettering',outcome):'')+'</header>'+
      '<div class="ri-result-content">'+(details.length?'<div class="ri-result-detail">'+details.map(text=>'<span>'+esc(text)+'</span>').join('')+'</div>':'')+
      (cards.length?'<div class="ri-wins" data-winners="'+cards.length+'" style="--winners:'+cards.length+'">'+cards.join('')+'</div>':'')+
      ((!cards.length&&payments.direct?.length)||payments.honba?.length||payments.riichi?.length?
      '<div class="ri-extra">'+(!cards.length&&payments.direct?.length?'<div>Выплаты<ul>'+transfers(payments.direct)+'</ul></div>':'')+
      (payments.honba?.length?'<div>Хонба<ul>'+transfers(payments.honba)+'</ul></div>':'')+
      (payments.riichi?.length?'<div>Палочки риичи<ul>'+transfers(payments.riichi)+'</ul></div>':'')+'</div>':'')+
      '</div><div class="ri-result-scores">'+players.map((p,i)=>{
        const delta=result.delta?.[i];
        return '<div><span>'+(p.wind?windTile(p.wind):'')+esc(p.name)+'</span><strong class="'+(delta>0?'positive':delta<0?'negative':'')+'">'+
          esc(score(delta))+'</strong><small>Счёт '+numeric(result.scores?.[i])+'</small></div>';
      }).join('')+'</div></section>';
  }
  return {
    render(state) {
      if(isPlayer)player(state);
      else if(isRound)round(state);
      else program.render(state,{vs:()=>versus(state),standings:()=>standings(state),tables:()=>tables(state),
        result:id=>result(state,id),penalty:id=>result(state,id),riichi:id=>callout(state,id)});
    },
    reset() { previous=null;program.reset(); },
  };
}

export function riichiControls(state) {
  const players=state.authoritativeGameState?.players??[];
  if(state.authoritativeGameState?.status!=='live')return '';
  const visual=state.riichiVisual;
  return '<section class="ri-controls"><h2>Текущая раздача</h2><div class="ri-player-controls">'+players.map(p=>
    '<div><label><input type="checkbox" data-riichi-mark="'+esc(p.id)+'" '+(visual?.marks.includes(p.id)?'checked':'')+'> '+
    esc(p.name)+'</label><button data-riichi-preview="'+esc(p.id)+'" title="Предпросмотр">Preview</button><button data-riichi-show="'+esc(p.id)+'">В эфир</button></div>').join('')+
    '</div><label>Индикатор доры <select id="riichi-tile">'+tileCodes.map(code=>'<option value="'+code+'">'+tileName(code)+'</option>').join('')+
    '</select></label><button data-dora-add '+(visual?.tiles.length>=5?'disabled':'')+'>Добавить</button>'+
    '<button data-dora-clear '+(visual?.tiles.length?'':'disabled')+'>Очистить</button>'+
    '<div class="ri-tile-controls">'+(visual?.tiles??[]).map((code,index)=>'<button data-dora-remove="'+index+'" title="Убрать '+tileName(code)+'">'+tile(code,'ri-tile')+'</button>').join('')+'</div></section>';
}
