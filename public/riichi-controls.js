import {esc} from './shared/graphics.js';
import {tile, tileCodes, tileName} from './components/tiles.js';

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
