export const sport = {
  id:'sport',
  name:'Sport',
  version:1,
  stylesheet:'/themes/sport/layout.css',
  layouts:['diagonal','player-cards'],
  components:['player','round','vs','result','penalty','standings','tables','riichi'],
  visual:{winds:'glyph',portraits:false,missingStats:'hide',resultLines:'blocks',riichiLabel:true,rankBadge:true},
  animation:{
    compact:620,compactExit:360,update:240,easing:'cubic-bezier(.16,1,.3,1)',
    exit:440,enter:{vs:920,result:820,penalty:720,standings:660,tables:660,riichi:620},
  },
  // Shared resources. Panel surfaces, headings and wind badges are drawn with
  // Sport's own geometry and typography.
  assets:{'honba.stick':'effects/honba-stick.png','riichi.stick':'effects/riichi-stick.png'},
  optionalAssets:[],
};
