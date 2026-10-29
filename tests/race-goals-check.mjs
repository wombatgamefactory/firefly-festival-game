// Race goal mode checks — the 12 cards, setup, payouts, the claim flow, the
// worker invariant, the end-game trap, the race-mode private deck, and a full
// headless race game. Classic mode is checked only where race mode could have
// leaked into it.
//
//   node tests/race-goals-check.mjs
import {
  GOAL_MODES, RACE_GOALS, RACE_GOAL_CATEGORIES, RACE_GOALS_DEALT,
  getRaceGoalPayouts, dealRaceGoals, PRIVATE_GOALS, dealPrivateGoals,
  getPrivateGoalDeck, RACE_MODE_EXCLUDED_PRIVATE_GOAL_IDS,
} from '../src/engine/rules.js';
import { checkGoalCondition, describeProgress, METRICS } from '../src/engine/goal-conditions.js';
import {
  createGame, claimRaceGoal, completePublicGoal, getValidActions, checkEndGame,
  endTurn, isRaceMode, getRaceGoalClaimBlock,
} from '../src/engine/game.js';
import { createStatsCollector } from '../src/engine/statsCollector.js';

let fails = 0;
let passes = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { passes++; console.log(`PASS  ${label}`); }
  else { fails++; console.log(`FAIL  ${label}${extra ? '  - ' + extra : ''}`); }
};
const throws = (label, fn, pattern) => {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  ok(label, err && (!pattern || pattern.test(err.message)),
     err ? `threw "${err.message}"` : 'did not throw');
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const configs = n => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isHuman: false }));
const race = (n = 2, seed = 1, extra = {}) =>
  createGame(configs(n), null, { goalMode: 'race', rng: mulberry32(seed), ...extra });
const card = slug => RACE_GOALS.find(c => c.slug === slug);
const holds = (st, slug, pid = 0) => checkGoalCondition(st, pid, card(slug).condition);

/** A blank board: no workers, floors or bridges; every island Small unless set. */
function blank(st) {
  for (const island of Object.values(st.islands)) {
    island.workers = {};
    island.pagoda.floors = [];
  }
  st.bridges = [];
  return st;
}
const nonStarters = st => Object.values(st.islands).filter(i => !i.isStarter);
const setSizes = (st, size) => { for (const i of nonStarters(st)) i.tile.size = size; };
const conn = (st, a, b) => st.board.connections.find(c =>
  (c.from === a && c.to === b) || (c.from === b && c.to === a));
const touching = (st, id) => st.board.connections.filter(c => c.from === id || c.to === id);
const bridge = (st, connection, owner = 0, cells = 1) => {
  st.bridges.push({
    id: `t${st.bridges.length}`, connectionId: connection.id, ownerId: owner,
    cells: Array.from({ length: cells }, (_, k) => ({ x: k, y: 0 })),
  });
};
const floors = (st, id, owners) => { st.islands[id].pagoda.floors = owners.map(p => ({ playerId: p })); };
/** A simple path of `len` distinct islands through board connections. */
function findPath(st, len) {
  const adj = {};
  for (const c of st.board.connections) {
    (adj[c.from] ||= []).push(c.to); (adj[c.to] ||= []).push(c.from);
  }
  const walk = path => {
    if (path.length === len) return path;
    for (const next of adj[path[path.length - 1]] || []) {
      if (path.includes(next)) continue;
      const found = walk([...path, next]);
      if (found) return found;
    }
    return null;
  };
  for (const start of Object.keys(adj)) {
    const found = walk([start]);
    if (found) return found;
  }
  return null;
}
const ownedWorkers = (st, p) =>
  Object.values(st.islands).reduce((s, i) => s + (i.workers[p.id] || 0), 0)
  + p.workersInPersonalSupply + (p.workersOnGoals || 0);

// ===========================================================================
// 1. The deck
// ===========================================================================

ok('12 race goal cards', RACE_GOALS.length === 12, `got ${RACE_GOALS.length}`);
ok('4 cards in each category', RACE_GOAL_CATEGORIES.every(cat =>
  RACE_GOALS.filter(c => c.category === cat).length === 4));
ok('unique ids and slugs', new Set(RACE_GOALS.map(c => c.id)).size === 12
   && new Set(RACE_GOALS.map(c => c.slug)).size === 12);
ok('every card has the full shape', RACE_GOALS.every(c =>
  c.id && c.slug && c.name && c.category && c.text && c.condition
  && typeof c.canBeLost === 'boolean' && c.image === `goal_race_${c.slug}.png`));
ok('canBeLost is true exactly for the 4 worker cards', RACE_GOALS.every(c =>
  c.canBeLost === (c.category === 'worker')));
ok('every condition metric is implemented', RACE_GOALS.every(c => METRICS.includes(c.condition.metric)),
   RACE_GOALS.filter(c => !METRICS.includes(c.condition.metric)).map(c => c.condition.metric).join(', '));
ok('conditions are plain JSON', JSON.stringify(JSON.parse(JSON.stringify(RACE_GOALS))) === JSON.stringify(RACE_GOALS));
ok('no em-dashes in player-facing text', RACE_GOALS.every(c => !/[—–]/.test(c.text + c.name)));

// ===========================================================================
// 2. Each condition, true and false on constructed states
// ===========================================================================

// Seven Floors - own floors on the board, summed across islands
{
  const st = blank(race(2));
  const [a, b] = nonStarters(st);
  floors(st, a.id, [0, 0, 0, 0]); floors(st, b.id, [1, 0, 0]);
  ok('Seven Floors - false at 7 floors when 1 is an opponent\'s (6 own)', !holds(st, 'seven_floors'));
  floors(st, b.id, [0, 0, 0]);
  ok('Seven Floors - true at 7 own floors over 2 islands', holds(st, 'seven_floors'));
}
// Empire - floors on 5 islands
{
  const st = blank(race(2));
  nonStarters(st).slice(0, 4).forEach(i => floors(st, i.id, [0]));
  ok('Empire - false on 4 islands', !holds(st, 'empire'));
  floors(st, nonStarters(st)[4].id, [1, 0]);
  ok('Empire - true on 5 islands', holds(st, 'empire'));
}
// Three Shrines - floors on Small, Medium and Large
{
  const st = blank(race(2));
  setSizes(st, 'small');
  const [a, b, c] = nonStarters(st);
  b.tile.size = 'medium'; c.tile.size = 'large';
  floors(st, a.id, [0]); floors(st, b.id, [0]); floors(st, c.id, [1]);
  ok('Three Shrines - false with only Small and Medium', !holds(st, 'three_shrines'));
  floors(st, c.id, [1, 0]);
  ok('Three Shrines - true with all three sizes', holds(st, 'three_shrines'));
}
// Sister Pagodas - level 4+ on 2 islands
{
  const st = blank(race(2));
  const [a, b] = nonStarters(st);
  floors(st, a.id, [1, 1, 1, 0]); floors(st, b.id, [0, 0, 0]);
  ok('Sister Pagodas - false with level 4 and level 3', !holds(st, 'sister_pagodas'));
  floors(st, b.id, [1, 1, 1, 1, 0]);
  ok('Sister Pagodas - true with level 4 and level 5', holds(st, 'sister_pagodas'));
}
// Bridge Master - bridge COUNT, not pieces
{
  const st = blank(race(2));
  st.board.connections.slice(0, 7).forEach(c => bridge(st, c, 0, 3));
  bridge(st, st.board.connections[8], 1);
  ok('Bridge Master - false with 7 own bridges (21 pieces) plus an opponent\'s', !holds(st, 'bridge_master'));
  bridge(st, st.board.connections[9], 0, 1);
  ok('Bridge Master - true with 8 own bridges', holds(st, 'bridge_master'));
}
// Crossroads - 3 islands with 3+ own bridges each
{
  const st = blank(race(4));
  const c1 = st.board.connections[0];
  for (let k = 0; k < 3; k++) bridge(st, c1);           // c1.from and c1.to each 3
  ok('Crossroads - false with 2 qualifying islands', !holds(st, 'crossroads'));
  const c2 = st.board.connections.find(c =>
    ![c1.from, c1.to].includes(c.from) && ![c1.from, c1.to].includes(c.to));
  for (let k = 0; k < 2; k++) bridge(st, c2);
  ok('Crossroads - false at 2 bridges on the third island', !holds(st, 'crossroads'));
  bridge(st, c2);
  ok('Crossroads - true with 4 qualifying islands', holds(st, 'crossroads'));
}
// Pagoda Road - 4 islands with own floors joined by own bridges
{
  const st = blank(race(4));
  const path = findPath(st, 4);
  path.forEach(id => floors(st, id, [0]));
  bridge(st, conn(st, path[0], path[1]));
  bridge(st, conn(st, path[2], path[3]));
  ok('Pagoda Road - false when the 4 are in two separate pairs', !holds(st, 'pagoda_road'));
  bridge(st, conn(st, path[1], path[2]), 1);
  ok('Pagoda Road - false when an opponent\'s bridge joins them', !holds(st, 'pagoda_road'));
  bridge(st, conn(st, path[1], path[2]), 0);
  ok('Pagoda Road - true when own bridges join all 4', holds(st, 'pagoda_road'));
}
// Grand Landings - own bridges touching 3 Large islands (islandFilter + onIslands)
{
  const st = blank(race(4));
  setSizes(st, 'small');
  const larges = nonStarters(st).slice(0, 3);
  larges.forEach(i => { i.tile.size = 'large'; });
  bridge(st, touching(st, larges[0].id)[0]);
  bridge(st, touching(st, larges[1].id)[0]);
  // plenty of bridges elsewhere, on small islands only
  for (const c of st.board.connections) {
    if (![c.from, c.to].includes(larges[2].id)) bridge(st, c);
  }
  const p = describeProgress(st, 0, card('grand_landings').condition);
  ok('Grand Landings - false with bridges on 2 Large and many Small', !p.met && p.islandsMeeting === 2,
     JSON.stringify(p));
  bridge(st, touching(st, larges[2].id)[0]);
  ok('Grand Landings - true with bridges on 3 Large', holds(st, 'grand_landings'));
}
// Wanderers - workers on 6 non-starter islands (starters excluded)
{
  const st = blank(race(4));
  nonStarters(st).slice(0, 5).forEach(i => { i.workers[0] = 1; });
  Object.values(st.islands).filter(i => i.isStarter).forEach(i => { i.workers[0] = 2; });
  ok('Wanderers - false with 5 non-starter islands plus the starters', !holds(st, 'wanderers'));
  nonStarters(st)[5].workers[0] = 1;
  ok('Wanderers - true with 6 non-starter islands', holds(st, 'wanderers'));
}
// Great Gathering - 10 own workers on islands; supply and goal cards don't count
{
  const st = blank(race(2));
  nonStarters(st).slice(0, 3).forEach(i => { i.workers[0] = 3; });   // 9
  st.players[0].workersOnGoals = 2;
  st.players[0].workersInPersonalSupply = 1;
  nonStarters(st)[4].workers[1] = 5;
  ok('Great Gathering - false at 9 on islands (+2 on goals, +1 supply)', !holds(st, 'great_gathering'));
  nonStarters(st)[3].workers[0] = 1;
  ok('Great Gathering - true at 10 on islands', holds(st, 'great_gathering'));
}
// Shrine Keepers - 4 islands each with own worker AND own floor
{
  const st = blank(race(4));
  const isl = nonStarters(st).slice(0, 5);
  isl.slice(0, 3).forEach(i => { i.workers[0] = 1; floors(st, i.id, [0]); });
  isl[3].workers[0] = 1; floors(st, isl[3].id, [1]);          // worker but opponent's floor
  floors(st, isl[4].id, [0]);                                  // own floor but no worker
  ok('Shrine Keepers - false with 3 (worker-only and floor-only islands do not count)',
     !holds(st, 'shrine_keepers'));
  floors(st, isl[3].id, [1, 0]);
  ok('Shrine Keepers - true with 4', holds(st, 'shrine_keepers'));
}
// Grand Tour - workers on 3 Large islands
{
  const st = blank(race(4));
  setSizes(st, 'small');
  const [a, b, c] = nonStarters(st);
  a.tile.size = 'large'; b.tile.size = 'large'; c.tile.size = 'medium';
  a.workers[0] = 1; b.workers[0] = 1; c.workers[0] = 4;
  ok('Grand Tour - false with 2 Large and 1 Medium', !holds(st, 'grand_tour'));
  c.tile.size = 'large';
  ok('Grand Tour - true with 3 Large', holds(st, 'grand_tour'));
}

// ===========================================================================
// 3. Setup
// ===========================================================================

{
  const seen = new Set();
  let allGood = true;
  let detail = '';
  for (let n = 2; n <= 6; n++) {
    for (let seed = 1; seed <= 40; seed++) {
      const st = race(n, seed);
      const cats = new Set(st.raceGoals.map(c => c.category));
      const good = st.goalMode === 'race' && isRaceMode(st)
        && st.raceGoals.length === RACE_GOALS_DEALT
        && RACE_GOAL_CATEGORIES.every(c => cats.has(c))
        && new Set(st.raceGoals.map(c => c.id)).size === 4
        && st.raceGoals.every(c => Array.isArray(c.claims) && c.claims.length === 0)
        && Array.isArray(st.publicGoalStacks) && st.publicGoalStacks.length === 0;
      if (!good && allGood) { allGood = false; detail = `${n}p seed ${seed}`; }
      st.raceGoals.forEach(c => seen.add(c.id));
    }
  }
  ok('setup deals 4 distinct cards, one per category, claims [], no stacks (2-6p x 40 seeds)', allGood, detail);
  ok('every one of the 12 cards gets dealt somewhere across 200 setups', seen.size === 12, `saw ${seen.size}`);

  const ids = s => race(4, s).raceGoals.map(c => c.id).join(',');
  ok('seeded setup is repeatable', ids(77) === ids(77) && ids(5) === ids(5));
  const direct = s => dealRaceGoals(mulberry32(s)).map(c => c.id).join(',');
  ok('dealRaceGoals(rng) is repeatable and varies by seed',
     direct(3) === direct(3) && new Set([1, 2, 3, 4, 5, 6, 7, 8].map(direct)).size > 1);

  const a = dealRaceGoals(mulberry32(9));
  a[0].claims.push({ playerId: 0, vp: 12, space: 0 });
  a[0].condition.value = 999;
  const b = dealRaceGoals(mulberry32(9));
  ok('dealt cards are fresh copies (mutating one leaks nowhere)',
     b[0].claims.length === 0 && b[0].condition.value === RACE_GOALS.find(c => c.id === b[0].id).condition.value);

  const classic = createGame(configs(3));
  ok('classic is the default: goalMode classic, 4 stacks, raceGoals []',
     classic.goalMode === 'classic' && !isRaceMode(classic)
     && classic.publicGoalStacks.length === 4 && classic.raceGoals.length === 0);
  ok('explicit classic matches the default shape',
     createGame(configs(2), null, { goalMode: GOAL_MODES.CLASSIC }).publicGoalStacks.length === 4);
  throws('an unknown goalMode is refused', () => createGame(configs(2), null, { goalMode: 'relay' }), /goalMode/);
  ok('workersOnGoals initialised to 0 for every player (both modes)',
     classic.players.every(p => p.workersOnGoals === 0) && race(5).players.every(p => p.workersOnGoals === 0));
}

// ===========================================================================
// 4. Payouts
// ===========================================================================

ok('2 players: [12, 8] - no third space', JSON.stringify(getRaceGoalPayouts(2)) === '[12,8]');
ok('3-6 players: [12, 8, 4]', [3, 4, 5, 6].every(n => JSON.stringify(getRaceGoalPayouts(n)) === '[12,8,4]'));
{
  const p = getRaceGoalPayouts(3); p[0] = 0;
  ok('getRaceGoalPayouts returns a copy', getRaceGoalPayouts(3)[0] === 12);
}

// ===========================================================================
// 5. Claim flow
// ===========================================================================

const dealt = slug => ({ ...card(slug), condition: { ...card(slug).condition }, claims: [] });

/** A race game where every player meets Great Gathering (10 on islands, 12 owned). */
function gatheringGame(n, seed = 1) {
  const st = race(n, seed, { stats: createStatsCollector() });
  blank(st);
  st.raceGoals = [dealt('great_gathering'), dealt('seven_floors'), dealt('wanderers'), dealt('grand_tour')];
  const isl = nonStarters(st);
  st.players.forEach((p, k) => {
    isl[k].workers[p.id] = 6; isl[k + 1].workers[p.id] = (isl[k + 1].workers[p.id] || 0) + 4;
    p.workersInPersonalSupply = 2; p.workersOnGoals = 0;
  });
  return st;
}

{
  const st = gatheringGame(3);
  const p0 = st.players[0];
  const acts = getValidActions(st, 0).filter(a => a.type === 'claimRaceGoal');
  ok('getValidActions offers exactly the met card, from supply',
     acts.length === 1 && acts[0].goalIndex === 0 && acts[0].fromIslandId === null && acts[0].description,
     JSON.stringify(acts));
  ok('race mode offers no completePublicGoal', !getValidActions(st, 0).some(a => a.type === 'completePublicGoal'));
  ok('getRaceGoalClaimBlock: null when claimable, a reason when not',
     getRaceGoalClaimBlock(st, 0, 0) === null && /not met/.test(getRaceGoalClaimBlock(st, 0, 1)));

  const claim = claimRaceGoal(st, 0);
  ok('first claim scores 12 VP immediately', p0.score === 12, `score ${p0.score}`);
  ok('claim recorded on space 0', JSON.stringify(st.raceGoals[0].claims) === '[{"playerId":0,"vp":12,"space":0}]'
     && claim.space === 0 && claim.vp === 12);
  ok('worker paid from supply onto the goal', p0.workersInPersonalSupply === 1 && p0.workersOnGoals === 1);
  ok('side action spent', st.turnState.sideActionDone === true);
  ok('no claimRaceGoal offered once the side action is spent',
     !getValidActions(st, 0).some(a => a.type === 'claimRaceGoal'));

  // A second claim in the same turn - make another card claimable first
  st.raceGoals[2] = dealt('great_gathering');
  const before = JSON.stringify(st);
  throws('second claim in the same turn refused', () => claimRaceGoal(st, 2), /Side action already used/);
  ok('refused second claim changed nothing', JSON.stringify(st) === before);

  st.turnState.sideActionDone = false;
  throws('repeat claim of the same card refused', () => claimRaceGoal(st, 0), /already claimed/);
  throws('bad index refused', () => claimRaceGoal(st, 9), /Invalid race goal index/);
  throws('condition not met refused', () => claimRaceGoal(st, 1), /not met/);
  ok('refusals left supply and score alone', p0.workersInPersonalSupply === 1 && p0.score === 12);

  endTurn(st);
  claimRaceGoal(st, 0);
  endTurn(st);
  claimRaceGoal(st, 0);
  ok('second and third claimants take 8 and 4',
     st.players[1].score === 8 && st.players[2].score === 4
     && st.raceGoals[0].claims.map(c => `${c.playerId}:${c.vp}:${c.space}`).join(',') === '0:12:0,1:8:1,2:4:2');
  ok('worker invariant holds after claims (3p)', st.players.every(p => ownedWorkers(st, p) === 12),
     st.players.map(p => ownedWorkers(st, p)).join(','));
  ok('publicGoalsClaimed counter bumped by race claims', st.players.every(p => p.eventFlags.publicGoalsClaimed >= 1));
  ok('race mode never fires the public-goal end trigger after claims', !st.endGameTriggered);
}

// Stats: the VP lands in the raceGoal bucket
{
  const stats = createStatsCollector();
  const st = race(2, 3, { stats });
  blank(st);
  st.raceGoals = [dealt('great_gathering'), dealt('empire'), dealt('wanderers'), dealt('grand_tour')];
  nonStarters(st)[0].workers[0] = 10;
  st.players[0].workersInPersonalSupply = 2;
  claimRaceGoal(st, 0);
  ok('stats collector records the claim under raceGoal', stats.vpFor(0).raceGoal === 12,
     JSON.stringify(stats.vpFor(0)));
}

// No free space: 2 players fill a card; 4 players, three earlier claimants
{
  const st = gatheringGame(2);
  claimRaceGoal(st, 0); endTurn(st); claimRaceGoal(st, 0);
  ok('2p: second claimant takes 8 and the card is full (no 4 VP space)', st.players[1].score === 8
     && st.raceGoals[0].claims.length === getRaceGoalPayouts(2).length);
  const st4 = gatheringGame(4);
  st4.raceGoals[0].claims = [1, 2, 3].map((pid, space) => ({ playerId: pid, vp: [12, 8, 4][space], space }));
  throws('4p: no free space after three claims', () => claimRaceGoal(st4, 0), /no free space/);
  ok('4p: full card not offered', !getValidActions(st4, 0).some(a => a.type === 'claimRaceGoal'));
}

// Empty supply: an island worker is required and used
{
  const st = gatheringGame(2);
  const p0 = st.players[0];
  const isl = nonStarters(st);
  isl[2].workers[0] = 2; p0.workersInPersonalSupply = 0;     // 12 on board
  const acts = getValidActions(st, 0).filter(a => a.type === 'claimRaceGoal');
  const withWorkers = Object.values(st.islands).filter(i => (i.workers[0] || 0) > 0).map(i => i.id).sort();
  ok('empty supply: one claim action per island with a worker',
     JSON.stringify(acts.map(a => a.fromIslandId).sort()) === JSON.stringify(withWorkers), JSON.stringify(acts));
  const before = JSON.stringify(st);
  throws('empty supply: claim without an island refused', () => claimRaceGoal(st, 0), /supply is empty/);
  const emptyIsland = Object.values(st.islands).find(i => !(i.workers[0] > 0)).id;
  throws('empty supply: island without own worker refused', () => claimRaceGoal(st, 0, emptyIsland), /no worker/);
  throws('empty supply: unknown island refused', () => claimRaceGoal(st, 0, 'ZZ'), /Unknown island/);
  ok('empty-supply refusals changed nothing', JSON.stringify(st) === before);
  claimRaceGoal(st, 0, isl[2].id);
  ok('empty supply: worker taken from the chosen island',
     isl[2].workers[0] === 1 && p0.workersInPersonalSupply === 0 && p0.workersOnGoals === 1 && p0.score === 12);
  ok('worker invariant holds after an island-paid claim', ownedWorkers(st, p0) === 12);
}

// Supply present: fromIslandId is ignored
{
  const st = gatheringGame(2);
  const isl = nonStarters(st);
  const was = isl[0].workers[0];
  claimRaceGoal(st, 0, isl[0].id);
  ok('with supply, fromIslandId is ignored and the supply pays',
     isl[0].workers[0] === was && st.players[0].workersInPersonalSupply === 1);
}

// Condition checked BEFORE the worker is removed
{
  const st = gatheringGame(2);
  const p0 = st.players[0];
  const isl = nonStarters(st);
  // exactly 10 on islands, supply 0, 2 already on goals elsewhere
  p0.workersInPersonalSupply = 0; p0.workersOnGoals = 2;
  claimRaceGoal(st, 0, isl[0].id);
  ok('at exactly 10, paying from an island is allowed (9 left afterwards)',
     p0.score === 12 && !holds(st, 'great_gathering'));

  const st2 = gatheringGame(2);
  const q = st2.players[0];
  const isl2 = nonStarters(st2);
  isl2[0].workers[0] = 5; q.workersInPersonalSupply = 0; q.workersOnGoals = 3;   // 9 on islands
  throws('below threshold: refused as not met', () => claimRaceGoal(st2, 0, isl2[0].id), /not met/);
  ok('below threshold: no worker removed', isl2[0].workers[0] === 5 && q.workersOnGoals === 3);
}

// Wrong mode
{
  const st = gatheringGame(2);
  throws('completePublicGoal refused in race mode', () => completePublicGoal(st, 0), /race goals/);
  const classic = createGame(configs(2));
  throws('claimRaceGoal refused in classic mode', () => claimRaceGoal(classic, 0), /race mode only/);
  ok('classic getValidActions never offers claimRaceGoal',
     !getValidActions(classic, 0).some(a => a.type === 'claimRaceGoal'));
}

// Undo-style JSON round trip keeps a race state playable
{
  const st = JSON.parse(JSON.stringify(gatheringGame(3)));
  claimRaceGoal(st, 0);
  ok('race state survives a JSON round trip and still claims', st.players[0].score === 12);
}

// ===========================================================================
// 6. Fresh boards and the end-game trap
// ===========================================================================

{
  let free = [];
  for (let n = 2; n <= 6; n++) {
    for (let seed = 1; seed <= 25; seed++) {
      const st = race(n, seed);
      for (const p of st.players) {
        for (const c of RACE_GOALS) {
          if (checkGoalCondition(st, p.id, c.condition)) free.push(`${n}p s${seed} P${p.id} ${c.slug}`);
        }
        if (getValidActions(st, p.id).some(a => a.type === 'claimRaceGoal')) free.push(`${n}p s${seed} P${p.id} offered`);
      }
    }
  }
  ok('no race goal is claimable on a fresh board at 2, 3, 4, 5 and 6 players', free.length === 0,
     free.slice(0, 5).join('; '));
}

{
  const st = race(4);
  checkEndGame(st);
  ok('fresh race game: checkEndGame does not fire', !st.endGameTriggered && !st.gameOver);
  const pays = getRaceGoalPayouts(4);
  st.raceGoals.forEach(c => { c.claims = pays.map((vp, space) => ({ playerId: space + 1, vp, space })); });
  checkEndGame(st);
  ok('every race card full: still no end trigger', !st.endGameTriggered);
  const classic = createGame(configs(2));
  classic.publicGoalStacks.forEach(s => { s.cards = []; });
  checkEndGame(classic);
  ok('classic: emptied stacks still fire the goals trigger', classic.endGameTriggered && classic.gameOverReason === 'goals');
}

// ===========================================================================
// 7. Private deck
// ===========================================================================

{
  const raceDeck = getPrivateGoalDeck('race');
  const ids = raceDeck.map(c => c.id);
  ok('race private deck excludes 22, 23 and 46', RACE_MODE_EXCLUDED_PRIVATE_GOAL_IDS.every(id => !ids.includes(id))
     && raceDeck.length === 47, `length ${raceDeck.length}`);
  const r33 = raceDeck.find(c => c.id === 33);
  ok('race #33 is reworded: 8 VP, top space of 2 public goals',
     r33 && r33.vp === 8 && r33.text === 'Have your worker on the top space of 2 public goals'
     && r33.condition.metric === 'raceGoalTopSpaces' && r33.condition.value === 2);
  ok('PRIVATE_GOALS itself is untouched', PRIVATE_GOALS.length === 50
     && PRIVATE_GOALS.find(c => c.id === 33).condition.flag === 'publicGoalsClaimed');

  let raceGameOk = true;
  for (let n = 2; n <= 6; n++) {
    const st = race(n, n);
    const all = [...st.players.flatMap(p => p.privateGoals), ...st.availablePrivateGoals];
    const allIds = all.map(c => c.id);
    if (all.length !== 47 || RACE_MODE_EXCLUDED_PRIVATE_GOAL_IDS.some(id => allIds.includes(id))
        || all.find(c => c.id === 33).condition.metric !== 'raceGoalTopSpaces') raceGameOk = false;
  }
  ok('race games deal and draw (PG deck) from the filtered deck at 2-6 players', raceGameOk);

  let classicOk = true;
  for (let n = 2; n <= 6; n++) {
    const st = createGame(configs(n));
    const all = [...st.players.flatMap(p => p.privateGoals), ...st.availablePrivateGoals];
    if (all.length !== 50 || all.find(c => c.id === 33).condition.flag !== 'publicGoalsClaimed') classicOk = false;
  }
  ok('classic games deal the original 50-card deck', classicOk);

  // Classic dealing order is exactly the old Fisher-Yates over PRIVATE_GOALS
  const reference = (n, rng) => {
    const copy = [...PRIVATE_GOALS];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.map(c => c.id).join(',');
  };
  const got = dealPrivateGoals(4, mulberry32(42));
  const order = [...got.playerGoals.flat(), ...got.remaining].map(c => c.id).join(',');
  ok('classic dealPrivateGoals order is unchanged', order === reference(4, mulberry32(42)));

  // The race #33 metric
  const st = race(3);
  st.raceGoals[0].claims = [{ playerId: 0, vp: 12, space: 0 }];
  st.raceGoals[1].claims = [{ playerId: 1, vp: 12, space: 0 }, { playerId: 0, vp: 8, space: 1 }];
  ok('race #33 - false with one top space and one second space', !checkGoalCondition(st, 0, r33.condition));
  st.raceGoals[2].claims = [{ playerId: 0, vp: 12, space: 0 }];
  ok('race #33 - true with two top spaces', checkGoalCondition(st, 0, r33.condition));
  ok('race #33 - reads 0 in classic', !checkGoalCondition(createGame(configs(2)), 0, r33.condition));
}

// ===========================================================================
// 8. Full headless race games (bots do not claim race goals yet - fine)
// ===========================================================================

let driver = null;
try {
  driver = await import('./sim/driver.mjs');
} catch {
  console.log('SKIP  headless race games - tests/sim/ is not in this working copy');
}
if (driver) {
  const bot = await import('../src/bots/heuristicBot.js');
  const raceCreate = (c, b, o = {}) => createGame(c, b, { ...o, goalMode: 'race' });
  for (const players of [2, 4]) {
    for (const seed of [11, 12, 13]) {
      const r = await driver.playGame({
        players, bots: Array.from({ length: players }, () => bot),
        seed, maxTurns: 600, createGame: raceCreate,
      });
      ok(`headless race game ${players}p seed ${seed} completes (${r.turns} turns, ${r.endReason})`,
         r.gs.gameOver && !r.hitTurnCap && r.gs.goalMode === 'race'
         && ['sorin', 'pagoda'].includes(r.endReason)
         && r.gs.players.every(p => ownedWorkers(r.gs, p) === 12),
         `turns ${r.turns}, reason ${r.endReason}`);
    }
  }
}

console.log(`\n${passes}/${passes + fails} race-goal checks passed`);
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
