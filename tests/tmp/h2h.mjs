/** New (festival-hungry) vs OLD (pre-fix) heuristic, seats alternated. */
import { createGame, endTurn, buildBridge, buildPagoda, holdFestival, move3,
         completePublicGoal, completePrivateGoal, calculateFinalScores } from '../../src/engine/game.js';
import * as NEW from '../../src/bots/heuristicBot.js';
import * as OLD from './heuristicBot-old.mjs';

const N = Number(process.argv[2] || 60);
let wins={new:0,old:0,draw:0}, fest={new:0,old:0}, score={new:0,old:0};

for (let g=0; g<N; g++){
  let seed = 5000+g*7; Math.random=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
  const newFirst = g%2===0;
  const bots = newFirst ? [NEW,OLD] : [OLD,NEW];
  const label = newFirst ? ['new','old'] : ['old','new'];
  const gs = createGame([{name:'A',isHuman:false},{name:'B',isHuman:false}]);
  for(let t=0;t<400&&!gs.gameOver;t++){
    const pid=gs.currentPlayerIndex;
    for(let a=0;a<4&&!gs.gameOver;a++){
      let act; try{act=await bots[pid].decideAction(gs,pid);}catch{break;}
      if(!act||act.endTurn||act.type==='endTurn')break;
      try{switch(act.type){
        case 'bridge':buildBridge(gs,act.connectionId,[],act.cells);break;
        case 'pagoda':buildPagoda(gs,act.islandId);break;
        case 'festival':holdFestival(gs,act.islandId);fest[label[pid]]++;break;
        case 'move3':move3(gs,act.movements||[]);break;
        case 'completePublicGoal':completePublicGoal(gs,act.stackIndex);break;
        case 'completePrivateGoal':completePrivateGoal(gs,act.goalIndex,'coins');break;
        default:a=99;}}catch{break;}
    }
    if(!gs.gameOver)endTurn(gs);
  }
  calculateFinalScores(gs);
  const s=[gs.players[0].score,gs.players[1].score];
  score[label[0]]+=s[0]; score[label[1]]+=s[1];
  if(s[0]===s[1]) wins.draw++;
  else wins[label[s[0]>s[1]?0:1]]++;
}
console.log(`${N} games, 2p, seats alternated\n`);
console.log(`WINS   new ${wins.new}  —  old ${wins.old}   (draws ${wins.draw})`);
console.log(`mean score   new ${(score.new/N).toFixed(1)}  —  old ${(score.old/N).toFixed(1)}`);
console.log(`festivals    new ${fest.new}  —  old ${fest.old}`);
