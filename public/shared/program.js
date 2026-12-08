export function createProgramRenderer({app,isPreview,isProgram,legacy,legacyType,command}) {
  let renderedId=null, renderedType=null, exitSent=null, currentMarkup='', exitTimer;
  function render(state, views){let p=isPreview?state.previewState:state.programState;if(legacy){if(p.type!==legacyType)p={phase:'hidden',type:null,commandId:p.commandId};}if(isPreview)p={...p,phase:p.type?'visible':'hidden'};
   if(!p.type||p.phase==='hidden'){app.innerHTML='';renderedId=null;renderedType=null;currentMarkup='';return;}
   const next=views[p.type]?.(p.eventId)||'';
   if(p.phase==='exiting'&&!isPreview){if(app.firstElementChild&&!app.firstElementChild.classList.contains('exit')){app.firstElementChild.classList.remove('enter');app.firstElementChild.classList.add('exit');}if(isProgram&&exitSent!==p.commandId){exitSent=p.commandId;const id=p.commandId;const transitionSpeed=p.type==='result'?state.settings.resultSpeed:p.type==='penalty'?state.settings.penaltySpeed:state.settings.speed;const delay=state.settings.animations?500/transitionSpeed:0;exitTimer=setTimeout(()=>command({type:'exit-complete',target:'program',commandId:id}),delay);}return;}
   if(renderedId!==p.commandId||renderedType!==p.type||!app.firstElementChild){app.innerHTML=next;if(app.firstElementChild)app.firstElementChild.classList.add(p.phase==='entering'?'enter':'visible');renderedId=p.commandId;renderedType=p.type;currentMarkup=next;return;}
   if(next!==currentMarkup){const scroll=app.querySelector('.scroll-window')?.scrollTop||0;app.innerHTML=next;app.firstElementChild?.classList.add('visible');if(app.querySelector('.scroll-window'))app.querySelector('.scroll-window').scrollTop=scroll;currentMarkup=next;}
  }
  return {render,reset(){clearTimeout(exitTimer);renderedId=null;exitSent=null;}};
}
