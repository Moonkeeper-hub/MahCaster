import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const original = {width:144,height:64};
const expanded = {width:464,height:120};
const topLeft = 1 | 4;

function anchor(size, scale, cropStart, cropEnd, align, startBit, endBit) {
  const scaled = Math.trunc((size - cropStart - cropEnd) * scale);
  return align & endBit ? scaled : align & startBit ? 0 : Math.trunc(scaled / 2);
}

export function migrateRoundItem(item, canvasHeight) {
  if (item.bounds_type || item.crop_right || item.crop_bottom) {
    throw new Error('Для ограничивающей рамки или обрезки справа/снизу требуется ручная миграция в копии коллекции.');
  }
  const align = item.align ?? topLeft;
  const scale = item.scale ?? {x:1,y:1};
  const x = width => anchor(width,scale.x,item.crop_left ?? 0,0,align,1,2);
  const y = height => anchor(height,scale.y,item.crop_top ?? 0,0,align,4,8);
  const dx = x(expanded.width) - x(original.width);
  const dy = y(expanded.height) - y(original.height);
  const angle = (item.rot ?? 0) * Math.PI / 180;
  const shift = {x:dx*Math.cos(angle)-dy*Math.sin(angle),y:dx*Math.sin(angle)+dy*Math.cos(angle)};
  const pos = item.pos ?? {x:0,y:0};
  item.pos = {x:pos.x+shift.x,y:pos.y+shift.y};
  if (item.pos_rel && (shift.x || shift.y)) {
    if (!Number.isFinite(canvasHeight) || canvasHeight <= 0) throw new Error('Укажите высоту базового холста OBS.');
    item.pos_rel = {x:item.pos_rel.x+shift.x*2/canvasHeight,y:item.pos_rel.y+shift.y*2/canvasHeight};
  }
}

export function migrateRoundScene(input,canvasHeight) {
  const scene = structuredClone(input);
  const sources = [...(scene.sources ?? []),...(scene.groups ?? [])];
  const rounds = sources.filter(source => {
    if (source.id !== 'browser_source' || source.settings?.width !== original.width || source.settings?.height !== original.height) return false;
    try {return new URL(source.settings.url).pathname === '/overlay/round';} catch {return false;}
  });
  let items = 0;
  for (const round of rounds) {
    for (const container of sources) {
      for (const item of container.settings?.items ?? []) {
        const sameSource = item.source_uuid ? item.source_uuid === round.uuid : item.name === round.name;
        if (!sameSource) continue;
        if (container.id === 'group' || item.group_item_backup) throw new Error('Для источника внутри группы требуется ручная миграция в копии коллекции.');
        migrateRoundItem(item,canvasHeight);
        items++;
      }
    }
    Object.assign(round.settings,expanded);
  }
  return {scene, sources:rounds.length, items};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input,output,height] = process.argv.slice(2);
  if (!input || !output) throw new Error('node scripts/migrate-round-scene.mjs OBS-export.json OBS-manga.json [base-height]');
  const {scene,sources,items} = migrateRoundScene(JSON.parse((await readFile(input,'utf8')).replace(/^\uFEFF/,'')),Number(height));
  if (!sources) throw new Error('Источники /overlay/round размером 144×64 отсутствуют.');
  scene.name = `${scene.name} (Manga)`;
  await writeFile(output,JSON.stringify(scene,null,2)+'\n',{flag:'wx'});
  console.log(`Источников: ${sources}. Элементов сцен: ${items}. Копия: ${output}`);
}
