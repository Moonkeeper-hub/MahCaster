const app=document.querySelector('#app');
import {riichiControls} from '/riichi-controls.js';
import {createRenderer} from '/shared/rendering.js';
import {applyTheme,getTheme,missingAssets,themes,versusLayouts} from '/shared/theme-registry.js';
import {esc, score, windTile} from '/shared/graphics.js';
import {postJson, subscribe} from './client.js';
import {silhouetteFor} from '/silhouettes.js';
const pathname=location.pathname;
const isPlayer=pathname.startsWith('/overlay/player/');
const isRound=pathname==='/overlay/round';
const isProgram=pathname==='/overlay/program';
const isPreview=pathname==='/preview';
const legacy=pathname.startsWith('/overlay/')&&!isPlayer&&!isProgram&&!isRound;
const legacyType=pathname.split('/')[2];
const seat=Number(pathname.split('/')[3]||1)-1;
if(isPlayer||isRound||isProgram||isPreview||legacy)document.body.classList.add('overlay-body');
let state=null, lastPositions={};
const geometry={app,seat,isPlayer,isRound,isPreview,isProgram,legacy,legacyType,command};
let renderer, activeTheme;
const previewLayout=isPreview ? new URLSearchParams(location.search).get('layout') : null;
if(previewLayout&&Object.hasOwn(versusLayouts,previewLayout)){
  app.classList.add('layout-preview-app');
  const fitPreview=()=>app.style.setProperty('--preview-scale',Math.min(1,innerWidth/1920,innerHeight/1080));
  window.addEventListener('resize',fitPreview);
  fitPreview();
}
let assetManifest=[],assetIssues=[];
if(pathname==='/preview/assets')fetch('/assets/manifest.json').then(r=>r.json()).then(async list=>{assetManifest=list;assetIssues.push(...missingAssets(getTheme(state?.settings.theme),new Set(list.map(item=>item.file))));await Promise.all(list.map(async item=>{try{const r=await fetch('/assets/'+item.file);if(!r.ok)assetIssues.push(item.file);}catch{assetIssues.push(item.file);}}));drawAssets();}).catch(()=>{assetIssues.push('manifest.json');drawAssets();});
function drawAssets(){if(pathname!=='/preview/assets')return;app.innerHTML=`<div class="control asset-inspector"><h1>Проверка ресурсов</h1><p>Фон <button data-background="checker">Шахматы</button><button data-background="light">Светлый</button><button data-background="dark">Тёмный</button></p><p>Не загружены: ${assetIssues.length?assetIssues.map(esc).join(', '):'нет'}</p><div class="asset-grid">${assetManifest.map(item=>`<article><div class="asset-image checker"><img src="/assets/${encodeURI(item.file)}" alt="${esc(item.file)}"></div><b>${esc(item.file)}</b><small>${item.width} × ${item.height} · ${item.alphaMin<255?'есть прозрачность':'полностью непрозрачный'} · ${esc(item.usedBy||item.file.split('/')[0])}</small></article>`).join('')}</div></div>`;}

const operator = !isPlayer && !isRound && !isProgram && !isPreview && !legacy;
const statusBar = document.querySelector('#connection-status');
let connection = 'connecting', commandProgress, cachedReplay = null;
function showStatus() {
  if (!operator) return;
  updateConnectionFeedback();
  const messages = { connecting: 'Подключение к серверу…', offline: 'Связь с сервером потеряна. Повторное подключение…', incompatible: 'Версии ресурсов не совпадают. Обновите страницу.' };
  const failure = commandProgress?.stage === 'failed';
  const sending = commandProgress?.stage === 'sending';
  if (app.querySelector('.control')) app.inert = connection !== 'online';
  statusBar.hidden = connection === 'online' && !failure && !sending;
  statusBar.textContent = messages[connection] || (failure
    ? `Команда не выполнена${commandProgress.status ? ' · HTTP ' + commandProgress.status : ''}. ${commandProgress.message} · ${commandProgress.id}`
    : 'Выполняется команда…');
  if (cachedReplay !== null && failure && connection === 'online') {
    const retry = document.createElement('button');
    retry.textContent = 'Показать сохранённую копию';
    retry.onclick = () => command({type:'show',key:'result',resultId:cachedReplay,allowCached:true});
    statusBar.append(retry);
  }
}

const connectionLabels = {
  disconnected:'Не подключено', validating:'Проверка адреса', authenticating:'Авторизация…',
  verifying:'Проверка сессии…', authenticated:'Авторизация успешна',
  'loading-events':'Авторизация успешна. Загрузка турниров…', 'choose-event':'Выберите турнир',
  'loading-games':'Загрузка партий…', 'choose-game':'Выберите тур и стол',
  'loading-game':'Загрузка состояния игры…', connected:'Live подключён', error:'Ошибка подключения'
};
const connectionCommands = new Set(['connect','connect-pantheon','event','select','refresh-games','schedule']);
let connectionProgress=null, connectionForm=null;
let gameDraft={}, scheduleDraft={};
const selectionKey=()=>`${state.liveSetup.attempt}:${state.liveSetup.eventId??''}:${state.liveSetup.scheduleRevision}`;
const tourKey=game=>game.tournamentRound===null?'unassigned':String(game.tournamentRound);
const gameStatuses={created:'не начата',live:'в процессе',ended:'завершена',cancelled:'отменена'};

function selectionControls(demoSelection){
  const live=state.liveSetup, games=demoSelection?state.demoCatalogue:live.games;
  const pantheon=!demoSelection&&live.provider==='pantheon';
  const draft=gameDraft.key===selectionKey()?gameDraft:{};
  const restored=games.find(game=>game.id===(demoSelection?state.gameId:live.restoreGameId));
  const tours=[...new Set(games.map(tourKey))].sort((a,b)=>(a==='unassigned')-(b==='unassigned')||Number(a)-Number(b));
  const active=games.filter(game=>game.status==='live');
  const activeTours=active.map(game=>game.tournamentRound).filter(Number.isSafeInteger);
  const defaultTour=pantheon?(active.length?(activeTours.length?String(Math.max(...activeTours)):'unassigned'):tours[0]):'';
  const desired=draft.round??(restored?tourKey(restored):defaultTour);
  const round=tours.includes(desired)?desired:'';
  const tables=games.filter(game=>tourKey(game)===round).sort((a,b)=>pantheon?
    (a.table??Infinity)-(b.table??Infinity)||String(b.endedAt??'').localeCompare(String(a.endedAt??''))||String(a.id).localeCompare(String(b.id)):
    (a.table??0)-(b.table??0)||a.id-b.id);
  const selected=draft.game??restored?.id;
  return `<label>Тур <select id="round"><option value="">Выберите тур</option>${tours.map(tour=>
    `<option value="${esc(tour)}" ${round===tour?'selected':''}>${tour==='unassigned'?(pantheon?'Без подтверждённого тура':'Без номера тура'):esc(tour)}</option>`).join('')}</select></label>
    <label>Стол <select id="game"><option value="">Выберите стол</option>${tables.map(game=>
      `<option value="${esc(game.id)}" ${String(game.id)===String(selected)?'selected':''}>${game.table===null?'Стол без номера':`Стол ${game.table}`} · ${gameStatuses[game.status]||'—'}${pantheon&&game.endedAt?' · '+esc(game.endedAt):''} · ${esc(game.players.map(player=>player.name).join(', '))}${pantheon?' · '+esc(game.id):''}</option>`).join('')}</select></label>`;
}

function updateConnectionFeedback(){
  const status=app.querySelector('#macra-connection-state');
  const feedback=app.querySelector('#macra-connection-error');
  if(!status||!state)return;
  const live=state.liveSetup;
  const commandError=connectionProgress?.stage==='failed'?connectionProgress.message:null;
  const activeError=live.stage==='connected'?state.error:null;
  const error=live.error || commandError || activeError;
  let label=connectionLabels[live.stage];
  if(live.stage==='choose-event'&&!live.events.length)label='Нет доступных турниров';
  if(live.stage==='choose-game'&&!live.games.length)label='В турнире пока нет доступных партий';
  if(connectionProgress?.stage==='sending'&&connectionProgress.type==='connect'&&live.stage==='disconnected')label='Проверка адреса…';
  status.textContent=error?'Ошибка подключения':label;
  feedback.textContent=error||'';
  feedback.hidden=!error;
  const busy=['validating','authenticating','verifying','authenticated','loading-events','loading-games','loading-game'].includes(live.stage) || connectionProgress?.stage==='sending';
  app.querySelector('#connect button').disabled=busy;
  const round=app.querySelector('#round'), game=app.querySelector('#game');
  round.disabled=busy||round.options.length<2;
  game.disabled=busy||game.options.length<2;
  app.querySelector('#select').disabled=busy || !round.value || !game.value;
  const eventSelect=app.querySelector('#event');
  if(eventSelect)eventSelect.disabled=busy || !live.events.length;
  app.querySelector('[data-action=refresh-games]').disabled=busy;
}

function connectionSection(){
  const live=state.liveSetup, demoSelection=live.stage==='disconnected'&&state.mode==='demo';
  return `<section><h2>Подключение</h2>
    <form id="connect"><input name="url" placeholder="Адрес MaCRa" aria-label="Адрес MaCRa" value="${esc(state.macraUrl)}" required>
    <input name="email" type="email" placeholder="Email" aria-label="Email" required>
    <input name="password" type="password" placeholder="Пароль" aria-label="Пароль" required><button>Подключить Live</button></form>
    <details data-group="pantheon"><summary>Pantheon</summary><form id="connect-pantheon"><input name="freyUrl" type="url" aria-label="Адрес Frey" value="${esc(state.pantheonUrls?.frey)}" required><input name="mimirUrl" type="url" aria-label="Адрес Mimir" value="${esc(state.pantheonUrls?.mimir)}" required><input name="email" type="email" aria-label="Email Pantheon" placeholder="Email" required><input name="password" type="password" aria-label="Пароль Pantheon" placeholder="Пароль" required><button>Подключить Pantheon</button></form></details><p id="macra-connection-state" role="status" aria-live="polite"></p>
    <p id="macra-connection-error" class="error" role="alert" hidden></p>
    <button data-mode="demo" data-ruleset="mcr">Demo MCR</button><button data-mode="demo" data-ruleset="riichi">Demo Riichi</button><button data-action="refresh-games">Обновить список</button>
    ${demoSelection?'':`<label>Турнир <select id="event"><option value="">Выберите турнир</option>${live.events.map(event=>
      `<option value="${esc(event.id)}" ${event.id===live.eventId?'selected':''}>${esc(event.name)}${event.finished_at||event.finished?' · завершён':''}</option>`).join('')}</select></label>`}
    ${selectionControls(demoSelection)}<button id="select">Применить</button>
    ${live.provider==='pantheon'&&live.historyComplete===false?'<p role="status">Полный архив Pantheon недоступен. В списке показаны доступные партии.</p>':''}
    ${live.eventId?`<details data-group="schedule"><summary>Расширенные настройки рассадки</summary>
      <p>${live.provider==='pantheon'?'Архив Pantheon не содержит номера тура. Подтверждённую рассадку можно импортировать по sessionHash.':'MaCRa не отдаёт номера туров и физических столов. Для подстановки номеров импортируйте подтверждённую рассадку.'}</p>
      <label>Рассадка JSON <textarea id="schedule-json" rows="4" placeholder='${live.provider==='pantheon'?'{"complete":false,"assignments":[{"sessionHash":"hash","round":4,"table":1}]}':'{"complete":false,"assignments":[{"gameId":123,"round":4,"table":1}]}'}'>${esc(scheduleDraft.key===selectionKey()?scheduleDraft.value:'')}</textarea></label>
      <p>Ставьте complete: true, если рассадка охватывает все партии, включая предыдущие туры.</p>
      <button id="import-schedule">Импортировать</button>
      <details data-group="schedule-games"><summary>ID партий для сверки</summary><ul>${live.games.map(game=>`<li>#${esc(game.id)} · ${esc(game.players.map(player=>player.name).join(', '))}</li>`).join('')}</ul></details>
    </details>`:''}</section>`;
}

async function command(payload) {
  try {
    await postJson('/api/command', payload, progress => {
      commandProgress = progress;
      if(connectionCommands.has(payload.type))connectionProgress={...progress,type:payload.type};
      console.info('[MahCaster] command', payload.type, progress.id, progress.stage, progress.status ?? '');
      showStatus();
    }, connectionCommands.has(payload.type)?60000:12000);
    cachedReplay = null;
    return true;
  } catch {
    return false;
  }
}
function portraitOptions(player){
  const selected=silhouetteFor(state.portraits[player.id],player.seat,state.silhouettes);
  const flip=Boolean(state.portraitFlips[player.id]);
  return `<select aria-label="Силуэт для ${esc(player.name)}" data-portrait="${player.id}">${state.silhouettes.map(item=>
    `<option value="${esc(item.id)}" ${item.id===selected.id?'selected':''}>${esc(item.name)}</option>`).join('')}</select>
    <img class="portrait-thumb ${flip?'portrait-mirrored':''}" src="/assets/${selected.file}" alt="">
    <label class="portrait-reflection"><input type="checkbox" data-portrait-flip="${player.id}" ${flip?'checked':''}> Отразить</label>`;
}
function control(){const p=state.programState,q=state.pendingEvents,players=state.broadcastGameState?.players||[];const outcomes={ron:'рон',tsumo:'цумо',multiron:'множественный рон',abort:'абортивная ничья',chombo:'чомбо',nagashi:'нагаси-манган','deal-in':'с дискарда','self':'со стены','draw':'ничья','penalty':'штраф','false mahjong':'ложный маджонг'};return `<div class="control"><header><h1>Mah<em>Caster</em></h1><span>${esc(state.connection)} · ${esc(state.lastSuccess||'—')}</span></header>${state.error?`<p class="error">${esc(state.error)}</p>`:''}<div class="control-grid">${connectionSection()}<section><h2>Эфир</h2><p>Program ${esc(p.type||'скрыт')} · ${esc(p.phase)} ${p.until?`· до ${new Date(p.until).toLocaleTimeString()}`:''}</p><p>Preview ${esc(state.previewState.type||'скрыт')} · ожидает ${q.length}</p>${[['vs','VS'],['standings','Рейтинг'],['tables','Другие столы']].map(([key,title])=>`<div class="layer"><strong>${title}</strong><button data-preview="${key}">Preview</button><button data-show="${key}">В эфир</button></div>`).join('')}<button data-action="show-next">Следующее событие</button><button data-action="last-result">Последний результат</button><button data-action="hide">Скрыть</button><button class="danger" data-action="emergency">Аварийное скрытие</button><button data-action="sync">${state.provider==='pantheon'&&state.game?.status==='ended'?'Обновить архивную партию':'Обновить плашки'}</button><p>${esc(state.vsSnapshot?.provenance||'Снимок недоступен')}</p><button data-action="snapshot">Создать снимок вручную</button><a href="/preview" target="_blank">Открыть Preview</a></section><section><h2>Очередь · ${q.length}</h2>${q.map(e=>`<div class="history">${esc(outcomes[e.snapshot.outcome]||e.kind)} · раздача ${e.snapshot.round} · ${esc(e.registeredAt||'—')}${e.kind==='penalty'?`<input data-penalty-comment="${e.id}" placeholder="Комментарий" value="${esc(state.penaltyComments[`${state.gameKey}:${e.id}`]||'')}">`:''}<button data-queue-preview="${e.id}">Preview</button><button data-queue-show="${e.id}">Показать</button><button data-skip="${e.id}">Пропустить</button></div>`).join('')||'Пусто'}</section><section><h2>История раздач</h2>${state.resultCache.filter(e=>e.valid).slice().reverse().map(e=>`<div class="history">${e.round} · ${esc(outcomes[e.outcome]||e.outcome)} ${e.value!=null?' · '+e.value:''} · ${e.delta.map(score).join(' / ')}<button data-replay="${e.id}">Повтор</button></div>`).join('')||'Нет результатов'}</section><section><h2>Камеры и игроки</h2>${(state.seatWarnings??[]).map(message=>'<p role="status">'+esc(message)+'</p>').join('')}<button data-action="reset-portraits">Сбросить силуэты</button><div class="portrait-options">${state.silhouettes.map(item=>`<figure><img src="/assets/${item.file}" alt=""><figcaption>${esc(item.name)}</figcaption></figure>`).join('')}</div>${players.map((p,i)=>`<div class="person">${windTile(p.wind)}<b>${esc(p.name)}</b><strong>${score(p.score)}</strong>${portraitOptions(p)}<label>Камера ${i+1}, исходное место<select data-seat="${i}">${players.map(x=>`<option value="${x.id}" ${(state.initialCameraSeats?.[i]??p.id)===x.id?'selected':''}>${esc(x.startingWind)} · ${esc(x.name)}</option>`).join('')}</select></label></div>`).join('')}</section><section><h2>Симуляция</h2>${[['start-round','Начать игру'],['deal-in','С дискарда'],['self','Со стены'],['draw','Ничья'],['false mahjong','Ложный маджонг'],['penalty','Штраф'],['undo-result','Отменить раздачу'],['undo-penalty','Отменить штраф'],['reseat','Пересадка'],['correct','Исправить'],['finish','Завершить игру'],['next-round','Следующий тур'],['disconnect','Потеря связи'],['reconnect','Восстановить связь']].map(([a,b])=>`<button data-sim="${a}">${b}</button>`).join('')}<label><input id="simulate-auto" type="checkbox" ${state.simulating?'checked':''}> Автосимуляция</label></section><section><h2>Настройки показа</h2>${[['resultAutoShow','Автопоказ раздачи'],['penaltyAutoShow','Автопоказ штрафа'],['resultAutoHide','Автоскрытие раздачи'],['penaltyAutoHide','Автоскрытие штрафа'],['animations','Анимации'],['scoreAnimation','Анимация счёта']].map(([id,label])=>`<label><input id="${id}" type="checkbox" ${state.settings[id]?'checked':''}> ${label}</label>`).join('')}${[['resultDuration','Раздача, с'],['penaltyDuration','Штраф, с'],['speed','Скорость общих анимаций'],['resultSpeed','Скорость результата'],['penaltySpeed','Скорость штрафа'],['gamePoll','Опрос игры, с'],['standingsPoll','Опрос рейтинга, с'],['standingsScrollSpeed','Скорость рейтинга'],['tablesScrollSpeed','Скорость столов']].map(([id,label])=>`<label>${label} <input id="${id}" type="number" step="0.25" value="${state.settings[id]}"></label>`).join('')}<button id="settings">Сохранить</button></section><section><h2>Прокрутка</h2>${['standings','tables'].map(k=>`<div class="layer">${k}<button data-scroll-pause="${k}">${state.scroll[k].paused?'Продолжить':'Пауза'}</button><button data-scroll-reset="${k}">В начало</button><button data-scroll-step="${k}">Вниз</button></div>`).join('')}<button data-action="refresh-ratings">Обновить рейтинг</button><button data-action="refresh-tables">Обновить столы</button></section><section><h2>Источники OBS</h2>${['player/1','player/2','player/3','player/4','round','program'].map(k=>`<div class="source"><code>${location.origin}/overlay/${k}</code><button data-copy="${location.origin}/overlay/${k}">Копировать</button></div>`).join('')}<p>Игроки 640×110 · Сдача 464×120 · Program 1920×1080</p></section><section><h2>Графические ресурсы</h2><p>Не загружены: ${assetIssues.length?assetIssues.map(esc).join(', '):'нет'}</p><a href="/preview/assets" target="_blank">Проверка всех ресурсов</a></section><section><details><summary>Диагностика API</summary><pre>${esc(JSON.stringify(state.diagnostics,null,2))}</pre><p>Объём — распакованный JSON. Сетевой объём не измеряется.</p></details></section></div></div>`;}
function appearanceControls(){
  const theme=getTheme(state.settings.theme);
  const players=state.broadcastGameState?.players??[];
  return `<summary>Оформление</summary><section><label>Тема <select id="theme-choice">${Object.values(themes).map(item=>'<option value="'+item.id+'" '+((state.pendingTheme??theme.id)===item.id?'selected':'')+'>'+esc(item.name)+'</option>').join('')}</select></label>
  ${state.pendingTheme?'<p role="status">'+esc(getTheme(state.pendingTheme).name)+' после завершения врезки</p>':''}<label>Компоновка VS
  <select id="vs-layout">${theme.layouts.map(key=>'<option value="'+key+'" '+(state.settings.vsLayout===key?'selected':'')+'>'+esc(versusLayouts[key])+'</option>').join('')}</select></label>
  ${theme.layouts.map(key=>'<a class="layout-preview" href="/preview?layout='+key+'" target="mahcaster-layout-preview">'+esc(versusLayouts[key])+' · Preview</a>').join('')}
  ${players.map(p=>'<label class="player-comment">'+esc(p.name)+' <input data-comment="'+esc(p.id)+'" value="'+esc(state.comments[p.id]??'')+'" placeholder="Комментарий"></label>').join('')}</section>`;
}
let controlTimer, pointerActive=false, renderPending=false;function drawControl(){if(pointerActive){renderPending=true;return;}renderPending=false;if(pathname==='/preview/assets'){if(!app.firstElementChild)drawAssets();return;}if(document.activeElement&&['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)){renderPending=true;return;}const y=window.scrollY;const open=new Set([...app.querySelectorAll('details[open]')].map(x=>x.dataset.group));const historyScroll=app.querySelector('.queue-history')?.scrollTop||0;app.innerHTML=control();const form=app.querySelector('#connect');if(connectionForm)form.replaceWith(connectionForm);else connectionForm=form;const grid=app.querySelector('.control-grid');const sections=[...grid.children];const [connection,air,queue,history,players,simulation,settings,scroll,sources,assetsSection,diagnostics]=sections;const diagnosticsLink=document.createElement('a');diagnosticsLink.href='/diagnostics';diagnosticsLink.textContent='MahCaster Diagnostics';diagnostics.append(diagnosticsLink);grid.replaceChildren();const status=app.querySelector('.control header');status.innerHTML=`<strong>MahCaster · ${esc(state.mode.toUpperCase())}</strong><span>${esc(state.connection)} · тур ${esc(state.manualRound??'—')} / стол ${esc(state.manualTable??'—')} · ${esc(state.programState.type||'скрыт')} ${state.programState.until?'· до '+new Date(state.programState.until).toLocaleTimeString():''}</span>`;grid.append(air);const penalty=document.createElement('button');penalty.textContent='Показать штраф';penalty.dataset.show='penalty';air.append(penalty);const buttons=document.createElement('div');buttons.className='air-buttons';for(const selector of ['[data-show=vs]','[data-action=show-next]','[data-action=last-result]','[data-show=penalty]','[data-show=standings]','[data-show=tables]','[data-action=hide]','[data-action=sync]','[data-action=emergency]']){const button=air.querySelector(selector);if(button){if(button.dataset.show)button.textContent=({vs:'Показать VS',penalty:'Показать штраф',standings:'Рейтинг',tables:'Другие столы'})[button.dataset.show]||button.textContent;buttons.append(button);}}for(const layer of [...air.querySelectorAll('.layer')])players.append(layer);for(const node of [...air.querySelectorAll('p, a, [data-action=snapshot]')])players.append(node);if(state.ruleset==='riichi')penalty.remove();air.append(buttons);const list=document.createElement('div');list.className='queue-history';list.append(queue,history);grid.append(list);const settingsGroup=document.createElement('details');settingsGroup.dataset.group='settings';settingsGroup.className='settings-group';settingsGroup.innerHTML='<summary>Настройки</summary>';grid.append(settingsGroup);if(state.ruleset==='riichi')air.insertAdjacentHTML('beforeend',riichiControls(state));const groups=[['Подключение и выбор игры',connection],['Игроки, места и силуэты',players],['Источники OBS',sources],['Показ и анимации',settings],['Прокрутка',scroll],['Ресурсы',assetsSection],['Диагностика API',diagnostics],['Симуляция турнира',simulation]];for(const [name,section] of groups){const group=document.createElement('details');group.dataset.group=name;group.innerHTML=`<summary>${name}</summary>`;group.append(section);settingsGroup.append(group);if(open.has(name))group.open=true;}if(open.has('settings'))settingsGroup.open=true;
const appearance=document.createElement('details');
appearance.dataset.group='appearance';
appearance.className='settings-group';
appearance.open=open.has('appearance');
appearance.innerHTML=appearanceControls();
grid.append(appearance);if(state.ruleset==='riichi'){
  simulation.innerHTML='<h2>Симуляция Riichi</h2>'+[['ron','Рон'],['dealer-tsumo','Цумо дилера'],['tsumo','Цумо недилера'],['draw','Ничья с выплатами'],['draw-no-payments','Ничья без выплат'],['draw-sticks','Ничья с палочками'],['abortive-draw','Абортивная ничья'],['multiple-ron','Множественный рон'],['chombo','Чомбо'],['nagashi','Нагаси-манган'],['yakuman','Двойной якуман'],['undo-result','Отменить'],['correct','Исправить'],['finish','Завершить партию'],['start-round','Начать игру'],['next-round','Следующий тур'],['disconnect','Потеря связи'],['reconnect','Восстановить связь']].map(([key,title])=>'<button data-sim="'+key+'">'+title+'</button>').join('');
}if(state.mode!=='demo')simulation.parentElement.hidden=true;for(const details of app.querySelectorAll('details[data-group=schedule],details[data-group=schedule-games],details[data-group=pantheon]'))details.open=open.has(details.dataset.group);list.scrollTop=historyScroll;window.scrollTo(0,y);showStatus();}
app.addEventListener('submit',async e=>{if(e.target.id==='connect-pantheon'){e.preventDefault();const f=new FormData(e.target);e.target.elements.password.value='';e.target.elements.password.blur();await command({type:'connect-pantheon',freyUrl:f.get('freyUrl'),mimirUrl:f.get('mimirUrl'),email:f.get('email'),password:f.get('password')});return;}if(e.target.id==='connect'){e.preventDefault();const f=new FormData(e.target);e.target.elements.password.value='';e.target.elements.password.blur();await command({type:'connect',url:f.get('url'),email:f.get('email'),password:f.get('password')});}});
app.addEventListener('input',event=>{
  const field=event.target;
  if(field.id==='schedule-json'){scheduleDraft={key:selectionKey(),value:field.value};return;}
  if(field.id!=='game')return;
  if(gameDraft.key!==selectionKey())gameDraft={key:selectionKey()};
  gameDraft.game=field.value;
  updateConnectionFeedback();
});
app.addEventListener('change',event=>{
  if(event.target.id!=='round')return;
  gameDraft={key:selectionKey(),round:event.target.value,game:''};
  event.target.blur();
  drawControl();
});
async function importSchedule(){
  const input=app.querySelector('#schedule-json');
  let schedule;
  try {schedule=JSON.parse(input.value);}
  catch {
    connectionProgress={stage:'failed',message:'Рассадка должна быть в формате JSON.'};
    updateConnectionFeedback();
    return;
  }
  await command({type:'schedule',schedule});
}
app.addEventListener('change',e=>{const el=e.target;if(el.id==='theme-choice'){el.blur();command({type:'settings',values:{theme:el.value}});}if(el.id==='vs-layout'){el.blur();command({type:'settings',values:{vsLayout:el.value}});}if(el.dataset.comment)command({type:'comment',playerId:el.dataset.comment,value:el.value});if(el.dataset.penaltyComment)command({type:'penalty-comment',id:el.dataset.penaltyComment,value:el.value});if(el.dataset.riichiMark)command({type:'riichi-mark',playerId:el.dataset.riichiMark,value:el.checked});if(el.dataset.portraitFlip)command({type:'portrait-flip',playerId:el.dataset.portraitFlip,value:el.checked});if(el.dataset.portrait)command({type:'portrait',playerId:el.dataset.portrait,value:el.value});if(el.dataset.seat)command({type:'seat',seat:Number(el.dataset.seat),playerId:el.value});if(el.id==='event'&&el.value){el.blur();command({type:'event',eventId:el.value});}if(el.id==='simulate-auto')command({type:'auto-simulate',enabled:el.checked});});
app.addEventListener('pointerdown',()=>{pointerActive=true;});
function releasePointer(){pointerActive=false;if(renderPending)setTimeout(drawControl,0);}
window.addEventListener('pointerup',releasePointer);
window.addEventListener('pointercancel',releasePointer);
window.addEventListener('blur',releasePointer);
app.addEventListener('focusout',()=>{if(renderPending)setTimeout(drawControl,0);});
app.addEventListener('click',async e=>{const d=e.target.closest('button')?.dataset||e.target.dataset;if(d.riichiShow||d.riichiPreview)command({type:'show',key:'riichi',playerId:d.riichiShow||d.riichiPreview,target:d.riichiPreview?'preview':'program'});if(Object.hasOwn(d,'doraAdd'))command({type:'dora-add',tile:document.querySelector('#riichi-tile').value});if(Object.hasOwn(d,'doraRemove'))command({type:'dora-remove',index:Number(d.doraRemove)});if(Object.hasOwn(d,'doraClear'))command({type:'dora-clear'});if(d.background){document.querySelectorAll('.asset-image').forEach(el=>{el.className='asset-image '+d.background;});}if(d.action){if(d.action==='last-result'){const last=state.resultCache.filter(x=>x.valid).at(-1);if(last)await command({type:'show',key:'result',resultId:last.id});else await command({type:'show',key:'result'});}else await command({type:d.action});}if(d.show)command({type:'show',key:d.show});if(d.preview)command({type:'show',target:'preview',key:d.preview});if(d.queueShow){const item=state.pendingEvents.find(x=>x.id===Number(d.queueShow));if(item)command({type:'show',key:item.kind,resultId:item.id});}if(d.queuePreview){const item=state.pendingEvents.find(x=>x.id===Number(d.queuePreview));if(item)command({type:'show',target:'preview',key:item.kind,resultId:item.id});}if(d.skip)command({type:'skip',id:Number(d.skip)});if(d.replay){cachedReplay=Number(d.replay);await command({type:'show',key:'result',resultId:cachedReplay});}if(d.sim)command({type:'simulate',action:d.sim});if(d.mode){connectionProgress=null;command({type:'mode',mode:d.mode,ruleset:d.ruleset});}if(d.copy)navigator.clipboard.writeText(d.copy);if(d.scrollPause)command({type:'scroll',key:d.scrollPause,paused:!state.scroll[d.scrollPause].paused,position:state.scroll[d.scrollPause].position});if(d.scrollReset)command({type:'scroll',key:d.scrollReset,paused:state.scroll[d.scrollReset].paused,position:0});if(d.scrollStep)command({type:'scroll',key:d.scrollStep,paused:true,position:state.scroll[d.scrollStep].position+150});if(e.target.id==='select')command({type:'select',gameId:document.querySelector('#game').value});if(e.target.id==='import-schedule')await importSchedule();if(e.target.id==='settings'){const values={};for(const id of ['resultAutoShow','penaltyAutoShow','resultAutoHide','penaltyAutoHide','animations','scoreAnimation'])values[id]=document.getElementById(id).checked;for(const id of ['resultDuration','penaltyDuration','speed','resultSpeed','penaltySpeed','gamePoll','standingsPoll','standingsScrollSpeed','tablesScrollSpeed'])values[id]=Number(document.getElementById(id).value);command({type:'settings',values});}});
subscribe(snapshot=>{
 const restarted=state && snapshot.instanceId!==state.instanceId;
 const theme=getTheme(snapshot.settings.theme);
 const themeChanged=activeTheme!==theme;
 if(themeChanged){applyTheme(document,theme);activeTheme=theme;}
 if(restarted || snapshot.ruleset!==state?.ruleset || themeChanged){
   renderer?.reset();
   renderer=operator ? null : createRenderer(geometry,theme);
   lastPositions={};
 }
 state=snapshot;
 const kind=(isPreview?state.previewState:state.programState).type;
 const speed=kind==='result'?state.settings.resultSpeed:kind==='penalty'?state.settings.penaltySpeed:state.settings.speed;
 document.documentElement.style.setProperty('--speed',state.settings.animations?1/speed:0);
 document.documentElement.style.setProperty('--compact-speed',state.settings.animations?1/state.settings.speed:0);
 if(!operator){
   renderer.render(snapshot,previewLayout);
   cancelAnimationFrame(scrollFrame);
   updateScroll();
 }
 else{clearTimeout(controlTimer);controlTimer=setTimeout(drawControl,30);}
}, status=>{if(connection!==status || status==='connecting'){connection=status;showStatus();}});
let scrollFrame=0,lastScrollTime,scrollElement;
function updateScroll(now){
  scrollFrame=0;
  const element=app.querySelector('.scroll-window');
  if(!element||!state){scrollElement=null;return;}
  const key=element.dataset.scroll;
  const setting=state.scroll[key];
  if(scrollElement!==element||lastPositions[key]!==setting.position){
    element.scrollTop=setting.position;
    lastPositions[key]=setting.position;
  }
  scrollElement=element;
  if(setting.paused||element.closest('.exit')||element.scrollHeight<=element.clientHeight)return;
  if(now!=null&&lastScrollTime!=null){
    const elapsed=Math.min((now-lastScrollTime)/1000,.1);
    const speed=key==='standings'?state.settings.standingsScrollSpeed:state.settings.tablesScrollSpeed;
    element.scrollTop+=speed*elapsed;
    if(element.scrollTop>=element.scrollHeight-element.clientHeight)element.scrollTop=0;
  }
  lastScrollTime=now;
  scrollFrame=requestAnimationFrame(updateScroll);
}
