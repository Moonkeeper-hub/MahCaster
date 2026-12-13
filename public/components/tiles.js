import {image} from '../shared/graphics.js';

const tileNames={m:'ман',p:'пин',s:'со',z:['','восток','юг','запад','север','белый дракон','зелёный дракон','красный дракон']};
export const tileCodes=['m','p','s','z'].flatMap(suit=>Array.from({length:suit==='z'?7:9},(_,i)=>(i+1)+suit));
export const tileName=code=>code[1]==='z'?tileNames.z[Number(code[0])]:code[0]+' '+tileNames[code[1]];
export const tile=(code,cls)=>tileCodes.includes(code)?image('tiles/'+code+'.svg',cls,tileName(code)):'';
