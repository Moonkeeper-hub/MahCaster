import {manga} from '../themes/manga/manifest.js';

export const themes = Object.freeze({manga});
export const versusLayouts = Object.freeze({diagonal: 'Diagonal', 'player-cards': 'Player Cards'});
export const getTheme = id => Object.hasOwn(themes, id) ? themes[id] : manga;
export const getLayout = (theme, id) => theme.layouts.includes(id) ? id : theme.layouts[0];
export const assetPath = (theme, key) => Object.hasOwn(theme.assets, key) ? theme.assets[key] : null;
export const missingAssets = (theme, files) => Object.entries(theme.assets)
  .filter(([key, file]) => !theme.optionalAssets.includes(key) && !files.has(file))
  .map(([key]) => key);

export function animationTime(theme, settings, type, phase) {
  if (!settings.animations) return 0;
  const speed = type === 'result' ? settings.resultSpeed : type === 'penalty' ? settings.penaltySpeed : settings.speed;
  return (phase === 'exiting' ? theme.animation.exit : theme.animation.enter[type] ?? theme.animation.enter.standings) / speed;
}

export function applyTheme(document, theme) {
  document.body.dataset.theme = theme.id;
  const sheet = document.getElementById('layout-style');
  if (new URL(sheet.href).pathname !== theme.stylesheet) sheet.href = theme.stylesheet;
  const style = document.documentElement.style;
  for (const [key, file] of Object.entries(theme.assets)) {
    style.setProperty('--asset-' + key.replace('.', '-'), `url("/assets/${encodeURI(file)}")`);
  }
  for (const key of ['compact', 'compactExit', 'update']) {
    style.setProperty('--' + key, theme.animation[key] + 'ms');
  }
  style.setProperty('--theme-easing', theme.animation.easing);
}
