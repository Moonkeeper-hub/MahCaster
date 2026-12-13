import {artwork, score, windBadge} from '../shared/graphics.js';
import {assetPath} from '../shared/theme-registry.js';
import {compactVisibility} from '../shared/animation-controller.js';
import {tile, tileCodes} from './tiles.js';
import {absoluteScore} from '../presentation/contracts.js';

const text = (element, value) => {
  const next = String(value ?? '—');
  if (element.textContent !== next) element.textContent = next;
};
const timings = (theme, settings, visible) => ({
  easing: theme.animation.easing,
  duration: settings.animations ? theme.animation[visible ? 'compact' : 'compactExit'] / settings.speed : 0,
});
const pulse = [{opacity:.45},{opacity:1}];

export function createPlayerPlate(app, theme, motion) {
  app.innerHTML = `<div class="player-plate"><div class="player-wind"></div><div class="player-reveal">
    <div class="player-strip"><span class="seat-number"></span><strong></strong><span class="delta"></span>
    <span class="player-score"></span><div class="accent-strip">${artwork(theme,'riichi.stick','accent-stick','Риичи')}<span></span>${theme.visual?.riichiLabel?'<b class="declaration-label">РИИЧИ</b>':''}</div></div></div></div>`;
  const root = app.firstElementChild, wind = root.querySelector('.player-wind');
  const rank = root.querySelector('.seat-number'), name = root.querySelector('strong');
  const points = root.querySelector('.player-score'), delta = root.querySelector('.delta');
  const accent = root.querySelector('.accent-strip'), comment = accent.querySelector('span');
  const visibility = compactVisibility(root, motion);
  let prior, deltaTimer;

  return {
    render(player, shown, settings) {
      const visible = Boolean(player && shown);
      const options = timings(theme, settings, visible);
      if (visible) {
        const samePlayer = prior?.id === player.id;
        const update = {...options, duration: settings.animations ? theme.animation.update / settings.speed : 0};
        if (prior?.wind !== player.wind || !prior) {
          wind.innerHTML = windBadge(theme, player.wind);
          if (samePlayer) motion.update(wind, pulse, update);
        }
        name.title = player.name;
        text(name, player.name);
        text(rank, player.rank);
        root.classList.toggle('leader',player.rank===1);
        text(points, absoluteScore(player.score));
        if (samePlayer && prior.rank !== player.rank) motion.update(rank, pulse, update);
        if (samePlayer && prior.score !== player.score && prior.score != null && player.score != null) {
          const change = player.score - prior.score;
          text(delta, score(change));
          delta.className = 'delta ' + (change > 0 ? 'positive' : 'negative');
          if (settings.scoreAnimation) motion.update(points, pulse, update);
          clearTimeout(deltaTimer);
          deltaTimer = setTimeout(() => text(delta, ''), 1800);
        } else if (!samePlayer) {
          clearTimeout(deltaTimer);
          text(delta, '');
        }
        root.classList.toggle('declared', player.accent.declared);
        text(comment, player.accent.comment ?? '');
        comment.title = player.accent.comment ?? '';
        if (samePlayer && (prior.accent.declared !== player.accent.declared || prior.accent.comment !== player.accent.comment)) {
          motion.update(accent, pulse, update);
        }
        prior = player;
      }
      visibility.show(visible, options.duration);
    },
    reset() {visibility.reset(); clearTimeout(deltaTimer);},
  };
}

export function createRoundPanel(app, theme, motion) {
  app.innerHTML = `<div class="round-panel"><div class="dora-panel" data-open="false"><div></div></div>
    <div class="round-counters"><div class="round-counter honba" data-open="false">${artwork(theme,'honba.stick','','Хонба')}<span></span></div>
    <div class="round-counter sticks" data-open="false">${artwork(theme,'riichi.stick','','Палочки риичи')}<span></span></div></div>
    <div class="hand-plate"><span></span>${artwork(theme,'round.cloud','round-cloud')}</div></div>`;
  const root = app.firstElementChild;
  const dora = root.querySelector('.dora-panel'), label = root.querySelector('.hand-plate span');
  const list = dora.firstElementChild, honba = root.querySelector('.honba'), sticks = root.querySelector('.sticks');
  const visibility = compactVisibility(root, motion);

  function count(element, value, key) {
    const show = value > 0 && Boolean(assetPath(theme,key));
    if (show) text(element.querySelector('span'), '×' + value);
    element.dataset.open = String(show);
  }

  return {
    render(round, shown, settings) {
      const visible = Boolean(round && shown);
      if (visible) {
        text(label, round.label);
        const indicators = round.indicators.filter(code => tileCodes.includes(code)).slice(0,5);
        const key = indicators.join(',');
        if (list.dataset.tiles !== key) {
          // Retain the previous images until a closing panel is fully clipped.
          if (indicators.length) list.innerHTML = indicators.map(code => tile(code,'dora-tile')).join('');
          list.dataset.tiles = key;
          dora.style.setProperty('--tiles', indicators.length);
          dora.dataset.open = String(indicators.length > 0);
        }
        count(honba, round.honba,'honba.stick');
        count(sticks, round.sticks,'riichi.stick');
      }
      visibility.show(visible, timings(theme,settings,visible).duration);
    },
    reset: visibility.reset,
  };
}
