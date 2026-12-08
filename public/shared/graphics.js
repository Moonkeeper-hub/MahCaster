import {assets} from '/assets.js';

export const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const score=value=>Number(value)>0?`+${value}`:String(value??'—');
export function image(path,cls='',alt=''){return `<img class="${cls}" src="/assets/${encodeURI(path)}" alt="${esc(alt)}">`;}
export function windTile(wind){return image(assets.winds[wind]||assets.winds['\u6771'],'wind',wind);}
