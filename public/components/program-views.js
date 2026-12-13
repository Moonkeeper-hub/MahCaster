import {artwork, esc, image, score, windBadge} from '../shared/graphics.js';

const rankBadge = rank => rank == null ? '' : `<span class="seat-number">${esc(rank)}</span>`;
const sign = value => value == null ? '' : value >= 0 ? 'positive' : 'negative';

function characterPortrait(person) {
  return person ? `<div class="portrait portrait-asset ${person.flip?'portrait-flipped':''}">${image(person.file,'',person.name)}</div>` : '';
}

function playerCard(theme, card, index, cards) {
  const statistics = card.statistics.filter(({value})=>theme.visual?.missingStats!=='hide'||(value!=null&&value!=='—')).map(({label,value}) => cards
    ? `<div class="vs-stat"><span>${esc(label)}</span><b>${esc(value)}</b></div>`
    : esc(label) + ': ' + esc(value)).join(cards ? '' : ' · ');
  const comment = card.comment ? `<span title="${esc(card.comment)}">${esc(card.comment)}</span>` : '';
  return `<article class="vs-player side-${index}" style="--seat:${index}">
    ${card.rank == null ? '' : `<span class="vs-rank">${esc(card.rank)}</span>`}
    ${theme.visual?.portraits===false?windBadge(theme,card.wind,'feature-wind'):characterPortrait(card.portrait)}
    <div class="vs-info"><div class="black-ribbon">${windBadge(theme,card.wind)}${rankBadge(card.place)}
    <strong title="${esc(card.name)}">${esc(card.name)}</strong></div>
    ${statistics || comment ? `<div class="cream-ribbon">${statistics}${comment}</div>` : ''}</div></article>`;
}

export function versusScreen(theme, view, layout) {
  if (!view) return '<section class="result-card"><header>ПРЕДСТАВЛЕНИЕ</header><p>Нет снимка</p></section>';
  const cards = layout === 'player-cards';
  return `<section class="vs-screen vs-${layout}"><div class="vs-panels">
    ${view.cards.map((card,index) => playerCard(theme,card,index,cards)).join('')}</div>
    ${cards ? '' : artwork(theme,'decoration.cloud','vs-cloud')}
    <div class="vs-heading">${esc(view.tournament)}<br>ТУР ${esc(view.round??'—')} / СТОЛ ${esc(view.table??'—')}</div>
    ${artwork(theme,'versus.lettering','vs-mark','VS')||'<span class="vs-mark">VS</span>'}</section>`;
}

function scoreDeltaPanel(theme, rows) {
  if (!rows.length) return '';
  return `<div class="result-scores">${rows.map(row => `<div>${windBadge(theme,row.wind)} ${rankBadge(row.rank)}
    ${esc(row.name)}<strong class="${sign(row.delta)}">${esc(score(row.delta))}</strong>
    <small>Итого ${esc(score(row.total))}${row.rank == null ? '' : ' / место ' + esc(row.rank)}</small></div>`).join('')}</div>`;
}

function paymentList(rows) {
  return rows.length ? `<ul class="payment-list">${rows.map(
    row => `<li>${esc(row.from)} → ${esc(row.to)} <strong>${esc(row.amount)}</strong></li>`).join('')}</ul>` : '';
}

function winnerDetails(winner, multiple) {
  return `<article class="winner-details">
    ${multiple ? characterPortrait(winner.portrait) + '<h3>' + esc(winner.name) + '</h3>' : ''}
    ${multiple && winner.value != null ? `<b class="winner-value">${esc(winner.value)}</b>` : ''}
    ${winner.facts.length ? `<p>${winner.facts.map(esc).join(' · ')}</p>` : ''}
    ${winner.bonuses.length ? `<p class="bonuses">${winner.bonuses.map(esc).join(' · ')}</p>` : ''}
    ${paymentList(winner.payments)}
    ${winner.yaku.length ? `<ul class="yaku-list" aria-label="Яку">${winner.yaku.map(item=>'<li>'+esc(item)+'</li>').join('')}</ul>` : ''}
    </article>`;
}

export function resultScreen(theme, view, callout = false) {
  if (!view) return callout ? '' : '<section class="result-card"><header>НЕТ СОБЫТИЯ</header></section>';
  const winners = view.winners ?? [], payments = view.payments ?? [];
  const expanded = winners.length || payments.length;
  const multiple = winners.length > 1;
  const lettering = artwork(theme,view.lettering,'result-lettering',view.label) || `<b>${esc(view.label)}</b>`;
  const portraits=theme.visual?.portraits!==false;
  const lines=theme.visual?.resultLines==='blocks' ? (view.lines??[]).map((text,index)=>
    `<div class="result-line${index===0&&view.discard?' discard':''}">${esc(text)}</div>`).join('') :
    (view.lines??[]).map(esc).join('<br>');
  return `<section class="result-card ${view.gold?'gold':''} ${view.penalty?'penalty':''}
    ${expanded?'result-expanded':''} ${multiple?'result-multiple':''} ${callout?'result-callout':''}${view.draw?' result-draw':''}">
    ${view.title ? `<header>${esc(view.title)} <small>${esc(view.round)}</small></header>` : ''}
    <div class="result-main${view.person && !multiple ? '' : ' result-no-portrait'}">
    ${multiple||!portraits ? '' : characterPortrait(view.person?.portrait)}
    <div class="result-title">${lettering}<p>${multiple ? '' : esc(view.person?.name)}</p></div>
    <div class="result-value">${lines}</div></div>
    ${expanded ? `<div class="result-details">
      ${winners.length ? `<div class="result-winners" style="--winners:${winners.length}">${winners.map(win=>winnerDetails(portraits?win:{...win,portrait:null},multiple)).join('')}</div>` : ''}
      ${payments.length ? `<div class="result-payments">${payments.map(([label,rows])=>`<div><b>${esc(label)}</b>${paymentList(rows)}</div>`).join('')}</div>` : ''}
      </div>` : ''}
    ${scoreDeltaPanel(theme,view.scores)}</section>`;
}

export function standingsTable(view, theme) {
  const cells = values => values.map(value => '<span>' + esc(value ?? '—') + '</span>').join('');
  const rowCells = row => {
    if (!theme?.visual?.rankBadge) return cells(row.cells);
    const leader = /^1(?:$|[^0-9])/.test(String(row.rank));
    const rank = '<span class="seat-number'+(leader?' lead-rank':'')+'">'+esc(row.rank??'—')+'</span>';
    const name = view.splitIdentity ? '' : '<span>'+esc(row.name)+'</span>';
    return '<span class="standing-identity">'+rank+name+'</span>'+cells(row.cells.slice(1));
  };
  const columnClass = view.splitIdentity ? 'split-identity' : '';
  return `<section class="panel leaderboard ${columnClass}"><header>ТУРНИРНАЯ ТАБЛИЦА</header>
    <div class="column-head">${cells(view.columns)}</div><div class="scroll-window" data-scroll="standings"><div>
    ${view.rows.map((row,index)=>`<div class="standing-row ${row.selected?'selected':''}" style="--i:${Math.min(index,12)}">
      ${rowCells(row)}</div>`).join('')}</div></div></section>`;
}

export function otherTablesScreen(view) {
  return `<section class="panel tables"><header>ДРУГИЕ СТОЛЫ</header><div class="scroll-window" data-scroll="tables"><div>
    ${view.map((game,index)=>`<article class="table-card" style="--i:${index}">
      <b>${game.table != null ? 'СТОЛ ' + esc(game.table) : 'СТОЛ БЕЗ НОМЕРА'} <small>${esc(game.status)}</small></b>
      ${game.details.length ? `<p class="table-details">${game.details.map(esc).join(' · ')}</p>` : ''}
      <div class="table-players">${game.players.map(player=>`<div class="table-player"><span>${esc(player.name)}</span>
      <strong class="${sign(player.delta)}">${esc(player.value)}</strong></div>`).join('')}</div></article>`).join('')}
    </div></div></section>`;
}
