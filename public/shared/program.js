import {animationTime} from './theme-registry.js';

export function createProgramRenderer({app,isPreview,isProgram,legacy,legacyType,command},theme,motion) {
  let renderedKey, currentMarkup, exitCommand, exitTimer;

  function reset() {
    clearTimeout(exitTimer);
    renderedKey = currentMarkup = exitCommand = undefined;
  }

  function render(state,views,layout) {
    const program = isPreview ? state.previewState : state.programState;
    if (!program.type || program.phase === 'hidden' || (legacy && program.type !== legacyType)) {
      if (app.firstElementChild) app.replaceChildren();
      reset();
      return;
    }

    if (program.phase === 'exiting' && !isPreview) {
      if (app.firstElementChild) motion.phase(app.firstElementChild,'exiting');
      if (isProgram && exitCommand !== program.commandId) {
        clearTimeout(exitTimer);
        const commandId = exitCommand = program.commandId;
        exitTimer = setTimeout(() => command({type:'exit-complete',target:'program',commandId}),
          animationTime(theme,state.settings,program.type,'exiting'));
      }
      return;
    }

    const key = [program.type,program.commandId,program.type === 'vs' ? layout : ''].join(':');
    const markup = views[program.type]?.(program.eventId) ?? '';
    const root = app.firstElementChild;
    const phase = program.phase === 'entering' && !isPreview ? 'entering' : 'visible';
    if (key !== renderedKey || !root) {
      reset();
      app.innerHTML = markup;
      if (app.firstElementChild) motion.phase(app.firstElementChild,phase);
      renderedKey = key;
      currentMarkup = markup;
      return;
    }

    if (markup !== currentMarkup) {
      const scroller = root.querySelector('.scroll-window');
      if (scroller) {
        const template = document.createElement('template');
        template.innerHTML = markup;
        const position = scroller.scrollTop;
        scroller.replaceChildren(...template.content.querySelector('.scroll-window').childNodes);
        scroller.scrollTop = position;
      } else {
        app.innerHTML = markup;
      }
      currentMarkup = markup;
    }
    if (app.firstElementChild && app.firstElementChild.dataset.phase !== phase) {
      motion.phase(app.firstElementChild,phase);
    }
  }

  return {render,reset};
}
