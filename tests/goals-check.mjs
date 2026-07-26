// Private goal card checks — structure, the hard graph/geometry cards, event flags, dealing.
// Guards the invariant that matters most: NO card may be claimable on a fresh board.
import { PRIVATE_GOALS, dealPrivateGoals } from '../src/engine/rules.js';
import { checkGoalCondition, METRICS } from '../src/engine/goal-conditions.js';
import { createGame } from '../src/engine/game.js';

let fails = 0;
const ok = (l, c, e = '') => { if (!c) { console.log(`FAIL  ${l}${e ? '  — ' + e : ''}`); fails++; } };
const pass = (l) => console.log(`PASS  ${l}`);

// ---------- structural ----------
ok('50 cards', PRIVATE_GOALS.length === 50, `got ${PRIVATE_GOALS.length}`);
ok('unique ids', new Set(PRIVATE_GOALS.map(c => c.id)).size === 50);
ok('all have numeric vp > 0', PRIVATE_GOALS.every(c => typeof c.vp === 'number' && c.vp > 0));
ok('all have title/text/condition', PRIVATE_GOALS.every(c => c.title && c.text && c.condition));
ok('JSON round-trip safe', JSON.stringify(PRIVATE_GOALS).length > 0 &&
   JSON.parse(JSON.stringify(PRIVATE_GOALS)).length === 50);
const badMetric = PRIVATE_GOALS.filter(c =>
  c.condition.metric !== 'unimplemented' && !METRICS.includes(c.condition.metric));
ok('every metric is implemented', badMetric.length === 0,
   badMetric.map(c => `#${c.id} ${c.condition.metric}`).join(', '));
const unimpl = PRIVATE_GOALS.filter(c => c.condition.metric === 'unimplemented');
pass(`structure: 50 cards, ${unimpl.length} marked unimplemented`);

// VP totals vs CSV expectation
const vpSum = PRIVATE_GOALS.reduce((s, c) => s + c.vp, 0);
pass(`VP range ${Math.min(...PRIVATE_GOALS.map(c=>c.vp))}-${Math.max(...PRIVATE_GOALS.map(c=>c.vp))}, total ${vpSum}`);

// ---------- no card is claimable on a fresh board ----------
const fresh = createGame([{name:'A',isHuman:false},{name:'B',isHuman:false}]);
const freeAtStart = PRIVATE_GOALS.filter(c => checkGoalCondition(fresh, 0, c.condition));
ok('no card claimable at game start', freeAtStart.length === 0,
   freeAtStart.map(c => `#${c.id} ${c.title}`).join(', '));
pass('no card is free VP on a fresh board');

// ---------- targeted positive/negative on the hard cards ----------
const card = id => PRIVATE_GOALS.find(c => c.id === id);
const g = () => createGame([{name:'A',isHuman:false},{name:'B',isHuman:false}]);
const link = (st, a, b, owner, cells = [{x:0,y:0}]) => {
  const c = st.board.connections.find(x =>
    (x.from===a&&x.to===b)||(x.from===b&&x.to===a));
  if (!c) return false;
  st.bridges.push({ id:`${a}${b}${st.bridges.length}`, connectionId:c.id, ownerId:owner, cells });
  return true;
};
const test = (id, label, setup) => {
  const st = g();
  const applied = setup(st);
  const got = checkGoalCondition(st, 0, card(id).condition);
  if (applied === false) { console.log(`SKIP  #${id} ${label} — board topology unavailable`); return; }
  ok(`#${id} ${card(id).title} — ${label}`, got === true, 'expected true, got false');
  if (got === true) pass(`#${id} ${card(id).title} — ${label}`);
};

// #1 Corner to Corner: path of own bridges between the two starters
test(1, 'starters joined by own bridges', st => {
  const starters = st.board.islands.filter(i => i.isStarter).map(i => i.id);
  // BFS over board connections for a route, then build our own bridges along it
  const adj = {};
  for (const c of st.board.connections) {
    (adj[c.from] ||= []).push(c.to); (adj[c.to] ||= []).push(c.from);
  }
  const prev = { [starters[0]]: null }; const q = [starters[0]];
  while (q.length) { const n = q.shift(); for (const m of adj[n]||[]) if (!(m in prev)) { prev[m]=n; q.push(m); } }
  if (!(starters[1] in prev)) return false;
  let cur = starters[1];
  while (prev[cur]) { link(st, prev[cur], cur, 0); cur = prev[cur]; }
  return true;
});

// #7 Small Walk: a 3-island loop
test(7, '3-island loop of own bridges', st => {
  for (const a of st.board.islands) for (const b of st.board.islands) for (const c of st.board.islands) {
    if (a.id>=b.id || b.id>=c.id) continue;
    const ab = st.board.connections.find(x=>(x.from===a.id&&x.to===b.id)||(x.from===b.id&&x.to===a.id));
    const bc = st.board.connections.find(x=>(x.from===b.id&&x.to===c.id)||(x.from===c.id&&x.to===b.id));
    const ca = st.board.connections.find(x=>(x.from===c.id&&x.to===a.id)||(x.from===a.id&&x.to===c.id));
    if (ab&&bc&&ca) { link(st,a.id,b.id,0); link(st,b.id,c.id,0); link(st,c.id,a.id,0); return true; }
  }
  return false;
});

// #10 Long Road: bridge of >= 4 cells
test(10, 'bridge of 4 cells', st => {
  const c = st.board.connections[0];
  st.bridges.push({ id:'L', connectionId:c.id, ownerId:0, cells:[{x:1,y:1},{x:2,y:1},{x:3,y:1},{x:4,y:1}] });
});

// #11 Double Bridges: two bridges on one connection
test(11, 'two bridges on one connection', st => {
  const c = st.board.connections[0];
  st.bridges.push({ id:'a', connectionId:c.id, ownerId:0, cells:[{x:1,y:1}] });
  st.bridges.push({ id:'b', connectionId:c.id, ownerId:0, cells:[{x:1,y:2}] });
});

// #14 Efficient Engineer: 3 bridges of length 3+
test(14, '3 bridges of length 3+', st => {
  st.board.connections.slice(0,3).forEach((c,i) =>
    st.bridges.push({ id:'e'+i, connectionId:c.id, ownerId:0, cells:[{x:i,y:1},{x:i,y:2},{x:i,y:3}] }));
});

// #20 Tall Tower: own floor at level 5
test(20, 'own floor at level 5', st => {
  const i = st.board.islands[1].id;
  st.islands[i].pagoda.floors = [{playerId:1},{playerId:1},{playerId:1},{playerId:1},{playerId:0}];
});

// #24 Island Monopoly: 3+ own floors on one island
test(24, '3 own floors on one island', st => {
  const i = st.board.islands[1].id;
  st.islands[i].pagoda.floors = [{playerId:0},{playerId:0},{playerId:0}];
});

// #28 Fishy: ALL of your own fish in the Palace.
// R1 (25 July 2026): the Lucky Fish track is PER PLAYER, so this is the player's
// own `fishPlaced` counter, not a shared 3-slot board track.
// BAL-13: "all" is measured against `player.fishMax`, not a printed 3. Both arms
// are tested — a fixed 3 would pass the first and fail the second.
//
// BAL-17 deleted the fish sacrifice, so nothing in play lowers `fishMax` today
// and the second arm is a hand-built state. It is KEPT deliberately: it is the
// only thing that holds the card to its printed wording ("all of YOUR fish")
// rather than to the count that happens to be right at the moment.
test(28, 'all of your own fish in the Palace', st => {
  st.players[0].fish = 0;
  st.players[0].fishPlaced = 3;
});
test(28, 'a player who owns only 2 fish needs only those 2 in the Palace', st => {
  st.players[0].fishMax = 2;
  st.players[0].fish = 0;
  st.players[0].fishPlaced = 2;
});

// #34 Can I Come?: every player present on a NON-starter island
test(34, 'all players on a non-starter island', st => {
  const i = st.board.islands.find(x => !x.isStarter).id;
  st.islands[i].workers = { 0:1, 1:1 };
});
// negative: starter island must not count
{
  const st = g();
  const s = st.board.islands.find(x => x.isStarter).id;
  st.islands[s].workers = { 0:1, 1:1 };
  ok('#34 negative — starter island excluded', checkGoalCondition(st,0,card(34).condition) === false);
  pass('#34 negative — starter island excluded');
}

// #42 Monopolist: top floor is ours on 3 islands
test(42, 'tallest pagoda on 3 islands', st => {
  st.board.islands.slice(0,3).forEach(i => { st.islands[i.id].pagoda.floors = [{playerId:1},{playerId:0}]; });
});

// #43 Lone Wolf: EXACTLY 1 worker on 4 islands
test(43, 'exactly 1 worker on 4 islands', st => {
  for (const i of Object.values(st.islands)) i.workers = {};
  st.board.islands.slice(0,4).forEach(i => { st.islands[i.id].workers = { 0:1 }; });
});
// negative: 2 workers on one of them breaks "exactly 1"
{
  const st = g();
  for (const i of Object.values(st.islands)) i.workers = {};
  st.board.islands.slice(0,4).forEach((i,n) => { st.islands[i.id].workers = { 0: n===0?2:1 }; });
  ok('#43 negative — 2 workers breaks "exactly 1"', checkGoalCondition(st,0,card(43).condition) === false);
  pass('#43 negative — "exactly 1" is strict');
}

// #45 Homebody: 5+ workers on a STARTER island
test(45, '5 workers on a starter island', st => {
  const s = st.board.islands.find(x => x.isStarter).id;
  st.islands[s].workers = { 0:5 };
});

// ---------- event-flag cards ----------
const eventCards = PRIVATE_GOALS.filter(c => c.condition.metric === 'eventFlag');
pass(`${eventCards.length} event-triggered cards found`);
for (const c of eventCards) {
  const st = g();
  ok(`#${c.id} ${c.title} — false before the event`, checkGoalCondition(st, 0, c.condition) === false);
  const flags = st.players[0].eventFlags;
  ok(`#${c.id} flag "${c.condition.flag}" exists on eventFlags`, c.condition.flag in flags,
     `contract mismatch: engine has [${Object.keys(flags).join(', ')}]`);
  // set it and re-check
  const cur = flags[c.condition.flag];
  flags[c.condition.flag] = typeof cur === 'number' ? (c.condition.value || 1) : true;
  ok(`#${c.id} ${c.title} — true after the event`, checkGoalCondition(st, 0, c.condition) === true);
}
pass('event-flag cards: all false before, all true after, all keys match the engine contract');

// ---------- dealing ----------
for (let n = 2; n <= 6; n++) {
  const d = dealPrivateGoals(n);
  ok(`deal ${n}p — every player gets 2 real cards`,
     d.playerGoals.length === n && d.playerGoals.every(h => h.length === 2 && h.every(c => c && c.condition)));
  ok(`deal ${n}p — leftovers available for PG water tiles`, d.remaining.length > 0);
}
pass('dealPrivateGoals works for 2-6 players with a non-empty draw deck');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
