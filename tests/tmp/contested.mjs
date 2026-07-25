// Of the festivals the bot passes over, how many could a RIVAL have called?
import { createGame, getValidActions, endTurn, buildBridge, buildPagoda, holdFestival,
         move3, completePublicGoal, completePrivateGoal, getIslandMajority } from '../../src/engine/game.js';
import * as heur from '../../src/bots/heuristicBot.js';
let seed=999; Math.random=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
let declines=0, rivalCould=0, laterStolen=0;
for(let g=0;g<40;g++){
  const gs=createGame(Array.from({length:3},(_,i)=>({name:`P${i}`,isHuman:false,aiDifficulty:'hard'})));
  const passed=new Map();
  for(let t=0;t<400&&!gs.gameOver;t++){
    const pid=gs.currentPlayerIndex;
    if(!gs.turnState.mainActionDone){
      const all=getValidActions(gs,pid); const fests=all.filter(a=>a.type==='festival');
      if(fests.length){
        const fs=fests.map(f=>heur.scoreAction(gs,f,pid)).filter(Boolean);
        const others=all.filter(a=>a.type!=='festival'&&!a.endTurn&&a.type!=='endTurn')
                        .map(a=>heur.scoreAction(gs,a,pid)).filter(Boolean);
        if(fs.length){
          const bf=fs.reduce((a,b)=>a.score>b.score?a:b);
          const bo=others.length?others.reduce((a,b)=>a.score>b.score?a:b):null;
          if(bo&&bo.score>bf.score){
            declines++;
            const id=bf.action.islandId, st=gs.islands[id];
            const rivals=getIslandMajority(gs,id).leaders.filter(x=>x!==pid&&(st.workers[x]||0)>0);
            if(rivals.length) rivalCould++;
            passed.set(id,pid);
          }
        }
      }
    }
    for(let a=0;a<4&&!gs.gameOver;a++){
      let act;try{act=await heur.decideAction(gs,pid);}catch{break;}
      if(!act||act.endTurn||act.type==='endTurn')break;
      try{switch(act.type){
        case 'bridge':buildBridge(gs,act.connectionId,[],act.cells);break;
        case 'pagoda':buildPagoda(gs,act.islandId);break;
        case 'festival':
          if(passed.has(act.islandId)&&passed.get(act.islandId)!==pid) laterStolen++;
          holdFestival(gs,act.islandId);break;
        case 'move3':move3(gs,act.movements||[]);break;
        case 'completePublicGoal':completePublicGoal(gs,act.stackIndex);break;
        case 'completePrivateGoal':completePrivateGoal(gs,act.goalIndex,'coins');break;
        default:a=99;}}catch{break;}
    }
    if(!gs.gameOver)endTurn(gs);
  }
}
console.log(`festivals passed over:                    ${declines}`);
console.log(`  ...where a RIVAL could also have called ${rivalCould}  (${(100*rivalCould/declines).toFixed(0)}%)`);
console.log(`  ...later called by a DIFFERENT player   ${laterStolen}  (${(100*laterStolen/declines).toFixed(0)}%)`);
