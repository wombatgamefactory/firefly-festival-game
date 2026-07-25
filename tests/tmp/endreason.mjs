import { createGame, endTurn, buildBridge, buildPagoda, holdFestival, move3,
         completePublicGoal, completePrivateGoal } from '../../src/engine/game.js';
import { SORIN_BY_PLAYER_COUNT } from '../../src/engine/rules.js';
import * as heur from '../../src/bots/heuristicBot.js';
for (const P of [2,3,4]) {
  const reasons={}; let fests=0, games=25;
  for(let g=0;g<games;g++){
    let seed=777+g*13; Math.random=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
    const gs=createGame(Array.from({length:P},(_,i)=>({name:`P${i}`,isHuman:false})));
    for(let t=0;t<400&&!gs.gameOver;t++){
      const pid=gs.currentPlayerIndex;
      for(let a=0;a<4&&!gs.gameOver;a++){
        let act;try{act=await heur.decideAction(gs,pid);}catch{break;}
        if(!act||act.endTurn||act.type==='endTurn')break;
        try{switch(act.type){
          case 'bridge':buildBridge(gs,act.connectionId,[],act.cells);break;
          case 'pagoda':buildPagoda(gs,act.islandId);break;
          case 'festival':holdFestival(gs,act.islandId);fests++;break;
          case 'move3':move3(gs,act.movements||[]);break;
          case 'completePublicGoal':completePublicGoal(gs,act.stackIndex);break;
          case 'completePrivateGoal':completePrivateGoal(gs,act.goalIndex,'coins');break;
          default:a=99;}}catch{break;}
      }
      if(!gs.gameOver)endTurn(gs);
    }
    reasons[gs.gameOverReason||'NEVER ENDED']=(reasons[gs.gameOverReason||'NEVER ENDED']||0)+1;
  }
  console.log(`${P}p — Sorin supply ${SORIN_BY_PLAYER_COUNT[P]}, festivals/game ${(fests/games).toFixed(1)} — end reasons:`, reasons);
}
