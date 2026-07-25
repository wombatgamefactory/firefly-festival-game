import { createGame, getValidActions, endTurn, buildBridge, buildPagoda, holdFestival,
         move3, completePublicGoal, completePrivateGoal } from '../../src/engine/game.js';
import * as heur from '../../src/bots/heuristicBot.js';
let seed=999; Math.random=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;

let legal=0,taken=0; const beatenBy={}, fScores=[], gaps=[]; const comp=[];
for(let g=0;g<40;g++){
  const gs=createGame(Array.from({length:3},(_,i)=>({name:`P${i}`,isHuman:false,aiDifficulty:'hard'})));
  for(let t=0;t<400&&!gs.gameOver;t++){
    const pid=gs.currentPlayerIndex;
    if(!gs.turnState.mainActionDone){
      const all=getValidActions(gs,pid);
      const fests=all.filter(a=>a.type==='festival');
      if(fests.length){
        legal++;
        const fs=fests.map(f=>heur.scoreAction(gs,f,pid)).filter(Boolean);
        const others=all.filter(a=>a.type!=='festival'&&!a.endTurn&&a.type!=='endTurn')
                        .map(a=>heur.scoreAction(gs,a,pid)).filter(Boolean);
        if(fs.length){
          const bf=fs.reduce((a,b)=>a.score>b.score?a:b);
          const bo=others.length?others.reduce((a,b)=>a.score>b.score?a:b):null;
          fScores.push(bf.score);
          if(bo&&bo.score>bf.score){
            beatenBy[bo.action.type]=(beatenBy[bo.action.type]||0)+1;
            gaps.push(bo.score-bf.score);
            const st=gs.islands[bf.action.islandId];
            const pieces={};
            for(const p in st.workers)pieces[p]=(pieces[p]||0)+st.workers[p];
            for(const fl of st.pagoda.floors)pieces[fl.playerId]=(pieces[fl.playerId]||0)+1;
            for(const b of gs.bridges){const c=gs.board.connections.find(x=>x.id===b.connectionId);
              if(c&&(c.from===bf.action.islandId||c.to===bf.action.islandId))pieces[b.ownerId]=(pieces[b.ownerId]||0)+1;}
            const mine=pieces[pid]||0,theirs=Object.entries(pieces).filter(([k])=>+k!==pid).reduce((a,[,v])=>a+v,0);
            comp.push({vp:st.tile.vp,mine,theirs,fs:bf.score});
          } else taken++;
        }
      }
    }
    for(let a=0;a<4&&!gs.gameOver;a++){
      let act;try{act=await heur.decideAction(gs,pid);}catch{break;}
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
const med=a=>{a=[...a].sort((x,y)=>x-y);return a[Math.floor(a.length/2)];};
console.log(`festival legal & best-scoring on ${taken}/${legal} turns (${(100*taken/legal).toFixed(1)}%)\n`);
console.log('when out-scored, the winner was:', beatenBy);
console.log(`\nbest festival score: min ${Math.min(...fScores).toFixed(1)}, median ${med(fScores).toFixed(1)}, max ${Math.max(...fScores).toFixed(1)}`);
console.log(`negative-scoring festivals: ${fScores.filter(s=>s<0).length}/${fScores.length} (${(100*fScores.filter(s=>s<0).length/fScores.length).toFixed(0)}%)`);
console.log(`losing margin: median ${med(gaps).toFixed(1)}, max ${Math.max(...gaps).toFixed(1)}`);
const avg=k=>(comp.reduce((a,c)=>a+c[k],0)/comp.length).toFixed(2);
console.log(`\naverage PASSED-OVER festival: island vp ${avg('vp')}, my pieces ${avg('mine')}, opponent pieces ${avg('theirs')}, score ${avg('fs')}`);
console.log(`  ...of which opponents held >= my pieces: ${comp.filter(c=>c.theirs>=c.mine).length}/${comp.length}`);
