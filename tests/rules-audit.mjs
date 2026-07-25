#!/usr/bin/env node
/**
 * Firefly Festival — rules-conformance audit.
 *
 * The permanent regression harness for the 19 rules changes agreed on
 * 25 July 2026 (rulings R1–R9 and bugs B1–B10). Source of truth is
 * `Firefly Festival Rules - Dev Handoff.md` §5–§8 as adjudicated by Dean, and
 * the RULES_FIX_CONTRACT that was derived from it.
 *
 *   node tests/rules-audit.mjs
 *   node tests/rules-audit.mjs --verbose    # print stack traces for failures
 *
 * Every check is BEHAVIOURAL: it drives the real engine functions and asserts
 * on the resulting game state. Nothing here asserts the value of a constant,
 * because a constant can be perfectly correct while the code that should read
 * it ignores it — which is exactly the shape of most of these bugs. The one
 * deliberate exception is R2e (an export that must no longer exist), which has
 * no behaviour left to observe.
 *
 * States are built by direct mutation of a fresh createGame() result rather
 * than by playing legally into position, the same house style as
 * rules-check.mjs. Shapes used:
 *   gameState.islands[id].workers        = { playerId: count }   (numeric keys)
 *   gameState.islands[id].pagoda.floors  = [{ playerId }, ...]   (ordered)
 *   gameState.islands[id].tile           = { isStarter, size, vp, image, reward }
 *   gameState.bridges                    = [{ id, connectionId, ownerId, cells }]
 *   gameState.board.connections          = [{ id, from, to }]
 *
 * Island ids, connections and board topology are always looked up from the live
 * board rather than hard-coded, because boards.js is still being edited.
 *
 * Note that turnState is NEVER replaced wholesale (beginTurn() only clears the
 * two "done" flags): the pending-action fields are part of the engine contract
 * and a check that invented its own turnState would hide a missing one.
 *
 * When every check here is green this file should keep passing forever; a red
 * line means a rule has regressed, not that the harness is stale.
 */

import assert from 'node:assert';

const args = Object.fromEntries(
  process.argv.slice(2).map(a => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);
const VERBOSE = Boolean(args.verbose);

// ---------------------------------------------------------------------------
// Imports (the engine may be mid-edit — fail loudly but cleanly)
// ---------------------------------------------------------------------------

let engine, rules, boards, scoring, goalConditions;
try {
  engine = await import('../src/engine/game.js');
  rules = await import('../src/engine/rules.js');
  boards = await import('../src/engine/boards.js');
  scoring = await import('../src/engine/scoring.js');
  goalConditions = await import('../src/engine/goal-conditions.js');
} catch (err) {
  console.error('\nFAILED TO IMPORT THE ENGINE — nothing can be checked.\n');
  console.error(err && err.stack ? err.stack : err);
  process.exit(2);
}

const {
  createGame,
  buildBridge,
  buildPagoda,
  holdFestival,
  move3,
  takeCrowGoal,
  completePublicGoal,
  completePrivateGoal,
  spendLuckyFish,
  endTurn,
  checkEndGame,
  calculateFinalScores,
  getValidActions,
  getBridgeLanes,
} = engine;
const { MAIN_ACTIONS } = rules;
const { ISLAND_TILES } = boards;
const { checkGoalCondition } = goalConditions;

// The final ranking currently lives in the end screen rather than the engine
// (B9), so the renderer is imported too — optionally, because it is another
// agent's file and may be mid-edit. Only B9a uses it.
let boardRender = null;
let boardRenderError = null;
try {
  boardRender = await import('../src/ui/board-render.js');
} catch (err) {
  boardRenderError = err;
}

// ---------------------------------------------------------------------------
// State-building helpers
// ---------------------------------------------------------------------------

function newGame(playerCount = 2) {
  const configs = Array.from({ length: playerCount }, (_, i) => ({
    isHuman: false,
    name: `P${i}`,
    aiDifficulty: 'easy',
  }));
  return createGame(configs);
}

/** Wipe every worker off the board so each check starts from a blank slate. */
function clearWorkers(gs) {
  for (const id of Object.keys(gs.islands)) {
    gs.islands[id].workers = {};
  }
  return gs;
}

/**
 * Force an island's tile so the VP/reward maths in a check is predictable.
 * A `reward` is always written, because buildPagoda() must be able to read one
 * off the tile (R8) — a tile without one would make R8's plumbing look broken
 * from inside an unrelated check.
 */
function setTile(gs, islandId, { size = 'small', vp = 2, reward = { type: 'coins', amount: 1 } } = {}) {
  gs.islands[islandId].tile = { isStarter: false, size, vp, image: 'test.png', reward };
  return gs.islands[islandId];
}

function setWorkers(gs, islandId, workers) {
  gs.islands[islandId].workers = { ...workers };
}

function setFloors(gs, islandId, playerId, count) {
  gs.islands[islandId].pagoda.floors = Array.from({ length: count }, () => ({ playerId }));
}

function addBridge(gs, connectionId, ownerId, cells = []) {
  const conn = gs.board.connections.find(c => c.id === connectionId);
  assert.ok(conn, `harness bug: no connection "${connectionId}" on board ${gs.board.name}`);
  const bridge = { id: `test-bridge-${gs.bridges.length}`, connectionId, ownerId, cells };
  gs.bridges.push(bridge);
  return bridge;
}

/**
 * Put `count` distinct bridges on `islandId`, spreading them over its
 * connections (at most 3 per connection, the legal maximum under B10).
 */
function addBridgesTouching(gs, islandId, count, ownerId = 0) {
  const conns = connectionsTouching(gs, islandId);
  let placed = 0;
  for (let round = 0; round < 3 && placed < count; round++) {
    for (const conn of conns) {
      if (placed >= count) break;
      addBridge(gs, conn.id, ownerId);
      placed++;
    }
  }
  assert.strictEqual(placed, count, `harness bug: could not place ${count} bridges on ${islandId}`);
}

const isStarter = (gs, islandId) => Boolean(gs.islands[islandId] && gs.islands[islandId].isStarter);

const connectionsTouching = (gs, islandId) =>
  gs.board.connections.filter(c => c.from === islandId || c.to === islandId);

/**
 * Start a turn for `playerIndex` WITHOUT replacing turnState — see the header
 * note. Only the two per-turn "done" flags are cleared.
 */
function beginTurn(gs, playerIndex = 0) {
  gs.currentPlayerIndex = playerIndex;
  gs.turnState.mainActionDone = false;
  gs.turnState.sideActionDone = false;
  gs.turnState.selectedAction = null;
  return gs;
}

/** A non-starter island with at least `n` connections, plus those connections. */
function findIslandWithConnections(gs, n) {
  for (const island of gs.board.islands) {
    if (island.isStarter) continue;
    const conns = connectionsTouching(gs, island.id);
    if (conns.length >= n) return { islandId: island.id, conns };
  }
  return null;
}

/**
 * A game whose board has a non-starter island with `minConnections` distinct
 * connections. Prefers the 12-island board and falls back to the 18-island one,
 * which has islands of degree 5 and 6.
 */
function gameWithHub(minConnections) {
  for (const playerCount of [2, 4]) {
    const gs = newGame(playerCount);
    const found = findIslandWithConnections(gs, minConnections);
    if (found) return { gs, ...found };
  }
  throw new Error(`harness bug: no non-starter island has ${minConnections} connections on either board`);
}

/** A connection with at least one non-starter endpoint: { conn, festival, neighbour }. */
function pickFestivalConnection(gs) {
  for (const conn of gs.board.connections) {
    if (!isStarter(gs, conn.to)) return { conn, festival: conn.to, neighbour: conn.from };
    if (!isStarter(gs, conn.from)) return { conn, festival: conn.from, neighbour: conn.to };
  }
  throw new Error('harness bug: no connection touches a non-starter island');
}

function adjacency(gs) {
  const adj = {};
  for (const c of gs.board.connections) {
    (adj[c.from] = adj[c.from] || []).push([c.to, c.id]);
    (adj[c.to] = adj[c.to] || []).push([c.from, c.id]);
  }
  return adj;
}

/**
 * A simple path of exactly `islandCount` islands, as
 * { islands: [id, ...], connectionIds: [id, ...] }.
 * `nonStarterOnly` keeps the path off the starter islands, which have no size
 * tile and therefore no worker cap.
 */
function findIslandPath(gs, islandCount, { nonStarterOnly = false } = {}) {
  const adj = adjacency(gs);
  const allowed = id => !nonStarterOnly || !isStarter(gs, id);
  let best = null;
  let budget = 200000;

  function dfs(node, visited, islandsSoFar, edges) {
    if (best || budget-- <= 0) return;
    if (islandsSoFar.length === islandCount) {
      best = { islands: [...islandsSoFar], connectionIds: [...edges] };
      return;
    }
    for (const [next, cid] of adj[node] || []) {
      if (visited.has(next) || !allowed(next)) continue;
      visited.add(next);
      islandsSoFar.push(next);
      edges.push(cid);
      dfs(next, visited, islandsSoFar, edges);
      if (best) return;
      edges.pop();
      islandsSoFar.pop();
      visited.delete(next);
    }
  }

  for (const start of Object.keys(adj)) {
    if (!allowed(start)) continue;
    dfs(start, new Set([start]), [start], []);
    if (best) break;
  }
  assert.ok(best, `harness bug: no simple path of ${islandCount} islands on board ${gs.board.name}`);
  return best;
}

const scores = gs => gs.players.map(p => p.score);
const coins = gs => gs.players.map(p => p.coins);
const delta = (before, after) => after.map((v, i) => v - before[i]);

/** Assert that `fn` is rejected, and (optionally) rejected for the right reason. */
function expectThrow(fn, label, pattern) {
  let err = null;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, `${label}: expected a rejection but the action was ACCEPTED`);
  if (pattern) {
    assert.ok(
      pattern.test(err.message || String(err)),
      `${label}: rejected, but not for the expected reason — "${err.message || err}"`
    );
  }
  return err;
}

/** Assert that `fn` is NOT rejected; re-throws with context if it is. */
function expectOk(fn, label) {
  try {
    return fn();
  } catch (e) {
    throw new Error(`${label}: expected this to be legal but it was rejected — "${e.message || e}"`);
  }
}

// The pending-recruit flag was renamed by R7. Read whichever the engine offers
// so a check about (say) the Crow reports "no worker was owed" rather than
// silently reading undefined.
const recruitOwed = gs =>
  (gs.turnState.pendingStartIslandRecruit ?? gs.turnState.pendingRecruit ?? null);

// ---------------------------------------------------------------------------
// Check runner
// ---------------------------------------------------------------------------

const results = [];

function check(id, label, fn) {
  let ok = true;
  let detail = '';
  let err = null;
  try {
    fn();
  } catch (e) {
    ok = false;
    err = e;
    detail = (e && e.message ? e.message : String(e)).split('\n\n')[0].trim();
    if (e instanceof TypeError) detail = `TypeError: ${detail}`;
  }
  results.push({ id, label, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id.padEnd(6)} ${label}`);
  if (!ok) {
    console.log(`           ${detail}`);
    if (VERBOSE && err && err.stack) {
      console.log(err.stack.split('\n').slice(1, 6).map(l => '             ' + l.trim()).join('\n'));
    }
  }
}

console.log('='.repeat(78));
console.log('FIREFLY FESTIVAL — RULES AUDIT  (rulings R1–R9, bugs B1–B10, 25 July 2026)');
console.log('='.repeat(78));
console.log('');

// ===========================================================================
// R1 — the Lucky Fish price track is PER PLAYER (3/5/7), not a shared 3-slot
// board track. Fish return at a festival, and the price resets with them.
// ===========================================================================

check('R1a', 'lucky fish prices are per player — B pays 3 after A has placed two', () => {
  const gs = newGame(2);
  gs.players[0].coins = 50;
  gs.players[1].coins = 50;

  beginTurn(gs, 0);
  let before = gs.players[0].coins;
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  assert.strictEqual(before - gs.players[0].coins, 3, "P0's FIRST fish did not cost 3");

  beginTurn(gs, 0);
  before = gs.players[0].coins;
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  assert.strictEqual(before - gs.players[0].coins, 5, "P0's SECOND fish did not cost 5");

  beginTurn(gs, 1);
  before = gs.players[1].coins;
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  assert.strictEqual(
    before - gs.players[1].coins,
    3,
    "P1's FIRST fish did not cost 3 — the price track is still shared across players"
  );

  assert.strictEqual(gs.players[0].fishPlaced, 2, 'P0.fishPlaced should be 2');
  assert.strictEqual(gs.players[1].fishPlaced, 1, 'P1.fishPlaced should be 1');
  assert.strictEqual(gs.players[0].fish, 1, 'P0 should have 1 fish left in supply');
});

check('R1b', 'a festival returns fish AND resets fishPlaced to 0 for everyone present', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  gs.players[0].coins = 50;
  gs.players[1].coins = 50;

  const { conn, festival } = pickFestivalConnection(gs);
  setTile(gs, festival, { size: 'small', vp: 2 });
  setWorkers(gs, festival, { 0: 2, 1: 1 });
  setFloors(gs, festival, 0, 1);      // small needs 1 floor (B1/R9)
  addBridge(gs, conn.id, 0);          // and >= 1 bridge (B2)

  beginTurn(gs, 0);
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  beginTurn(gs, 0);
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  beginTurn(gs, 1);
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);

  beginTurn(gs, 0);
  holdFestival(gs, festival);

  assert.strictEqual(gs.players[0].fishPlaced, 0, "the caller's fishPlaced was not reset to 0");
  assert.strictEqual(gs.players[0].fish, 3, "the caller's fish were not returned");
  assert.strictEqual(gs.players[1].fishPlaced, 0, "an attendee's fishPlaced was not reset to 0");
  assert.strictEqual(gs.players[1].fish, 3, "an attendee's fish were not returned");
});

// ===========================================================================
// R2 — the Crow: 4+ VP to take, 4 VP charged on EVERY take, 2 coins at the
// start of each of your turns while holding it, -10 VP at game end, and the
// 12-coin buyback is deleted outright.
// ===========================================================================

check('R2a', 'taking the Crow below 4 VP is rejected', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);
  gs.players[0].score = 3;
  expectThrow(
    () => takeCrowGoal(gs, 'coins3'),
    'take the Crow on 3 VP',
    /4|four|point|vp|score|enough/i
  );
  assert.strictEqual(gs.crowHolder, null, 'the Crow changed hands despite the rejection');
  assert.strictEqual(gs.players[0].score, 3, 'the rejected take still altered the score');

  gs.players[0].score = 4;
  expectOk(() => takeCrowGoal(gs, 'coins3'), 'take the Crow on exactly 4 VP');
});

check('R2b', 'the 4 VP cost is charged on every take, including a re-take', () => {
  const gs = newGame(2);
  gs.players[0].score = 10;
  gs.players[1].score = 10;

  beginTurn(gs, 0);
  takeCrowGoal(gs, 'coins3');
  assert.strictEqual(gs.players[0].score, 6, 'first take did not cost P0 4 VP');

  beginTurn(gs, 1);
  takeCrowGoal(gs, 'coins3');
  assert.strictEqual(gs.players[1].score, 6, 'taking the Crow off P0 did not cost P1 4 VP');
  assert.strictEqual(gs.players[0].score, 6, 'P0 lost VP when the Crow was taken away — it should cost them nothing');

  beginTurn(gs, 0);
  takeCrowGoal(gs, 'coins3');
  assert.strictEqual(gs.players[0].score, 2, 'P0 RE-taking the Crow was free — 4 VP must be charged on every take');
});

check('R2c', 'holding the Crow pays 2 coins at the start of your NEXT turn, not this one', () => {
  const gs = newGame(2);
  gs.players[0].score = 10;
  beginTurn(gs, 0);

  const coinsBefore = gs.players[0].coins;
  takeCrowGoal(gs, 'recruit2');   // recruit2 so the bonus does not add coins
  assert.strictEqual(
    gs.players[0].coins,
    coinsBefore,
    'the Crow paid income on the very turn it was taken — income starts NEXT turn'
  );

  const p1Before = gs.players[1].coins;
  endTurn(gs);                    // -> P1's turn
  assert.strictEqual(gs.players[1].coins, p1Before, 'P1 collected Crow income without holding the Crow');
  assert.strictEqual(gs.players[0].coins, coinsBefore, 'P0 collected income on an opponent\'s turn');

  endTurn(gs);                    // -> P0's turn: income is due now
  assert.strictEqual(
    gs.players[0].coins,
    coinsBefore + 2,
    'P0 holds the Crow but collected no income at the start of their next turn'
  );
});

check('R2d', 'the end-game Crow penalty is 10 VP', () => {
  const gs = newGame(2);
  gs.players[0].score = 40;
  gs.players[1].score = 40;
  gs.crowHolder = 0;
  gs.players[0].holdsKarasu = true;
  // Neither player has any bridges, so the chain bonus is 0 for both and the
  // only difference between them is the Crow.
  const before = scores(gs);
  calculateFinalScores(gs);
  const gained = delta(before, scores(gs));

  assert.strictEqual(gained[1], 0, `P1 holds nothing but moved by ${gained[1]} VP`);
  assert.strictEqual(gained[0], -10, `the Crow holder lost ${-gained[0]} VP at game end, expected 10`);
});

check('R2e', 'the 12-coin Crow buyback is gone (spendCoinsReturnCrow is not exported)', () => {
  assert.strictEqual(
    typeof engine.spendCoinsReturnCrow,
    'undefined',
    'spendCoinsReturnCrow() is still exported from src/engine/game.js — R2 deletes the buyback entirely'
  );
});

// ===========================================================================
// R3 — Move 3. One movement is either a run of the MOVER'S OWN bridges of any
// length (free) or a single hop over ONE opponent bridge (1 coin to its owner).
// Mixed routes decompose strictly and may not be submitted as one movement.
// ===========================================================================

check('R3', 'a movement is an own-bridge run OR one opponent hop — never a mix', () => {
  // (a) three of your own bridges, four islands, ONE movement, free
  {
    const gs = newGame(2);
    clearWorkers(gs);
    const path = findIslandPath(gs, 4, { nonStarterOnly: true });
    for (const id of path.islands) setTile(gs, id, { size: 'large', vp: 5 });
    for (const cid of path.connectionIds) addBridge(gs, cid, 0);
    setWorkers(gs, path.islands[0], { 0: 1 });
    beginTurn(gs, 0);

    const before = coins(gs);
    expectOk(() => move3(gs, [{ path: path.islands }]), 'own-network run of 3 bridges');
    assert.strictEqual(
      gs.islands[path.islands[3]].workers[0] || 0,
      1,
      'the worker did not arrive at the end of its own-bridge run'
    );
    assert.deepStrictEqual(delta(before, coins(gs)), [0, 0], 'an own-network run cost coins');
  }

  // (b) one opponent bridge, one movement, 1 coin to the owner
  {
    const gs = newGame(2);
    clearWorkers(gs);
    const path = findIslandPath(gs, 2, { nonStarterOnly: true });
    for (const id of path.islands) setTile(gs, id, { size: 'large', vp: 5 });
    addBridge(gs, path.connectionIds[0], 1);   // P1's bridge
    setWorkers(gs, path.islands[0], { 0: 1 });
    beginTurn(gs, 0);

    const before = coins(gs);
    expectOk(() => move3(gs, [{ path: path.islands }]), 'single hop across an opponent bridge');
    assert.deepStrictEqual(
      delta(before, coins(gs)),
      [-1, 1],
      'crossing one opponent bridge must cost the mover 1 coin and pay the owner 1'
    );
  }

  // (c) opponent hop that then continues onto more islands — REJECTED
  {
    const gs = newGame(2);
    clearWorkers(gs);
    const path = findIslandPath(gs, 3, { nonStarterOnly: true });
    for (const id of path.islands) setTile(gs, id, { size: 'large', vp: 5 });
    addBridge(gs, path.connectionIds[0], 1);   // rival bridge first
    addBridge(gs, path.connectionIds[1], 0);   // then our own
    setWorkers(gs, path.islands[0], { 0: 1 });
    beginTurn(gs, 0);

    expectThrow(
      () => move3(gs, [{ path: path.islands }]),
      'rival hop then an own bridge submitted as ONE movement',
      /path|movement|opponent|rival|own/i
    );
    assert.strictEqual(gs.islands[path.islands[0]].workers[0] || 0, 1, 'the rejected movement still moved the worker');
  }

  // (d) ... and the mirror image: own bridge first, then a rival hop
  {
    const gs = newGame(2);
    clearWorkers(gs);
    const path = findIslandPath(gs, 3, { nonStarterOnly: true });
    for (const id of path.islands) setTile(gs, id, { size: 'large', vp: 5 });
    addBridge(gs, path.connectionIds[0], 0);
    addBridge(gs, path.connectionIds[1], 1);
    setWorkers(gs, path.islands[0], { 0: 1 });
    beginTurn(gs, 0);

    expectThrow(
      () => move3(gs, [{ path: path.islands }]),
      'own bridge then a rival hop submitted as ONE movement',
      /path|movement|opponent|rival|own/i
    );
  }
});

// ===========================================================================
// R4 — public goal reward tiles are not a rule. A public goal awards only the
// VP printed on the card.
// ===========================================================================

check('R4', 'a public goal awards VP only — no coins, workers or bonus actions', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);

  const stillDealt = gs.publicGoalStacks.filter(s => 'rewardTile' in s).map(s => s.rewardTile);

  // Force each stack's top card to a trivially-true condition, then bolt an old
  // reward tile onto the stack. Even if something re-introduces the field, the
  // engine must ignore it.
  const alwaysTrue = { metric: 'coins', op: '>=', value: 0 };
  const tiles = ['coins3', 'recruit2', 'move3', 'pagoda1'];

  for (let i = 0; i < Math.min(tiles.length, gs.publicGoalStacks.length); i++) {
    // One goal per turn (§7.1), and the engine now enforces it. This check is
    // about reward tiles, not the side-action limit, so give each claim its own
    // fresh turn rather than tripping a rule we are not testing here.
    beginTurn(gs, 0);

    const stack = gs.publicGoalStacks[i];
    stack.cards[0].condition = { ...alwaysTrue };
    stack.rewardTile = tiles[i];

    const coinsBefore = gs.players[0].coins;
    const scoreBefore = gs.players[0].score;
    const recruitBefore = recruitOwed(gs) || 0;
    const vp = stack.cards[0].vp;

    completePublicGoal(gs, i);

    assert.strictEqual(
      gs.players[0].score - scoreBefore,
      vp,
      `claiming a goal awarded ${gs.players[0].score - scoreBefore} VP, expected the card's ${vp}`
    );
    assert.strictEqual(
      gs.players[0].coins - coinsBefore,
      0,
      `the "${tiles[i]}" reward tile still paid out ${gs.players[0].coins - coinsBefore} coins`
    );
    assert.strictEqual(
      (recruitOwed(gs) || 0) - recruitBefore,
      0,
      `the "${tiles[i]}" reward tile still owed the player workers`
    );
    assert.ok(!gs.turnState.pendingMove3, `the "${tiles[i]}" reward tile still granted a bonus Move 3`);
    assert.ok(!gs.turnState.pendingFreePagoda, `the "${tiles[i]}" reward tile still granted a free pagoda floor`);
  }

  assert.strictEqual(
    stillDealt.length,
    0,
    `${stillDealt.length} freshly dealt goal stacks still carry a rewardTile (${stillDealt.join(', ')}) — reward tiles are not a rule`
  );
});

// ===========================================================================
// R5 — the game is over at the END OF THE TURN on which a trigger fires, not a
// full round later. (This deliberately reverses the old D12 behaviour.)
// ===========================================================================

check('R5', 'the game ends at the end of the turn the trigger fired on', () => {
  for (const playerCount of [2, 3]) {
    const gs = newGame(playerCount);
    beginTurn(gs, 0);
    gs.sorinSupply = 0;               // end-game trigger 1
    checkEndGame(gs);
    assert.ok(gs.endGameTriggered, `${playerCount}p: the end-game trigger did not fire`);
    assert.strictEqual(gs.gameOver, false, `${playerCount}p: gameOver was set before the turn had even ended`);

    endTurn(gs);
    assert.strictEqual(
      gs.gameOver,
      true,
      `${playerCount}p: the triggering turn ended but the game carried on — R5 ends it immediately`
    );
    assert.ok(gs.gameOverReason, `${playerCount}p: gameOver is set but gameOverReason is null`);
    assert.ok(gs.finalScoresApplied, `${playerCount}p: the game ended without final scoring being applied`);
  }
});

// ===========================================================================
// R6 — 12 pagoda floors per player (was 20).
// ===========================================================================

check('R6', 'a player has exactly 12 pagoda floors to spend', () => {
  const gs = newGame(2);
  assert.strictEqual(
    gs.players[0].pagodaFloorsRemaining,
    12,
    `createGame() gave each player ${gs.players[0].pagodaFloorsRemaining} pagoda floors, expected 12`
  );

  // Behavioural: place floors until the engine refuses, and count them.
  clearWorkers(gs);
  const sites = gs.board.islands.filter(i => !i.isStarter).slice(0, 4).map(i => i.id);
  for (const id of sites) {
    setTile(gs, id, { size: 'small', vp: 1 });
    setWorkers(gs, id, { 0: 1 });
  }
  beginTurn(gs, 0);

  let placed = 0;
  let refusal = null;
  outer: for (let pass = 0; pass < 8; pass++) {
    for (const id of sites) {
      try {
        buildPagoda(gs, id);
        placed++;
      } catch (e) {
        if (/floors remaining/i.test(e.message)) {
          refusal = e;
          break outer;
        }
        // "max height" on a full island is expected; move to the next island.
      }
      if (placed > 40) break outer;
    }
  }

  assert.ok(refusal, `the engine never ran out of floors (placed ${placed} before giving up)`);
  assert.strictEqual(placed, 12, `a player was able to place ${placed} pagoda floors, expected 12`);
});

// ===========================================================================
// R7 — where a recruited worker goes depends on how it was obtained.
// Water reward  -> either of the two islands the new bridge connects.
// Anything else -> either start island.
// ===========================================================================

check('R7a', 'a water-reward worker is offered the two islands the new bridge connects', () => {
  const gs = newGame(2);
  gs.players[0].coins = 50;
  beginTurn(gs, 0);

  const wCells = new Set(
    gs.board.waterBonuses.filter(b => b.type === 'W').map(b => `${b.x},${b.y}`)
  );
  assert.ok(wCells.size, `harness bug: board ${gs.board.name} has no 'W' water bonus`);

  // The bridge has to be a REAL one: a legal lane of a real connection that
  // happens to run over a `W` tile, with a P0 worker on one end. Handing
  // buildBridge() the bare bonus cell instead just trips the geometry check
  // (§5.1) and tests nothing about the water reward.
  let conn = null;
  let lane = null;
  for (const c of gs.board.connections) {
    const hasWorker = (gs.islands[c.from].workers[0] || 0) > 0
      || (gs.islands[c.to].workers[0] || 0) > 0;
    if (!hasWorker) continue;
    const crossing = getBridgeLanes(gs, c.id)
      .find(cells => cells.some(cell => wCells.has(`${cell.x},${cell.y}`)));
    if (crossing) { conn = c; lane = crossing; break; }
  }
  assert.ok(conn, 'harness bug: no lane P0 can build at setup crosses a W tile');

  const toBefore = gs.islands[conn.to].workers[0] || 0;
  const fromBefore = gs.islands[conn.from].workers[0] || 0;

  buildBridge(gs, conn.id, [], lane);

  assert.strictEqual(
    gs.islands[conn.to].workers[0] || 0,
    toBefore,
    `the water-reward worker was dumped straight onto ${conn.to} — the player must choose an end of the bridge`
  );
  assert.strictEqual(gs.islands[conn.from].workers[0] || 0, fromBefore, `a worker appeared on ${conn.from} unbidden`);

  const pending = gs.turnState.pendingBridgeRecruit;
  assert.ok(pending, 'turnState.pendingBridgeRecruit was not set by the water reward');
  assert.strictEqual(pending.count, 1, `pendingBridgeRecruit.count was ${pending.count}, expected 1`);
  assert.deepStrictEqual(
    [...pending.islands].sort(),
    [conn.from, conn.to].sort(),
    'pendingBridgeRecruit.islands must be exactly the two islands the new bridge connects'
  );
});

// Dean, 26 July 2026: "when you get 2 extra workers as an island reward, they go
// onto the island - even if there is technically no more room." The over-cap
// island is then a legal, persistent state — nothing evicts the surplus.
check('R8b', 'a medium pagoda reward overfills its own island, ignoring the worker cap', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const islandId = gs.board.islands.find(i => !i.isStarter).id;

  // A SMALL island (cap 4) already holding 3 workers. +2 must take it to 5.
  gs.islands[islandId].tile = {
    isStarter: false, size: 'small', vp: 1, image: 'island_small_1.png',
    reward: { type: 'recruit', amount: 2 },
  };
  setWorkers(gs, islandId, { 0: 2, 1: 1 });
  beginTurn(gs, 0);

  buildPagoda(gs, islandId); // must not throw on account of the cap

  const total = Object.values(gs.islands[islandId].workers).reduce((a, b) => a + (b || 0), 0);
  assert.strictEqual(
    gs.islands[islandId].workers[0], 4,
    `P0 should hold 4 workers on ${islandId} (2 already there + the 2 from the reward)`
  );
  assert.strictEqual(
    total, 5,
    `${islandId} is a Small island with a cap of 4 and should now be OVER it at 5 workers, not ${total}`
  );

  // The surplus persists — ending the turn must not evict anyone.
  endTurn(gs);
  const afterTurn = Object.values(gs.islands[islandId].workers).reduce((a, b) => a + (b || 0), 0);
  assert.strictEqual(afterTurn, 5, `ending the turn evicted workers down to ${afterTurn}; the over-cap state must persist`);

  // But an over-full island still cannot be MOVED onto — the cap governs
  // movement, which is the only thing §5.3's end-of-turn wording covers.
  const neighbour = gs.board.connections.find(c => c.from === islandId || c.to === islandId);
  assert.ok(neighbour, 'harness bug: the test island has no connections');
  const other = neighbour.from === islandId ? neighbour.to : neighbour.from;
  gs.bridges.push({ id: 'r8b-bridge', connectionId: neighbour.id, ownerId: 1, cells: [] });
  gs.islands[other].workers[1] = (gs.islands[other].workers[1] || 0) + 1;
  beginTurn(gs, 1);
  assert.throws(
    () => move3(gs, [{ path: [other, islandId] }]),
    /full|cap/i,
    `a worker was allowed to move ONTO ${islandId} while it is over its cap`
  );
});

check('R7b', 'the Crow recruit bonus is owed to a START island', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);
  gs.players[0].score = 20;

  assert.strictEqual(
    gs.turnState.pendingStartIslandRecruit,
    0,
    'turnState.pendingStartIslandRecruit is missing from a fresh turn state (R7 renames pendingRecruit)'
  );
  assert.strictEqual(gs.turnState.pendingBridgeRecruit, null, 'turnState.pendingBridgeRecruit should start as null');

  takeCrowGoal(gs, 'recruit2');
  assert.strictEqual(
    gs.turnState.pendingStartIslandRecruit,
    2,
    'the Crow "recruit 2" bonus did not owe 2 workers on a start island'
  );

  assert.strictEqual(
    gs.turnState.pendingBridgeRecruit,
    null,
    'a non-water recruit must never become a bridge-island recruit'
  );
});

// ===========================================================================
// R11 — completing a private goal pays the card's VP and NOTHING else. The
// board's "choose 1 bonus: +1 worker or 2 coins" (§9.3) has been removed from
// the design (Dean, 26 July 2026).
// ===========================================================================

check('R11', 'a private goal pays only its printed VP — no coins, no worker', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);

  const player = gs.players[0];
  const goal = player.privateGoals[0];
  goal.condition = { metric: 'coins', op: '>=', value: 0 };   // trivially true

  const scoreBefore = player.score;
  const coinsBefore = player.coins;
  const supplyBefore = player.workersInPersonalSupply;
  const handBefore = player.privateGoals.length;

  completePrivateGoal(gs, 0);

  assert.strictEqual(player.score - scoreBefore, goal.vp,
    `claiming "${goal.title}" awarded ${player.score - scoreBefore} VP, expected its printed ${goal.vp}`);
  assert.strictEqual(player.coins - coinsBefore, 0,
    `it also paid ${player.coins - coinsBefore} coins — the 2-coin bonus is gone`);
  assert.strictEqual(gs.turnState.pendingStartIslandRecruit, 0,
    'it also owed a recruit — the +1 worker bonus is gone');
  assert.strictEqual(gs.turnState.pendingBridgeRecruit, null,
    'it must never owe a bridge-island recruit');
  assert.strictEqual(player.workersInPersonalSupply, supplyBefore,
    'it moved a worker out of the personal supply');

  // The card still leaves hand and is recorded as completed.
  assert.strictEqual(player.privateGoals.length, handBefore - 1, 'the claimed card stayed in hand');
  assert.strictEqual(player.privateGoalsCompleted.length, 1, 'the claimed card was not recorded as completed');

  // An unmet goal must still be refused, and must not raise the score first.
  beginTurn(gs, 0);
  const before = gs.players[0].score;
  gs.players[0].privateGoals[0].condition = { metric: 'coins', op: '>=', value: 9999 };
  assert.throws(() => completePrivateGoal(gs, 0), /not met/i, 'an unmet private goal was claimable');
  assert.strictEqual(gs.players[0].score, before, 'a refused claim still raised the score');
});

// ===========================================================================
// R8 — the pagoda reward is printed on the island TILE, not derived from its
// size. Each tile's reward must match its art.
// ===========================================================================

check('R8', 'each island tile pays the pagoda reward printed on its art', () => {
  // The reward each piece of tile art shows (RULES_FIX_CONTRACT, R8).
  const EXPECTED = {
    'island_small_1.png': { type: 'coins', amount: 1 },
    'island_small_2.png': { type: 'coins', amount: 2 },
    'island_medium_1.png': { type: 'recruit', amount: 2 },
    'island_medium_2.png': { type: 'privateGoal', amount: 1 },
    'island_large_1.png': { type: 'coins', amount: 3 },
    'island_large_2.png': { type: 'coins', amount: 4 },
  };

  // createGame() must carry the tile's reward through onto the island state.
  {
    const gs = newGame(2);
    for (const island of Object.values(gs.islands)) {
      if (island.isStarter) {
        assert.strictEqual(island.tile.reward, null, `starter island ${island.id} must have reward: null`);
      } else {
        assert.ok(
          island.tile.reward && typeof island.tile.reward.type === 'string',
          `island ${island.id} (${island.tile.image}) has no tile.reward — assignIslandTiles()/createGame() must copy it through`
        );
      }
    }
  }

  for (const [size, variants] of Object.entries(ISLAND_TILES)) {
    for (const tile of variants) {
      const expected = EXPECTED[tile.image];
      assert.ok(expected, `unknown island tile art "${tile.image}" — the audit needs its printed reward`);

      const gs = newGame(2);
      clearWorkers(gs);
      const islandId = gs.board.islands.find(i => !i.isStarter).id;
      // Use the ENGINE's own tile record, so a wrong reward in boards.js shows
      // up here as a wrong pagoda payout.
      gs.islands[islandId].tile = {
        isStarter: false,
        size,
        vp: tile.vp,
        image: tile.image,
        reward: tile.reward,
      };
      setWorkers(gs, islandId, { 0: 1 });
      beginTurn(gs, 0);

      const player = gs.players[0];
      const coinsBefore = player.coins;
      const recruitBefore = recruitOwed(gs) || 0;
      const goalsBefore = player.privateGoals.length;
      const deckBefore = gs.availablePrivateGoals.length;
      const onIslandBefore = gs.islands[islandId].workers[0] || 0;
      const supplyBefore = player.workersInPersonalSupply;

      buildPagoda(gs, islandId);

      const gainedCoins = player.coins - coinsBefore;
      const gainedRecruits = (recruitOwed(gs) || 0) - recruitBefore;
      const gainedGoals = player.privateGoals.length - goalsBefore;
      const landedOnIsland = (gs.islands[islandId].workers[0] || 0) - onIslandBefore;

      if (expected.type === 'coins') {
        assert.strictEqual(gainedCoins, expected.amount, `${tile.image}: paid ${gainedCoins} coins, expected ${expected.amount}`);
        assert.strictEqual(gainedRecruits, 0, `${tile.image}: also owed ${gainedRecruits} workers`);
        assert.strictEqual(landedOnIsland, 0, `${tile.image}: also put ${landedOnIsland} workers on the island`);
        assert.strictEqual(gainedGoals, 0, `${tile.image}: also drew ${gainedGoals} private goals`);
      } else if (expected.type === 'recruit') {
        // Dean, 26 July 2026: these workers go straight ONTO the island you just
        // built on — not to a start island, and not via a pending prompt. They
        // are drawn from the personal supply.
        assert.strictEqual(
          landedOnIsland, expected.amount,
          `${tile.image}: put ${landedOnIsland} workers on the island, expected ${expected.amount}`
        );
        assert.strictEqual(
          supplyBefore - player.workersInPersonalSupply, expected.amount,
          `${tile.image}: the workers did not come out of the personal supply`
        );
        assert.strictEqual(gainedRecruits, 0, `${tile.image}: must not also owe a pending recruit — the destination is fixed`);
        assert.strictEqual(gainedCoins, 0, `${tile.image}: also paid ${gainedCoins} coins`);
      } else if (expected.type === 'privateGoal') {
        assert.strictEqual(gainedGoals, 1, `${tile.image}: drew ${gainedGoals} private goals, expected 1`);
        assert.strictEqual(deckBefore - gs.availablePrivateGoals.length, 1, `${tile.image}: the drawn card did not come off the deck`);
        assert.strictEqual(gainedCoins, 0, `${tile.image}: also paid ${gainedCoins} coins`);
      }
    }
  }
});

// ===========================================================================
// B1 / R9 — minimum pagoda height to hold a festival, read off the tile:
// Small 1, Medium 3, Large 5.
// ===========================================================================

check('B1/R9', 'a festival below the tile\'s minimum pagoda height (1/3/5) is rejected', () => {
  const MIN_HEIGHT = { small: 1, medium: 3, large: 5 };

  for (const [size, min] of Object.entries(MIN_HEIGHT)) {
    // Enough bridges for B2 in BOTH cases, so only the height can be the blocker.
    const { gs, islandId } = gameWithHub(min);
    clearWorkers(gs);
    setTile(gs, islandId, { size, vp: 2 });
    setWorkers(gs, islandId, { 0: 1 });
    addBridgesTouching(gs, islandId, min, 0);
    setFloors(gs, islandId, 0, Math.max(0, min - 1));
    beginTurn(gs, 0);

    expectThrow(
      () => holdFestival(gs, islandId),
      `${size} island festival with ${min - 1} floors (needs ${min})`,
      /height|floor|minimum|min\b|tall/i
    );
    assert.strictEqual(
      gs.islands[islandId].pagoda.sorinCapped,
      false,
      `${size}: the rejected festival still sealed the island`
    );

    // At exactly the minimum it must go ahead.
    const ok = gameWithHub(min);
    clearWorkers(ok.gs);
    setTile(ok.gs, ok.islandId, { size, vp: 2 });
    setWorkers(ok.gs, ok.islandId, { 0: 1 });
    addBridgesTouching(ok.gs, ok.islandId, min, 0);
    setFloors(ok.gs, ok.islandId, 0, min);
    beginTurn(ok.gs, 0);

    expectOk(() => holdFestival(ok.gs, ok.islandId), `${size} island festival with exactly ${min} floors`);
  }
});

// ===========================================================================
// B2 — the number of distinct bridges touching the island must be >= the
// pagoda's height. Count bridges, not segments; all owners count.
// ===========================================================================

check('B2', 'a festival with fewer bridges than the pagoda is tall is rejected', () => {
  {
    const { gs, islandId } = gameWithHub(3);
    clearWorkers(gs);
    setTile(gs, islandId, { size: 'small', vp: 2 });   // min height 1, so B1 is satisfied
    setWorkers(gs, islandId, { 0: 1 });
    setFloors(gs, islandId, 0, 3);
    addBridgesTouching(gs, islandId, 2, 0);            // 3 floors, only 2 bridges
    beginTurn(gs, 0);

    expectThrow(
      () => holdFestival(gs, islandId),
      '3-floor pagoda with only 2 bridges',
      /bridge/i
    );
    assert.strictEqual(gs.islands[islandId].pagoda.sorinCapped, false, 'the rejected festival still sealed the island');
  }

  {
    const { gs, islandId } = gameWithHub(3);
    clearWorkers(gs);
    setTile(gs, islandId, { size: 'small', vp: 2 });
    setWorkers(gs, islandId, { 0: 1 });
    setFloors(gs, islandId, 0, 3);
    addBridgesTouching(gs, islandId, 3, 1);            // equal, and owned by an OPPONENT: all owners count
    beginTurn(gs, 0);

    expectOk(() => holdFestival(gs, islandId), '3-floor pagoda with 3 bridges (any owner)');
  }
});

// ===========================================================================
// B2c — Dean, 25 July 2026: B2 counts DISTINCT CONNECTIONS, regardless of how
// long the bridges are or how many share a pair. B10 lets three bridges stack on
// one island pair; that is one connection for B2, not three, so it cannot
// legalise a taller pagoda. The island has to be reachable from several
// directions, not merely be next to a lot of bridge tokens.
// ===========================================================================

check('B2c', 'three bridges stacked on ONE connection count once for B2', () => {
  const { gs, islandId } = gameWithHub(3);
  clearWorkers(gs);
  setTile(gs, islandId, { size: 'small', vp: 2 });   // min height 1, so B1 is satisfied
  setWorkers(gs, islandId, { 0: 1 });
  setFloors(gs, islandId, 0, 3);

  // Three bridge PIECES, but all on the same island pair — one connection.
  const conns = connectionsTouching(gs, islandId);
  addBridge(gs, conns[0].id, 0);
  addBridge(gs, conns[0].id, 0);
  addBridge(gs, conns[0].id, 0);
  beginTurn(gs, 0);

  expectThrow(
    () => holdFestival(gs, islandId),
    '3-floor pagoda served by 3 bridges all on the same connection',
    /bridge|island|connect|neighbour/i
  );
  assert.strictEqual(
    gs.islands[islandId].pagoda.sorinCapped,
    false,
    'the rejected festival still sealed the island'
  );

  // getValidActions() must agree — it is what the bot and the UI read.
  assert.ok(
    !getValidActions(gs, 0).some(a => a.type === 'festival' && a.islandId === islandId),
    'getValidActions() offered a festival the engine refuses on the same B2 grounds'
  );

  // Spread to three DIFFERENT neighbours and the same pagoda is legal.
  addBridge(gs, conns[1].id, 0);
  addBridge(gs, conns[2].id, 0);
  beginTurn(gs, 0);
  expectOk(() => holdFestival(gs, islandId), '3-floor pagoda bridged to 3 different neighbours');
});

// ===========================================================================
// HUBS — Dean, 25 July 2026: the Hubs goal counts the NUMBER OF BRIDGES from an
// island, "rather than the length of the bridges". So a 4-cell bridge counts
// once, not four times.
//
// Note this is deliberately NOT the same counting rule as B2 above: B2 asks how
// many different neighbours an island is bridged to, Hubs asks how many bridges
// the player has built there. They can and do disagree on a doubled-up pair.
// ===========================================================================

check('HUBS', 'the Hubs goal counts bridges, not the cells they span', () => {
  const { gs, islandId } = gameWithHub(3);
  const conns = connectionsTouching(gs, islandId);
  const hubs2 = { metric: 'bridgesFromIsland', op: '>=', value: 2, onIslands: 1 };

  // One long bridge is still ONE bridge, however many water cells it spans.
  addBridge(gs, conns[0].id, 0, ['w1', 'w2', 'w3', 'w4']);
  assert.strictEqual(
    checkGoalCondition(gs, 0, hubs2), false,
    'a single 4-cell bridge satisfied a "2 bridges from one island" goal — length is being counted as quantity'
  );

  // A second bridge on a DIFFERENT connection is unambiguously a second bridge.
  addBridge(gs, conns[1].id, 0, ['w5']);
  assert.strictEqual(
    checkGoalCondition(gs, 0, hubs2), true,
    'two bridges on two connections did not satisfy a "2 bridges from one island" goal'
  );

  // Only the player's OWN bridges count towards their own Hubs goal.
  const gs2 = gameWithHub(3);
  const conns2 = connectionsTouching(gs2.gs, gs2.islandId);
  addBridge(gs2.gs, conns2[0].id, 0, ['w1']);
  addBridge(gs2.gs, conns2[1].id, 1, ['w2']);
  assert.strictEqual(
    checkGoalCondition(gs2.gs, 0, hubs2), false,
    "an opponent's bridge counted towards this player's Hubs goal"
  );

  // NOT RULED ON (flagged to Dean, 25 July 2026): two bridges of ours STACKED on
  // one connection. This asserts CURRENT behaviour — they count as 2, the
  // literal reading of "number of bridges". If Dean rules Hubs the B2 way
  // (distinct neighbours), this is the assertion to flip, and
  // bridgesFromIsland() in goal-conditions.js is the one line to change.
  const gs3 = gameWithHub(3);
  const conns3 = connectionsTouching(gs3.gs, gs3.islandId);
  addBridge(gs3.gs, conns3[0].id, 0, ['w1']);
  addBridge(gs3.gs, conns3[0].id, 0, ['w2']);
  assert.strictEqual(
    checkGoalCondition(gs3.gs, 0, hubs2), true,
    'two bridges stacked on one connection no longer count as 2 for Hubs — if that was intended, update this check'
  );
});

// ===========================================================================
// B3 — the Firefly Bonus includes the workers standing on the festival island
// itself, plus every worker on a directly connected island (any owner).
// ===========================================================================

check('B3', 'the firefly bonus counts workers on the festival island too', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const { conn, festival, neighbour } = pickFestivalConnection(gs);

  const vp = 2;
  setTile(gs, festival, { size: 'small', vp });
  setWorkers(gs, festival, { 0: 2, 1: 1 });   // 3 workers on the island itself
  setWorkers(gs, neighbour, { 1: 2 });        // 2 more one bridge away
  setFloors(gs, festival, 0, 1);              // small needs 1 floor
  addBridge(gs, conn.id, 0);                  // and 1 bridge; also makes `neighbour` adjacent
  beginTurn(gs, 0);

  const before = scores(gs);
  holdFestival(gs, festival);
  const gained = delta(before, scores(gs));

  // P0: 2 workers + 1 floor + 1 bridge = 4 pieces x 2 VP = 8
  // Firefly (caller only): (3 workers here + 2 next door) x 2 VP = 10
  // P1: 1 worker x 2 VP = 2
  assert.strictEqual(
    gained[0],
    18,
    `the caller gained ${gained[0]} VP, expected 18 (8 island + 10 firefly). ` +
      `${gained[0] === 12 ? 'The 6 VP for the 3 workers on the festival island itself is missing.' : ''}`
  );
  assert.strictEqual(gained[1], 2, `P1 gained ${gained[1]} VP, expected 2 (1 worker x 2 VP)`);
});

// ===========================================================================
// B4 — pagodas may never be built on a start island.
// ===========================================================================

check('B4', 'a pagoda can never be built on a start island', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);
  const starters = gs.board.islands.filter(i => i.isStarter).map(i => i.id);
  assert.ok(starters.length > 0, 'harness bug: the board has no starter islands');

  for (const id of starters) {
    assert.ok((gs.islands[id].workers[0] || 0) > 0, `harness bug: P0 has no worker on starter ${id}`);
    expectThrow(() => buildPagoda(gs, id), `build a pagoda on starter ${id}`, /start/i);
    assert.strictEqual(gs.islands[id].pagoda.floors.length, 0, `a floor was still placed on starter ${id}`);
  }

  const offered = getValidActions(gs, 0).filter(a => a.type === 'pagoda' && starters.includes(a.islandId));
  assert.strictEqual(
    offered.length,
    0,
    `getValidActions() offered a pagoda on ${offered.map(a => a.islandId).join(', ')} — starter islands must never be offered`
  );
});

// ===========================================================================
// B5 — the Sorin supply scales with the player count, not the board.
// ===========================================================================

check('B5', 'the Sorin supply is 6/8/10/12/15 for 2/3/4/5/6 players', () => {
  const expected = { 2: 6, 3: 8, 4: 10, 5: 12, 6: 15 };
  const wrong = [];
  for (const [count, want] of Object.entries(expected)) {
    const gs = newGame(Number(count));
    if (gs.sorinSupply !== want) wrong.push(`${count}p: ${gs.sorinSupply} (want ${want})`);
  }
  assert.strictEqual(wrong.length, 0, `wrong Sorin supply — ${wrong.join(', ')}`);
});

// ===========================================================================
// B6 — the 12-island (2-3 player) game deals Small 4 / Medium 3 / Large 3.
// ===========================================================================

check('B6', 'a 2-3 player game deals 4 small, 3 medium and 3 large island tiles', () => {
  for (const playerCount of [2, 3]) {
    const gs = newGame(playerCount);
    assert.strictEqual(gs.board.name, '12-island', `${playerCount}p should use the 12-island board`);

    const counts = { small: 0, medium: 0, large: 0 };
    for (const island of Object.values(gs.islands)) {
      if (island.isStarter) continue;
      counts[island.tile.size]++;
    }
    assert.deepStrictEqual(
      counts,
      { small: 4, medium: 3, large: 3 },
      `${playerCount}p dealt ${JSON.stringify(counts)}, expected {"small":4,"medium":3,"large":3}`
    );
  }
});

// ===========================================================================
// B7 — both boards use the same chain table: 4/6/8/10/12/14 -> 5/10/15/20/30/40.
// ===========================================================================

check('B7', 'a 10-island chain scores 20 and a 12-island chain scores 30 on both boards', () => {
  const problems = [];
  for (const playerCount of [2, 4]) {
    for (const [chainIslands, tableBonus] of [[10, 20], [12, 30]]) {
      const gs = newGame(playerCount);
      clearWorkers(gs);
      const path = findIslandPath(gs, chainIslands);
      for (const cid of path.connectionIds) addBridge(gs, cid, 0);

      const measured = scoring.getLongestChain(gs, 0);
      assert.strictEqual(
        measured,
        chainIslands,
        `harness bug: built a ${chainIslands}-island chain but scoring reports ${measured}`
      );

      const before = scores(gs);
      calculateFinalScores(gs);
      const gained = delta(before, scores(gs))[0];
      const expected = tableBonus + 15;   // table bonus + the +15 for the overall longest
      if (gained !== expected) {
        problems.push(
          `${gs.board.name}: a ${chainIslands}-island chain scored ${gained} (table ${gained - 15}), expected ${expected} (table ${tableBonus})`
        );
      }
    }
  }
  assert.strictEqual(problems.length, 0, problems.join(' | '));
});

// ===========================================================================
// B8 — all FOUR main actions are available as a Lucky Fish extra action.
// ===========================================================================

check('B8', 'a Lucky Fish may buy a Move 3 as its extra main action', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);
  const coinsBefore = gs.players[0].coins;
  const fishBefore = gs.players[0].fish;

  expectOk(() => spendLuckyFish(gs, MAIN_ACTIONS.MOVE_3), 'buy a Move 3 with a Lucky Fish');

  assert.strictEqual(
    gs.turnState.pendingLuckyFishAction,
    MAIN_ACTIONS.MOVE_3,
    'the fish was spent but Move 3 was not recorded as the entitled action'
  );
  assert.strictEqual(coinsBefore - gs.players[0].coins, 3, 'the first fish should cost 3 coins');
  assert.strictEqual(fishBefore - gs.players[0].fish, 1, 'the fish was not taken from the supply');

  // The other three main actions must obviously still work.
  for (const action of [MAIN_ACTIONS.BUILD_BRIDGE, MAIN_ACTIONS.BUILD_PAGODA, MAIN_ACTIONS.HOLD_FESTIVAL]) {
    const g = newGame(2);
    g.players[0].coins = 50;
    beginTurn(g, 0);
    expectOk(() => spendLuckyFish(g, action), `buy a ${action} with a Lucky Fish`);
  }
});

// ===========================================================================
// B9 — final ranking: most VP wins, tie-break on coins, and the end screen
// shows the chain/Crow detail the engine must record.
// ===========================================================================

check('B9a', 'a VP tie at game end is broken by coins', () => {
  const gs = newGame(2);
  gs.players[0].score = 40;
  gs.players[0].coins = 1;
  gs.players[1].score = 40;
  gs.players[1].coins = 9;    // P1 must win the tie-break, and is second in play order
  gs.gameOver = true;
  gs.gameOverReason = 'sorin';

  // Prefer an engine-side ranking helper if one exists; otherwise drive the end
  // screen, which is where the ordering currently lives.
  const ranker = engine.getFinalRankings || engine.getFinalStandings || engine.rankPlayers;
  let order;
  if (typeof ranker === 'function') {
    order = ranker(gs).map(p => p.name || p.player?.name);
  } else {
    assert.ok(
      boardRender,
      `no engine ranking helper, and src/ui/board-render.js will not import: ${boardRenderError && boardRenderError.message}`
    );
    assert.ok(typeof boardRender.renderEndScreen === 'function', 'src/ui/board-render.js exports no renderEndScreen()');
    const container = { innerHTML: '', querySelector: () => ({}) };
    boardRender.renderEndScreen(container, gs, () => {});
    order = [...String(container.innerHTML).matchAll(/(\d+)\.\s*(P\d)/g)].map(m => m[2]);
    assert.ok(
      /<strong>P1<\/strong> wins/.test(container.innerHTML),
      'the end screen declared the wrong winner — on equal VP the player with more coins wins'
    );
  }

  assert.deepStrictEqual(
    order.slice(0, 2),
    ['P1', 'P0'],
    `final ranking was ${JSON.stringify(order)} — 40 VP each, so P1 (9 coins) must place above P0 (1 coin)`
  );
});

check('B9b', 'final scoring records the per-player chain and Crow detail', () => {
  const gs = newGame(2);
  const path = findIslandPath(gs, 6);
  for (const cid of path.connectionIds) addBridge(gs, cid, 0);
  gs.players[1].holdsKarasu = true;
  gs.crowHolder = 1;

  calculateFinalScores(gs);

  for (const player of gs.players) {
    const detail = player.endGame;
    assert.ok(detail, `player ${player.name} has no endGame detail after final scoring`);
    for (const key of ['chainLength', 'chainBonus', 'longestChainBonus', 'crowPenalty']) {
      assert.strictEqual(typeof detail[key], 'number', `${player.name}.endGame.${key} is not a number`);
    }
  }
  assert.strictEqual(gs.players[0].endGame.chainLength, 6, "P0's recorded chain length is wrong");
  assert.strictEqual(gs.players[0].endGame.chainBonus, 10, "a 6-island chain is worth 10 VP");
  assert.strictEqual(gs.players[0].endGame.longestChainBonus, 15, 'P0 has the only chain and should hold the +15');
  assert.strictEqual(gs.players[1].endGame.crowPenalty, 10, 'the Crow holder\'s recorded penalty should be 10');
  assert.strictEqual(gs.players[0].endGame.crowPenalty, 0, 'a player without the Crow should record a 0 penalty');
});

// ===========================================================================
// B10 — up to 3 bridges may connect the same pair of islands. A 4th is illegal,
// and getValidActions() must go on offering the connection until it is full.
// ===========================================================================

check('B10a', 'three bridges may share a connection and a fourth is rejected', () => {
  const gs = newGame(2);
  gs.players[0].coins = 60;
  beginTurn(gs, 0);

  // A connection P0 can legally build on, with at least 3 lanes.
  const conn = gs.board.connections.find(c => {
    const hasWorker = (gs.islands[c.from].workers[0] || 0) > 0 || (gs.islands[c.to].workers[0] || 0) > 0;
    return hasWorker && engine.getBridgeLanes(gs, c.id).length >= 3;
  });
  assert.ok(conn, 'harness bug: no 3-lane connection is buildable by P0 at setup');

  for (let i = 1; i <= 3; i++) {
    expectOk(() => buildBridge(gs, conn.id), `bridge #${i} on ${conn.id}`);
  }
  assert.strictEqual(
    gs.bridges.filter(b => b.connectionId === conn.id).length,
    3,
    'three bridges on one connection must be legal'
  );

  // Now a 4th. Geometry alone would refuse it (all three lanes are taken), so
  // rebuild the state with three cell-less bridges: the rule, not the map, has
  // to be what rejects the fourth.
  const gs2 = newGame(2);
  gs2.players[0].coins = 60;
  beginTurn(gs2, 0);
  for (let i = 0; i < 3; i++) addBridge(gs2, conn.id, i % 2);
  expectThrow(
    () => buildBridge(gs2, conn.id),
    `a 4th bridge on ${conn.id}`,
    /3|three|max|limit|already/i
  );
  assert.strictEqual(
    gs2.bridges.filter(b => b.connectionId === conn.id).length,
    3,
    'the rejected 4th bridge was still added to the board'
  );
});

check('B10b', 'getValidActions() keeps offering a connection until it holds 3 bridges', () => {
  const gs = newGame(2);
  gs.players[0].coins = 60;
  beginTurn(gs, 0);

  const conn = gs.board.connections.find(c => {
    const hasWorker = (gs.islands[c.from].workers[0] || 0) > 0 || (gs.islands[c.to].workers[0] || 0) > 0;
    return hasWorker && engine.getBridgeLanes(gs, c.id).length >= 3;
  });
  assert.ok(conn, 'harness bug: no 3-lane connection is buildable by P0 at setup');

  const offered = () => getValidActions(gs, 0).some(a => a.type === 'bridge' && a.connectionId === conn.id);

  // buildBridge() spends the main action, and getValidActions() correctly stops
  // offering ANY bridge once it is spent. That gate is not what this check is
  // about, so each build gets a fresh turn — otherwise every assertion below
  // would pass or fail on the turn state rather than on the 3-per-pair cap.
  const buildOnAFreshTurn = () => {
    buildBridge(gs, conn.id);
    beginTurn(gs, 0);
  };

  assert.ok(offered(), `harness bug: ${conn.id} is not offered even with no bridges on it`);
  buildOnAFreshTurn();
  assert.ok(offered(), `${conn.id} has 1 bridge and 2 free lanes but a 2nd bridge is not offered`);
  buildOnAFreshTurn();
  assert.ok(offered(), `${conn.id} has 2 bridges and 1 free lane but a 3rd bridge is not offered`);
  buildOnAFreshTurn();
  assert.ok(!offered(), `${conn.id} already carries 3 bridges but a 4th is still being offered`);
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

const passed = results.filter(r => r.ok).length;
const failed = results.length - passed;

console.log('');
console.log('-'.repeat(78));
console.log(
  `${passed}/${results.length} checks passed` +
    (failed ? `  —  FAILING: ${results.filter(r => !r.ok).map(r => r.id).join(', ')}` : '')
);
console.log('-'.repeat(78));
if (failed) {
  console.log('A FAIL is a live rules defect from the 25 July 2026 contract, not a broken');
  console.log('test. Re-run after each engine change to watch the tally move.');
}
console.log('');

process.exit(failed ? 1 : 0);
