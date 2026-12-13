import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {connect} from './cdp.mjs';

// Test-only fallback for off-screen CEF targets that list in /json/list but
// don't accept Runtime.evaluate. Apply this probe only to the isolated copy.
const inspect=`(()=>{
  const root=document.querySelector('.hand-plate');
  if(!root||root.closest('.round-panel')?.dataset.phase==='hidden')return {label:null};
  const rect=root.getBoundingClientRect();
  const canvas=document.createElement('canvas');canvas.width=56;canvas.height=56;
  const context=canvas.getContext('2d');
  const style=getComputedStyle(root);
  context.font=style.fontWeight+' 36px '+style.fontFamily;
  const glyphs=[...'東南西北'].map(character=>{
    context.clearRect(0,0,56,56);context.fillText(character,1,44);
    const pixels=context.getImageData(0,0,56,56).data;
    return Array.from(pixels).filter((value,index)=>index%4===3).join(',');
  });
  return {label:root.querySelector('span').textContent,width:rect.width,height:rect.height,
    loaded:root.querySelector('img').naturalWidth>0,glyphs:new Set(glyphs).size,agent:navigator.userAgent};
})()`;
if(process.argv[2]==='--print-probe'){
  console.log(`if(location.pathname==='/overlay/round'){
    let markup='';
    new MutationObserver(()=>{
      const current=document.querySelector('#app').innerHTML;
      if(current===markup)return;
      markup=current;
      document.title='round-test:'+encodeURIComponent(JSON.stringify(${inspect}));
    }).observe(document.querySelector('#app'),{childList:true,subtree:true,characterData:true,attributes:true});
    document.addEventListener('load',event=>{
      if(event.target.matches?.('.hand-plate img'))document.title='round-test:'+encodeURIComponent(JSON.stringify(${inspect}));
    },true);
  }`);
  process.exit(0);
}

const base=process.argv[2], debug=process.argv[3];
const titleProbe=process.argv.includes('--title-probe');
for(const origin of [base,debug])assert.equal(new URL(origin).hostname,'127.0.0.1');

async function until(check){
  for(let i=0;i<160;i++){
    try {const value=await check();if(value)return value;}catch(error){if(error.cause?.code!=='ECONNREFUSED')throw error;}
    await delay(120);
  }
  throw new Error('Timed out waiting for isolated OBS CEF');
}
const identity=await until(async()=>{
  const response=await fetch(`${base}/api/identity`);
  return response.ok&&(await response.json());
});
assert.equal(identity.mode,'obs-managed');
const read=async()=>await (await fetch(`${base}/api/state`)).json();
assert.equal((await read()).mode,'demo');
const command=async body=>{
  const result=await fetch(`${base}/api/command`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.ok(result.ok,await result.text());
};
async function roundTargets(){
  const targets=await (await fetch(`${debug}/json/list`)).json();
  return targets.filter(page=>page.url.split('?')[0]===`${base}/overlay/round`);
}
const target=await until(async()=>(await roundTargets()).find(page=>titleProbe?page.title.startsWith('round-test:'):page.title==='MahCaster'));
const cef=titleProbe?null:await connect(target);
try{
  if(cef)await cef.call('Page.enable');
  const current=async()=>{
    if(cef)return cef.evaluate(inspect);
    const page=(await roundTargets()).find(item=>item.id===target.id);
    return page?.title.startsWith('round-test:')?JSON.parse(decodeURIComponent(page.title.slice('round-test:'.length))):{};
  };
  const label=async()=>(await current()).label;
  const expected=['東1','東2','東3','東4','南1','南2','南3','南4','西1','西2','西3','西4','北1','北2','北3','北4'];
  await command({type:'settings',values:{animations:false}});
  await until(async()=>await label()===expected[0]);
  await command({type:'simulate',action:'draw'});
  assert.equal(await label(),expected[0]);
  await command({type:'show-next'});
  await until(async()=>await label()===null);
  await command({type:'hide'});
  const exit=(await read()).programState;
  if(exit.phase==='exiting')await command({type:'exit-complete',target:'program',commandId:exit.commandId});
  await until(async()=>await label()===expected[1]);
  for(const text of expected.slice(2)){
    await command({type:'simulate',action:'draw'});
    await command({type:'sync'});
    await until(async()=>await label()===text);
  }
  const {width,height,loaded,glyphs,agent}=await current();
  assert.deepEqual([width,height,loaded,glyphs],[144,54,true,4]);
  await command({type:'simulate',action:'finish'});
  await command({type:'sync'});
  await until(async()=>await label()===null);
  console.log(`OBS CEF: ${expected.join(', ')}; 144×54 round panel; four distinct wind glyphs; hidden during Program and after finish; ${agent}`);
}finally{cef?.close();}
