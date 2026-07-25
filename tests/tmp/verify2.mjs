import { createGame, buildBridge, getValidActions, completePublicGoal,
         takeCrowGoal, completePrivateGoal } from '../../src/engine/game.js';

const cfg=[{name:'A',isHuman:true},{name:'B',isHuman:false}];

// --- B10b: is getValidActions right once mainActionDone is cleared? ---
const g=createGame(cfg); g.players[0].coins=99;
buildBridge(g,'S1-A');
const withFlag = getValidActions(g,0).filter(a=>a.type==='bridge'&&a.connectionId==='S1-A').length;
g.turnState.mainActionDone=false;
const noFlag  = getValidActions(g,0).filter(a=>a.type==='bridge'&&a.connectionId==='S1-A').length;
buildBridge(g,'S1-A'); g.turnState.mainActionDone=false;
const at2 = getValidActions(g,0).filter(a=>a.type==='bridge'&&a.connectionId==='S1-A').length;
buildBridge(g,'S1-A'); g.turnState.mainActionDone=false;
const at3 = getValidActions(g,0).filter(a=>a.type==='bridge'&&a.connectionId==='S1-A').length;
console.log(`B10b: after 1 bridge -> offered with mainActionDone set? ${withFlag>0} | cleared? ${noFlag>0}`);
console.log(`B10b: offered at 2 bridges? ${at2>0} | at 3 bridges (must be false)? ${at3>0}`);
try { buildBridge(g,'S1-A'); console.log('  4th bridge: ALLOWED  <-- BUG'); }
catch(e){ console.log('  4th bridge rejected:', e.message); }

// --- R4/R7b: does the side-action gate explain it? ---
const g2=createGame(cfg);
console.log('\nside-action gate:');
g2.turnState.sideActionDone=true;
try { takeCrowGoal(g2,'coins3'); console.log('  crow while side action spent: ALLOWED <-- gate missing'); }
catch(e){ console.log('  crow while side action spent: rejected -', e.message); }
g2.turnState.sideActionDone=false; g2.players[0].score=10;
takeCrowGoal(g2,'recruit2');
console.log('  crow recruit2 -> pendingStartIslandRecruit =', g2.turnState.pendingStartIslandRecruit,
            '| pendingRecruit (old name, must be undefined) =', g2.turnState.pendingRecruit);
