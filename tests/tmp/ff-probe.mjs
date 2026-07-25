import { createGame, buildPagoda, holdFestival, buildBridge, getValidActions } from '../../src/engine/game.js';

const cfg = [{name:'A',isHuman:true},{name:'B',isHuman:false}];
const gs = createGame(cfg);

// 1. Pagoda on a starter island?
try {
  buildPagoda(gs, 'S1');
  console.log('PAGODA ON STARTER: ALLOWED. floors=', gs.islands.S1.pagoda.floors.length,
              'coins=', gs.players[0].coins, '(started 5)');
} catch (e) { console.log('PAGODA ON STARTER: blocked -', e.message); }

// 2. Festival with zero pagoda floors and zero bridges?
const gs2 = createGame(cfg);
// put a worker on island A via direct state poke
gs2.islands.A.workers[0] = 1;
try {
  holdFestival(gs2, 'A');
  console.log('FESTIVAL w/ 0 floors, 0 bridges: ALLOWED. score=', gs2.players[0].score);
} catch (e) { console.log('FESTIVAL w/ 0 floors: blocked -', e.message); }

// 3. Firefly bonus: workers on the festival island itself
const gs3 = createGame(cfg);
gs3.islands.A.workers[0] = 3;
const before = gs3.players[0].score;
holdFestival(gs3, 'A');
console.log('Festival island vp/piece =', gs3.islands.A.tile.vp, 'size', gs3.islands.A.tile.size);
console.log('score gained =', gs3.players[0].score - before, ' (3 workers x vp; +6 firefly if island workers counted)');

// 4. Second bridge on the same connection offered?
const gs4 = createGame(cfg);
gs4.players[0].coins = 50;
const conn = 'S1-A';
buildBridge(gs4, conn);
const acts = getValidActions(gs4, 0).filter(a => a.type==='bridge' && a.connectionId===conn);
console.log('parallel bridge on same pair offered by getValidActions?', acts.length > 0);
try { buildBridge(gs4, conn); console.log('  ...but buildBridge() directly: ALLOWED, total bridges=', gs4.bridges.length); }
catch(e){ console.log('  buildBridge() directly:', e.message); }
