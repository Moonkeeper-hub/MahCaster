import {assets} from '../assets.js';
import {assetPath} from './theme-registry.js';

export const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const score=value=>Number(value)>0?`+${value}`:String(value??'—');
export function image(path,cls='',alt=''){return `<img class="${cls}" src="/assets/${encodeURI(path)}" alt="${esc(alt)}">`;}
export function windTile(wind){return image(assets.winds[wind]||assets.winds['\u6771'],'wind',wind);}

export function artwork(theme,key,cls='',alt=''){
  const file=assetPath(theme,key);
  return file ? image(file,cls,alt) : '';
}

const winds={東:'east',南:'south',西:'west',北:'north'};
export function windBadge(theme,wind,extra=''){
  if(theme.visual?.winds==='glyph'&&Object.hasOwn(winds,wind))return `<span class="wind wind-glyph ${extra}">${esc(wind)}</span>`;
  return Object.hasOwn(winds,wind) ? artwork(theme,'wind.'+winds[wind],'wind',wind) : '';
}
