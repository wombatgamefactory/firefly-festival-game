/** Why are festivals rare? Instrument real bot games and attribute every miss. */
import { createGame, getValidActions, endTurn, buildBridge, buildPagoda,
         holdFestival, move3, completePublicGoal, completePrivateGoal,
         getIslandMajority } from '../../src/engine/game.js';
import { ISLAND_SIZES } from '../../src/engine/rules.js';
import * as heur from '../../src/bots/heuristicBot.js';

const GAMES = Number(process.argv[2] || 30), PLAYERS = Number(process.argv[3] || 3);
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
Math.random = rnd;

const bridgesOn = (gs,id) => gs.bridges.filter(b=>{
  const c = gs.board.connections.find(x=>x.id===b.connectionId);
  return c && (c.from===id||c.to===id);}).length;

/** Which of the 4 requirements (§5.4) blocks this player on this island? */
function blocker(gs, pid, id) {
  const st = gs.islands[id];
  if (st.isStarter) return null;
  if (st.pagoda.sorinCapped) return 'already held';
  const h = st.pagoda.floors.length;
  const min = ISLAND_SIZES[st.tile.size]?.minFestivalHeight ?? 1;
  if (h < min) return `1-height (${h}/${min})`;
  if (bridgesOn(gs,id) < h) return `2-bridges (${bridgesOn(gs,id)}/${h})`;
  if (!(st.workers[pid] > 0)) return '3-no worker';
  if (!getIslandMajority(gs,id).leaders.includes(pid)) return '4-no majority';
  return null;
}

const tally = {}, add=(k,n=1)=>tally[k]=(tally[k]||0)+n;
let turns=0, festivals=0, offeredTurns=0, tookWhenOffered=0, heightAboveBridges=0, pagodaPlacements=0;
const heightHist={}, sizeFest={};

for (let g=0; g<GAMES; g++) {
  const gs = createGame(Array.from({length:PLAYERS},(_,i)=>({name:`P${i}`,isHuman:false,aiDifficulty:'hard'})));
  for (let t=0; t<400 && !gs.gameOver; t++) {
    turns++;
    const pid = gs.currentPlayerIndex;
    const offered = getValidActions(gs,pid).filter(a=>a.type==='festival');
    if (offered.length) offeredTurns++;
    let tookFestival=false;
    for (let a=0; a<4 && !gs.gameOver; a++) {
      let act; try { act = await heur.decideAction(gs,pid); } catch { break; }
      if (!act || act.endTurn || act.type==='endTurn') break;
      try {
        switch(act.type){
          case 'bridge': buildBridge(gs,act.connectionId,[],act.cells); break;
          case 'pagoda': {
            const st=gs.islands[act.islandId]; pagodaPlacements++;
            if (st.pagoda.floors.length+1 > bridgesOn(gs,act.islandId)) heightAboveBridges++;
            buildPagoda(gs,act.islandId); break; }
          case 'festival': holdFestival(gs,act.islandId); festivals++; tookFestival=true;
            sizeFest[gs.islands[act.islandId].tile.size]=(sizeFest[gs.islands[act.islandId].tile.size]||0)+1; break;
          case 'move3': move3(gs,act.movements||[]); break;
          case 'completePublicGoal': completePublicGoal(gs,act.stackIndex); break;
          case 'completePrivateGoal': completePrivateGoal(gs,act.goalIndex,'coins'); break;
          default: a=99;
        }
      } catch { break; }
    }
    if (offered.length && tookFestival) tookWhenOffered++;
    // attribute the blocker on every unsealed island for the player on turn
    for (const id of Object.keys(gs.islands)) {
      const b = blocker(gs,pid,id);
      if (b && b!=='already held') add(b.split(' ')[0]);
    }
    if (!gs.gameOver) endTurn(gs);
  }
  for (const id of Object.keys(gs.islands)) {
    const st=gs.islands[id];
    if (st.isStarter) continue;
    heightHist[st.pagoda.floors.length]=(heightHist[st.pagoda.floors.length]||0)+1;
  }
}

console.log(`${GAMES} games, ${PLAYERS}p, hard bots — ${turns} turns\n`);
console.log(`festivals held           ${festivals}  (${(festivals/GAMES).toFixed(1)} per game, 1 per ${(turns/festivals).toFixed(0)} turns)`);
console.log(`turns a festival was LEGAL ${offeredTurns}  (${(100*offeredTurns/turns).toFixed(1)}% of turns)`);
console.log(`  ...and the bot took it   ${tookWhenOffered}  (${(100*tookWhenOffered/(offeredTurns||1)).toFixed(1)}% of those)`);
console.log(`\nfestivals by island size:`, sizeFest);
console.log(`\npagoda floors placed ${pagodaPlacements}, of which ${heightAboveBridges} (${(100*heightAboveBridges/pagodaPlacements).toFixed(0)}%) pushed height ABOVE the island's bridge count`);
console.log(`\nfinal pagoda height distribution (non-starter islands):`, heightHist);
console.log(`\nblocking requirement, counted per player-turn per island:`);
const tot=Object.values(tally).reduce((a,b)=>a+b,0);
for (const [k,v] of Object.entries(tally).sort((a,b)=>b[1]-a[1]))
  console.log(`  ${k.padEnd(12)} ${String(v).padStart(7)}  ${(100*v/tot).toFixed(1)}%`);
