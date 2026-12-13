import {manga} from '../themes/manga/manifest.js';
import {sport} from '../themes/sport/manifest.js';

export const themes = Object.freeze({manga,sport});
export const versusLayouts = Object.freeze({diagonal: 'Diagonal', 'player-cards': 'Player Cards'});
export const getTheme = id => Object.hasOwn(themes, id) ? themes[id] : manga;
export const getLayout = (theme, id) => theme.layouts.includes(id) ? id : theme.layouts[0];
export const assetPath = (theme, key) => Object.hasOwn(theme.assets, key) ? theme.assets[key] : null;
export const missingAssets = (theme, files) => Object.entries(theme.assets)
  .filter(([key, file]) => !theme.optionalAssets.includes(key) && !files.has(file))
  .map(([key]) => key);
const assetKeys=new Set(Object.values(themes).flatMap(theme=>Object.keys(theme.assets)));

export function animationTime(theme, settings, type, phase) {
  if (!settings.animations) return 0;
  const speed = type === 'result' ? settings.resultSpeed : type === 'penalty' ? settings.penaltySpeed : settings.speed;
  return (phase === 'exiting' ? theme.animation.exit : theme.animation.enter[type] ?? theme.animation.enter.standings) / speed;
}

export function applyTheme(document, theme) {
  document.body.dataset.theme = theme.id;
  const style = document.documentElement.style;
  for (const key of assetKeys) {
    const name='--asset-' + key.replace('.', '-');
    const file=assetPath(theme,key);
    if(file)style.setProperty(name,`url("/assets/${encodeURI(file)}")`);
    else style.removeProperty(name);
  }
  for (const key of ['compact', 'compactExit', 'update']) {
    style.setProperty('--' + key, theme.animation[key] + 'ms');
  }
  style.setProperty('--theme-easing', theme.animation.easing);
}
