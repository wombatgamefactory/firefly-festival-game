import { createGame, endTurn, buildBridge, buildPagoda, holdFestival, move3,
         completePublicGoal, completePrivateGoal, calculateFinalScores } from '../../src/engine/game.js';
import * as H from '../../src/bots/heuristicBot.js';
import * as R from '../../src/bots/randomBot.js';
let w={h:0,r:0,d:0};
for(let g=0;g<40;g++){
  let seed=31+g*11; Math.random=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
  const hFirst=g%2===0, bots=hFirst?[H,R]:[R,H], lab=hFirst?['h','r']:['r','h'];
  const gs=createGame([{name:'A',isHuman:false},{name:'B',isHuman:false}]);
  for(let t=0;t<400&&!gs.gameOver;t++){
    const pid=gs.currentPlayerIndex;
    for(let a=0;a<4&&!gs.gameOver;a++){
      let act;try{act=await bots[pid].decideAction(gs,pid);}catch{break;}
      if(!act||act.endTurn||act.type==='endTurn')break;
      try{switch(act.type){
        case 'bridge':buildBridge(gs,act.connectionId,[],act.cells);break;
        case 'pagoda':buildPagoda(gs,act.islandId);break;
        case 'festival':holdFestival(gs,act.islandId);break;
        case 'move3':move3(gs,act.movements||[]);break;
        case 'completePublicGoal':completePublicGoal(gs,act.stackIndex);break;
        case 'completePrivateGoal':completePrivateGoal(gs,act.goalIndex,'coins');break;
        default:a=99;}}catch{break;}
    }
    if(!gs.gameOver)endTurn(gs);
  }
  calculateFinalScores(gs);
  const s=[gs.players[0].score,gs.players[1].score];
  if(s[0]===s[1])w.d++; else w[lab[s[0]>s[1]?0:1]]++;
}
console.log(`heuristic ${w.h} — random ${w.r}  (draws ${w.d})`);
