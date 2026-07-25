/** When a festival is LEGAL but the bot picks something else — why? */
import { createGame, getValidActions, endTurn, buildBridge, buildPagoda, holdFestival,
         move3, completePublicGoal, completePrivateGoal, getIslandMajority } from '../../src/engine/game.js';
import * as heur from '../../src/bots/heuristicBot.js';

let seed=999; Math.random = () => (seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;

const declines={}, margins=[], chosenInstead={};
let legal=0, taken=0, negScore=0;
const compos=[];

for (let g=0; g<40; g++){
  const gs=createGame(Array.from({length:3},(_,i)=>({name:`P${i}`,isHuman:false,aiDifficulty:'hard'})));
  for(let t=0;t<400&&!gs.gameOver;t++){
    const pid=gs.currentPlayerIndex;
    const fests=getValidActions(gs,pid).filter(a=>a.type==='festival');
    if(fests.length && !gs.turnState.mainActionDone){
      legal++;
      const scored = heur.scoreAction
        ? fests.map(f=>heur.scoreAction(gs,f,pid)).filter(Boolean)
        : [];
      const act = await heur.decideAction(gs,pid);
      if(act && act.type==='festival') taken++;
      else {
        const k = act ? (act.endTurn?'endTurn':act.type) : 'null';
        chosenInstead[k]=(chosenInstead[k]||0)+1;
        if (scored.length){
          const best = Math.max(...scored.map(s=>s.score));
          if (best < 0) negScore++;
          // record composition of the best declined festival
          const f = fests[scored.findIndex(s=>s.score===best)] || fests[0];
          const st=gs.islands[f.islandId];
          const pieces={}; 
          for(const p in st.workers) pieces[p]=(pieces[p]||0)+st.workers[p];
          for(const fl of st.pagoda.floors) pieces[fl.playerId]=(pieces[fl.playerId]||0)+1;
          for(const b of gs.bridges){const c=gs.board.connections.find(x=>x.id===b.connectionId);
            if(c&&(c.from===f.islandId||c.to===f.islandId)) pieces[b.ownerId]=(pieces[b.ownerId]||0)+1;}
          const mine=pieces[pid]||0, theirs=Object.entries(pieces).filter(([k])=>+k!==pid).reduce((a,[,v])=>a+v,0);
          compos.push({vp:st.tile.vp,mine,theirs,score:best});
          margins.push(best);
        }
      }
    }
    for(let a=0;a<4&&!gs.gameOver;a++){
      let act; try{act=await heur.decideAction(gs,pid);}catch{break;}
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
}
console.log(`festival legal on ${legal} fresh turns; taken ${taken} (${(100*taken/legal).toFixed(1)}%)\n`);
console.log('when declined, the bot chose instead:', chosenInstead);
console.log(`\ndeclined festivals whose own score was NEGATIVE: ${negScore}/${margins.length}`);
if(margins.length){
  margins.sort((a,b)=>a-b);
  console.log(`declined festival score: min ${margins[0].toFixed(1)}, median ${margins[Math.floor(margins.length/2)].toFixed(1)}, max ${margins[margins.length-1].toFixed(1)}`);
  const avg=k=>(compos.reduce((a,c)=>a+c[k],0)/compos.length).toFixed(2);
  console.log(`\naverage declined festival: island vp ${avg('vp')}, MY pieces ${avg('mine')}, OPPONENT pieces ${avg('theirs')}`);
  const gifting = compos.filter(c=>c.theirs>=c.mine).length;
  console.log(`declines where opponents had >= my pieces: ${gifting}/${compos.length} (${(100*gifting/compos.length).toFixed(0)}%)`);
}
