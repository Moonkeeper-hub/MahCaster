import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {bundledSilhouettes} from '../public/silhouettes.js';

test('манифест соответствует файлам и размерам ветров',async()=>{
  const manifest=JSON.parse((await readFile('assets/manifest.json','utf8')).replace(/^\uFEFF/,''));
  assert.equal(new Set(manifest.map(item=>item.file)).size,manifest.length);
  for(const item of manifest){const data=await readFile(path.join('assets',item.file));if(item.file.endsWith('.png')){assert.equal(data.subarray(1,4).toString(),'PNG');assert.equal(data.readUInt32BE(16),item.width,item.file);assert.equal(data.readUInt32BE(20),item.height,item.file);}else if(item.file.endsWith('.webp')){assert.equal(data.subarray(0,4).toString(),'RIFF');assert.equal(data.subarray(8,12).toString(),'WEBP');}else {assert.match(item.file,/^tiles\/(?:[1-9][mps]|[1-7]z)\.svg$/);assert.match(data.toString(),/<svg\b/);assert.doesNotMatch(data.toString(),/<(?:script|foreignObject|iframe)\b/i);}}
  for(const name of ['east','south','west','north']){const image=manifest.find(item=>item.file===`winds/${name}.png`);assert.equal(image.width,128);assert.equal(image.height,128);assert.equal(image.alphaMin,0);}
});

test('реестр силуэтов, публичный манифест и PNG совпадают',async()=>{
  const entries=bundledSilhouettes;
  for(const key of ['id','file'])assert.equal(new Set(entries.map(entry=>entry[key])).size,entries.length);
  const manifest=JSON.parse(await readFile('assets/manifest.json','utf8'));
  const listed=manifest.filter(item=>item.file.startsWith('silhouettes/')).map(item=>item.file).sort();
  assert.deepEqual(listed,bundledSilhouettes.map(entry=>entry.file).sort());
  const files=(await readdir('assets/silhouettes')).filter(file=>file.endsWith('.png')).map(file=>`silhouettes/${file}`);
  assert.deepEqual(files.sort(),listed);
  for(const file of listed){
    const data=await readFile(path.join('assets',file));
    assert.ok([4,6].includes(data[25])||data.includes(Buffer.from('tRNS')),`${file}: expected alpha`);
    assert.equal(manifest.find(item=>item.file===file).alphaMin,0);
  }
});
