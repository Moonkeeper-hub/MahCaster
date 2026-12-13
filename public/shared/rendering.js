import {mcr} from '../presentation/mcr.js';
import {riichi} from '../presentation/riichi.js';
import {createPlayerPlate, createRoundPanel} from '../components/permanent.js';
import {otherTablesScreen, resultScreen, standingsTable, versusScreen} from '../components/program-views.js';
import {animationController} from './animation-controller.js';
import {createProgramRenderer} from './program.js';
import {getLayout} from './theme-registry.js';

const adapters = {mcr,riichi};

export function createRenderer(context, theme) {
  const motion = animationController();
  const permanent = context.isPlayer ? createPlayerPlate(context.app,theme,motion) :
    context.isRound ? createRoundPanel(context.app,theme,motion) : null;
  const program = permanent ? null : createProgramRenderer(context,theme,motion);
  return {
    render(state, previewLayout) {
      const adapter = state.ruleset === 'riichi' ? adapters.riichi : adapters.mcr;
      if (permanent) {
        const view = context.isPlayer ? adapter.player(state,context.seat) : adapter.round(state);
        permanent.render(view,state.platesVisible,state.settings);
        return;
      }
      const layout = getLayout(theme,previewLayout ?? state.settings.vsLayout);
      const previewState = context.isPreview && theme.layouts.includes(previewLayout) ?
        {type:'vs',phase:'visible',commandId:'layout-preview'} : state.previewState;
      program.render({...state,previewState},{
        vs: () => versusScreen(theme,adapter.vs(state),layout),
        standings: () => standingsTable(adapter.standings(state),theme),
        tables: () => otherTablesScreen(adapter.tables(state)),
        result: id => resultScreen(theme,adapter.result(state,id,'result')),
        penalty: id => resultScreen(theme,adapter.result(state,id,'penalty')),
        riichi: id => resultScreen(theme,adapter.riichi?.(state,id),true),
      },layout);
    },
    reset() {
      motion.reset();
      permanent?.reset();
      program?.reset();
      context.app.replaceChildren();
    },
  };
}
