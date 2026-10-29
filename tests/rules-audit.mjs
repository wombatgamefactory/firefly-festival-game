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
  completePublicGoal,
  completePrivateGoal,
  spendLuckyFish,
  prosperity,
  endTurn,
  checkEndGame,
  calculateFinalScores,
  getValidActions,
  getBridgeLanes,
  autoPlaceOwedRecruits,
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
// so a check about a recruit reports "no worker was owed" rather than silently
// reading undefined.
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

  // Prices come from the constant, not copies of it: BAL-14 moved the ladder
  // from 3/5/7 to 3/4/5, and a check that bakes the numbers in fails for a
  // balance change rather than a defect. What is under test here is that the
  // track is PER PLAYER — R1c below guards the ladder's actual values.
  const [first, second] = rules.LUCKY_FISH_COSTS;

  beginTurn(gs, 0);
  let before = gs.players[0].coins;
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  assert.strictEqual(before - gs.players[0].coins, first, `P0's FIRST fish did not cost ${first}`);

  beginTurn(gs, 0);
  before = gs.players[0].coins;
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  assert.strictEqual(before - gs.players[0].coins, second, `P0's SECOND fish did not cost ${second}`);

  beginTurn(gs, 1);
  before = gs.players[1].coins;
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);
  assert.strictEqual(
    before - gs.players[1].coins,
    first,
    `P1's FIRST fish did not cost ${first} — the price track is still shared across players`
  );

  assert.strictEqual(gs.players[0].fishPlaced, 2, 'P0.fishPlaced should be 2');
  assert.strictEqual(gs.players[1].fishPlaced, 1, 'P1.fishPlaced should be 1');
  assert.strictEqual(gs.players[0].fish, 1, 'P0 should have 1 fish left in supply');
});

check('R1c', 'the printed Lucky Fish ladder is 3 / 4 / 5 and every rung is worth using', () => {
  // The ONE place the ladder's values are written down; everything else reads
  // rules.LUCKY_FISH_COSTS. If the ladder is ever re-pitched, this is the check
  // that is supposed to fail.
  assert.deepStrictEqual(
    rules.LUCKY_FISH_COSTS, [3, 4, 5],
    'the Lucky Fish ladder drifted from the BAL-14 values'
  );

  // BAL-14's actual point: no rung may cost more than the extra main action it
  // buys, or that fish is dead weight nobody would ever spend — which is what
  // made the BAL-13 sacrifice a non-decision at every price down to 4 coins.
  // Valued the way the bot values them: an extra main action ~3 VP, a coin ~0.5.
  const ACTION_VP = 3, COIN_VP = 0.5;
  rules.LUCKY_FISH_COSTS.forEach((cost, i) => {
    assert.ok(
      cost * COIN_VP < ACTION_VP,
      `fish rung ${i + 1} costs ${cost} coins (${cost * COIN_VP} VP) for a ~${ACTION_VP} VP action — `
        + 'that rung is worth less than nothing to spend'
    );
  });

  // Ascending, or the track is not a track.
  for (let i = 1; i < rules.LUCKY_FISH_COSTS.length; i++) {
    assert.ok(
      rules.LUCKY_FISH_COSTS[i] > rules.LUCKY_FISH_COSTS[i - 1],
      'the Lucky Fish ladder must ascend'
    );
  }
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
// BAL-29 - PROSPERITY (5.5). A SIDE ACTION: place PROSPERITY.fishCost of your
// Lucky Fish on the board's Prosperity area and take PROSPERITY.coins. It spends
// the SAME ONE SIDE ACTION as claiming a goal, and leaves the MAIN action alone.
//
// This is a rewrite of BAL-19, which shipped the same payout as the fifth MAIN
// action. BAL-19 in turn replaced BAL-17's "discard a private goal for coins",
// which replaced BAL-13's fish sacrifice, which replaced 7.3's Crow. R2f is the
// check that no part of any of them survived.
//
// R2c is still the one that matters most, and BAL-29 MOVED IT ONE SLOT. Under
// BAL-19 the criterion was "spends the MAIN action and only that"; now it is
// "spends the SIDE action and only that". A single stray `mainActionDone = true`
// in prosperity() would pass every other check in this file and quietly be the
// old rule back.
//
// A third version - costing NO slot at all - was implemented, measured and
// rejected (see PROSPERITY in rules.js). It survives as the `freeAction` probe,
// which is why several checks below clear it explicitly rather than assuming.
//
// R2b carries the rule's whole reason for existing: the fish supply is the only
// throttle, so a player cannot take Prosperity more than fishMax times without a
// festival happening - and a festival spends a Sōrin off the end-game clock.
// That bound is what makes the end of the game structural rather than an appeal
// to Prosperity being a losing line.
//
// The numbers below come from rules.PROSPERITY everywhere EXCEPT R2e, which is
// the one place that asserts the printed values themselves (the B7a pattern).
// ===========================================================================

check('R2a', 'Prosperity pays out, takes a fish, and spends the SIDE action', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);

  const player = gs.players[0];
  const coinsBefore = player.coins;
  const fishBefore = player.fish;
  const opponentCoins = gs.players[1].coins;
  const handBefore = player.privateGoals.length;

  expectOk(() => prosperity(gs), 'take Prosperity');

  // Read the payout from the constant rather than baking it in: a check that
  // copies the number fails for a balance change rather than for a defect.
  assert.strictEqual(
    player.coins - coinsBefore, rules.PROSPERITY.coins,
    `the ${rules.PROSPERITY.coins}-coin payout was not made `
      + `(gained ${player.coins - coinsBefore})`
  );

  // The fish is the price, and it goes to the PROSPERITY AREA, not the Palace.
  assert.strictEqual(
    fishBefore - player.fish, rules.PROSPERITY.fishCost,
    `Prosperity should cost ${rules.PROSPERITY.fishCost} fish `
      + `(took ${fishBefore - player.fish})`
  );
  assert.strictEqual(
    player.fishProsperity, rules.PROSPERITY.fishCost,
    'the fish did not land on the Prosperity area'
  );
  assert.strictEqual(
    player.fishPlaced, 0,
    'Prosperity advanced fishPlaced - that counter is the PALACE, and the two '
      + 'areas are priced separately'
  );

  // The slot: side spent, main untouched.
  assert.strictEqual(gs.turnState.sideActionDone, true, 'the side action was not spent');
  assert.strictEqual(gs.turnState.mainActionDone, false, 'the MAIN action was spent');

  // Nothing else moved.
  assert.strictEqual(gs.players[1].coins, opponentCoins, "P1's purse moved");
  assert.strictEqual(player.privateGoals.length, handBefore, 'the hand moved');
});

check('R2b', 'the fish supply is the throttle - and it is the end-game guarantee', () => {
  const gs = newGame(2);
  const player = gs.players[0];
  const supply = player.fish;

  assert.ok(supply > 0, 'the test needs a player holding fish');

  // ONE A TURN, because it is the side action - and that falls out of the slot
  // with no counter anywhere. A second attempt in the same turn is refused.
  beginTurn(gs, 0);
  expectOk(() => prosperity(gs), 'the first Prosperity of the turn');
  expectThrow(() => prosperity(gs), 'a second Prosperity in the same turn');
  assert.ok(
    !getValidActions(gs, 0).some(a => a.type === 'prosperity'),
    'getValidActions() still offers Prosperity after the side action is spent'
  );

  // Spend the rest of the supply, one per turn.
  const uses = Math.floor(supply / rules.PROSPERITY.fishCost);
  for (let i = 1; i < uses; i++) {
    beginTurn(gs, 0);
    expectOk(() => prosperity(gs), `Prosperity on turn ${i + 1}`);
  }

  // ...and then it is dry. THIS is the end-game guarantee: without this throw a
  // table could take Prosperity forever and never advance a trigger. Note it is
  // carried by the FISH, not by the slot - the slot only caps the rate.
  beginTurn(gs, 0);
  assert.strictEqual(player.fish, 0, 'the fish supply did not run out as expected');
  expectThrow(() => prosperity(gs), 'Prosperity with no fish left');
  assert.ok(
    !getValidActions(gs, 0).some(a => a.type === 'prosperity'),
    'getValidActions() still offers Prosperity with no fish in hand'
  );

  // A NEW TURN DOES NOT REFILL IT. Only a festival does (R1b/R2i), and a
  // festival spends a Sorin. If this ever passes, the fish have become a
  // per-turn allowance rather than a resource and the guarantee is gone.
  beginTurn(gs, 0);
  assert.strictEqual(player.fish, 0, 'a new turn refilled the fish supply');
  expectThrow(() => prosperity(gs), 'Prosperity on a later turn with no fish');
});

check('R2c', 'Prosperity spends the SIDE action and leaves the MAIN action alone', () => {
  const gs = newGame(2);
  beginTurn(gs, 0);

  prosperity(gs);

  // THE criterion, one slot over from the BAL-19 check this replaces.
  assert.strictEqual(
    gs.turnState.mainActionDone, false,
    'Prosperity spent the MAIN action - BAL-29 took it off that list and it must not'
  );
  assert.strictEqual(
    gs.turnState.sideActionDone, true,
    'Prosperity did not spend the SIDE action - the no-slot version was measured '
      + 'and rejected, see PROSPERITY in rules.js'
  );

  // So the main action is still on the menu afterwards...
  const offered = getValidActions(gs, 0).map(a => a.type);
  assert.ok(
    offered.some(t => ['bridge', 'pagoda', 'festival', 'move3'].includes(t)),
    'no main action is offered after Prosperity - it must leave the main action intact'
  );
  // ...and no other SIDE action is.
  for (const t of ['completePublicGoal', 'completePrivateGoal', 'luckyFish']) {
    assert.ok(
      !offered.includes(t),
      `${t} is still offered after Prosperity spent the side action`
    );
  }

  // It is available to a player with a board full of options, not only to a
  // stuck one. The rule only works as a decision if a rich player is offered it
  // and declines - see balance-changes.md.
  const rich = newGame(2);
  beginTurn(rich, 0);
  rich.players[0].coins = 40;
  assert.ok(
    getValidActions(rich, 0).some(a => a.type === 'prosperity'),
    'Prosperity is gated on being poor - it must be offered to everyone'
  );
});

check('R2d', 'a Lucky Fish cannot BUY Prosperity at the Palace', () => {
  // 7.4: a Palace fish buys one of the four MAIN actions. Prosperity is not one
  // of them any more, so spendLuckyFish() must refuse it outright - paying 3
  // coins for a fish to gain 3 coins is the loop that has always been forbidden.
  const gs = newGame(2);
  beginTurn(gs, 0);
  expectThrow(() => spendLuckyFish(gs, 'prosperity'), 'a Palace fish buying Prosperity');

  // The BAL-19 gate on `pendingLuckyFishAction` is gone, and does not need
  // replacing: a Palace purchase has already closed the side action, so the slot
  // check refuses Prosperity for the right reason rather than a special-cased
  // one. Gating on the SLOT rather than on the flag is what makes that true.
  const mid = newGame(2);
  beginTurn(mid, 0);
  mid.players[0].coins = 40;
  spendLuckyFish(mid, MAIN_ACTIONS.MOVE_3);

  assert.ok(
    !getValidActions(mid, 0).some(a => a.type === 'prosperity'),
    'Prosperity is offered after a Palace fish already spent the side action'
  );
  expectThrow(() => prosperity(mid), 'Prosperity after the side action is spent');
});

check('R2g', 'the Prosperity BUTTON is gated on the SIDE action and on FISH', () => {
  // Dean, 26 July 2026: the engine was right and the button was wrong. The action
  // column's own list of main actions was written out by hand and never gained
  // 'prosperity' when BAL-19 added it, so the button stayed lit and clickable all
  // turn - the player pressed it, prosperity() threw, and nothing happened.
  //
  // BAL-29 moves which list it has to be on. It must now be on the SIDE list, or
  // the same defect comes straight back one slot over.
  if (!boardRender || typeof boardRender.getActionUnavailableReason !== 'function') {
    assert.fail('src/ui/board-render.js exports no getActionUnavailableReason()');
  }
  const reasonFor = (gs, id) => boardRender.getActionUnavailableReason(gs, id);

  // The button reads player.isHuman, so the check needs a human seat.
  const gs = createGame([
    { isHuman: true, name: 'Human' },
    { isHuman: false, name: 'Bot', aiDifficulty: 'easy' },
  ]);
  beginTurn(gs, 0);

  assert.strictEqual(reasonFor(gs, 'prosperity'), null,
    'Prosperity is unavailable on a fresh turn');

  // The MAIN action being spent must NOT close it - that is the whole change.
  gs.turnState.mainActionDone = true;
  assert.strictEqual(reasonFor(gs, 'prosperity'), null,
    'the Prosperity button died with the MAIN action - it is a side action now');

  // ...but the SIDE action being spent must.
  gs.turnState.sideActionDone = true;
  assert.ok(reasonFor(gs, 'prosperity'),
    'the Prosperity button is still live after the side action is spent');

  // No fish: dead, and for the right reason.
  beginTurn(gs, 0);
  gs.players[0].fish = 0;
  assert.ok(reasonFor(gs, 'prosperity'),
    'the Prosperity button is still live with no fish in hand');

  // Prosperity must NOT be on the engine's main-action list, or board-render
  // will grey it out off mainActionDone and undo the rule.
  assert.ok(
    !Object.values(rules.MAIN_ACTIONS).includes('prosperity'),
    'prosperity is back in rules.MAIN_ACTIONS - board-render.js gates that whole '
      + 'list on mainActionDone'
  );
});

check('R2h', 'the Palace and the Prosperity area have SEPARATE price tracks', () => {
  // BAL-29, decided explicitly (Dean, 8 Aug 2026). Fish on the Prosperity area
  // must not make the next Palace fish dearer, and must not satisfy private goal
  // #28 Fishy ("have all of your fish in the Palace").
  const gs = newGame(2);
  const player = gs.players[0];
  player.coins = 40;

  // One a turn now (R2b), so this takes two turns rather than two calls.
  beginTurn(gs, 0);
  prosperity(gs);
  beginTurn(gs, 0);
  prosperity(gs);
  beginTurn(gs, 0);

  assert.strictEqual(player.fishPlaced, 0, 'Prosperity moved the Palace counter');

  // The next Palace fish is still on the FIRST rung.
  const fishAction = getValidActions(gs, 0).find(a => a.type === 'luckyFish');
  assert.ok(fishAction, 'no Lucky Fish action offered with a fish still in hand');
  assert.strictEqual(
    fishAction.cost, rules.LUCKY_FISH_COSTS[0],
    `the Palace price moved to ${fishAction.cost} after two Prosperities - the `
      + 'tracks must be independent'
  );

  // #28 Fishy is not satisfied by fish sitting on the Prosperity area. Two of
  // the three fish are placed, but none of them in the Palace. Asked through
  // checkGoalCondition() with the card's own condition, so this fails if either
  // the metric or the card wiring drifts.
  assert.strictEqual(
    checkGoalCondition(gs, 0, { metric: 'allFishInPalace', op: '>=', value: 1 }),
    false,
    'private goal #28 Fishy counts Prosperity fish as being in the Palace'
  );
});

check('R2i', 'a festival returns fish from the PROSPERITY AREA too', () => {
  // The other half of R2b's guarantee: the fish supply is finite, and a festival
  // is the only thing that refills it. If Prosperity fish were destroyed instead,
  // the valve would cap at fishMax uses for the whole game and BAL-19's deadlock
  // measurements would come straight back.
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
  prosperity(gs);                     // caller: one fish on the Prosperity area
  beginTurn(gs, 1);
  prosperity(gs);                     // attendee: same
  // Prosperity and the Palace are the SAME side action (BAL-29), so the
  // attendee's Palace fish has to wait for their next turn. Both areas must end
  // up holding a fish, or this check cannot tell the two clears apart.
  beginTurn(gs, 1);
  spendLuckyFish(gs, MAIN_ACTIONS.BUILD_BRIDGE);   // ...and one in the Palace

  assert.ok(gs.players[0].fishProsperity > 0, 'the caller has no fish on Prosperity');
  assert.ok(gs.players[1].fishProsperity > 0, 'the attendee has no fish on Prosperity');
  assert.ok(gs.players[1].fishPlaced > 0, 'the attendee has no fish in the Palace');

  beginTurn(gs, 0);
  holdFestival(gs, festival);

  for (const p of gs.players) {
    assert.strictEqual(p.fishProsperity, 0,
      `${p.name}.fishProsperity was not cleared by the festival`);
    assert.strictEqual(p.fishPlaced, 0,
      `${p.name}.fishPlaced was not cleared by the festival`);
    assert.strictEqual(p.fish, p.fishMax,
      `${p.name} did not get ALL of their fish back (${p.fish} of ${p.fishMax})`);
  }
});

check('R2e', 'the printed terms: 3 coins for 1 fish, a side action, no per-game cap', () => {
  // The ONE place the values themselves are written down; everything else reads
  // rules.PROSPERITY. If either is ever re-pitched, this is the check that is
  // supposed to fail.
  assert.strictEqual(rules.PROSPERITY.coins, 3, 'Prosperity should pay 3 coins');
  assert.strictEqual(rules.PROSPERITY.fishCost, 1, 'Prosperity should cost 1 fish');

  // 3 coins is the first Lucky Fish rung, and BAL-29 makes that relationship
  // sharper than BAL-19 did: one fish placed on the Prosperity area pays for
  // exactly one fish at the Palace. A broke player holding two fish can always
  // convert one into an action. Re-price either side without the other and that
  // stops being true.
  assert.strictEqual(
    rules.PROSPERITY.coins, rules.LUCKY_FISH_COSTS[0],
    `Prosperity pays ${rules.PROSPERITY.coins} but the first fish rung costs `
      + `${rules.LUCKY_FISH_COSTS[0]} - they are priced to match`
  );

  // The fish supply must be able to pay for it at all, or the rule is dead on
  // arrival for every player at setup.
  assert.ok(
    rules.STARTING_RESOURCES.fish >= rules.PROSPERITY.fishCost,
    `Prosperity costs ${rules.PROSPERITY.fishCost} fish but a player starts with `
      + `${rules.STARTING_RESOURCES.fish}`
  );

  // It is a SIDE action, and it is not a main one.
  assert.strictEqual(
    rules.SIDE_ACTIONS.PROSPERITY, 'prosperity',
    'Prosperity is missing from rules.SIDE_ACTIONS'
  );
  assert.ok(
    !Object.values(rules.MAIN_ACTIONS).includes('prosperity'),
    'Prosperity is still listed as a MAIN action - BAL-29 took it off that list'
  );
  assert.strictEqual(
    rules.BONUS_ACTIONS, undefined,
    'rules.BONUS_ACTIONS survives - the no-slot version was rejected and its '
      + 'action category went with it'
  );

  // The rejected no-slot arm must be OFF in a committed build. It is kept as a
  // probe so a future re-measurement has something to compare against; left on,
  // it silently reverts the rule.
  assert.strictEqual(
    rules.PROSPERITY.freeAction, false,
    'PROSPERITY.freeAction is on - that is the measured-and-rejected no-slot arm'
  );

  // No per-game cap anywhere on the player: the gate is the fish supply and
  // nothing else. A counter used as a LIMIT would be a rule change.
  // `fishProsperity` is deliberately not in this list - it is a location, not a
  // cap, and it is cleared by every festival.
  const gs = newGame(2);
  for (const player of gs.players) {
    for (const key of ['prosperityUsed', 'prosperityRemaining', 'coinsTaken']) {
      assert.ok(!(key in player), `${player.name}.${key} exists - a per-game cap crept in`);
    }
    assert.strictEqual(
      player.fishProsperity, 0,
      `${player.name}.fishProsperity should start at 0`
    );
  }
});

check('R2f', 'the Crow, the fish sacrifice AND the goal bin are gone entirely', () => {
  // Three rescue valves have now been deleted in turn: 7.3's Crow (BAL-13), the
  // fish sacrifice that replaced it (BAL-17), and the private-goal bin that
  // replaced that (BAL-19). Anything still exported or still seeded on a player
  // is a half-removal, which is worse than either state.
  for (const name of ['takeCrowGoal', 'spendCoinsReturnCrow', 'sacrificeFish',
                      'discardPrivateGoal']) {
    assert.strictEqual(
      typeof engine[name], 'undefined',
      `${name}() is still exported from src/engine/game.js`
    );
  }
  assert.strictEqual(rules.CROW, undefined, 'rules.CROW survives');
  assert.strictEqual(rules.crowPenalty, undefined, 'rules.crowPenalty() survives');
  assert.strictEqual(rules.FISH_SACRIFICE, undefined, 'rules.FISH_SACRIFICE survives');
  assert.strictEqual(rules.GOAL_DISCARD_COINS, undefined, 'rules.GOAL_DISCARD_COINS survives');

  const gs = newGame(2);
  assert.ok(!('crowHolder' in gs), 'gameState.crowHolder still exists');
  assert.ok(
    !('goalDiscardDone' in gs.turnState),
    'turnState.goalDiscardDone survives - the gate on a deleted action'
  );
  for (const player of gs.players) {
    for (const key of ['crows', 'holdsKarasu', 'fishSacrificed', 'privateGoalsDiscarded']) {
      assert.ok(!(key in player), `${player.name}.${key} still exists`);
    }
    // fishMax is deliberately KEPT (private goals #26 and #28 read it), and with
    // nothing left to lower it, it must equal the starting count for everyone.
    assert.strictEqual(
      player.fishMax, rules.STARTING_RESOURCES.fish,
      `${player.name}.fishMax is ${player.fishMax} - nothing should move it any more`
    );
  }

  // The action offered in their place, and nothing left behind on the menu.
  const offered = getValidActions(gs, 0).map(a => a.type);
  for (const dead of [/crow/i, /sacrific/i, /discard/i]) {
    assert.ok(
      !offered.some(t => dead.test(t)),
      `getValidActions() still offers ${offered.filter(t => dead.test(t)).join(', ')}`
    );
  }
  assert.ok(offered.includes('prosperity'), 'Prosperity is not offered at all');

  // Exactly ONE offer - it takes no parameters, so a list of them would mean the
  // menu is being built per card or per island by mistake.
  assert.strictEqual(
    offered.filter(t => t === 'prosperity').length, 1,
    'Prosperity is offered more than once'
  );

  // No end-game penalty field on the breakdown the end screen renders.
  calculateFinalScores(gs);
  for (const player of gs.players) {
    assert.strictEqual(
      player.endGame.crowPenalty, undefined,
      `${player.name}.endGame.crowPenalty survives - the end screen row is deleted`
    );
  }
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
// R5 — a trigger starts the end; the ROUND IS THEN PLAYED OUT so that every
// player finishes the game having taken the same number of turns (BAL-27,
// 7 August 2026). This restores the D12 behaviour the 25 July R5 had reversed;
// what makes it safe is that the Sorin supply is now a clock rather than a
// stock, so the players after the trigger are not left without seals.
// ===========================================================================

check('R5', 'a trigger plays the round out and everyone ends on equal turns', () => {
  for (const playerCount of [2, 3, 4]) {
    // Fire the trigger from every seat in turn: the number of turns still owed
    // depends on where in the round it goes off, which is exactly the part an
    // off-by-one would get wrong.
    for (let seat = 0; seat < playerCount; seat++) {
      const gs = newGame(playerCount);
      const label = `${playerCount}p, trigger on seat ${seat}`;

      // Walk to the triggering seat so turnCount reflects a real round in
      // progress rather than a hand-set index.
      for (let i = 0; i < seat; i++) endTurn(gs);
      assert.strictEqual(gs.currentPlayerIndex, seat, `${label}: harness failed to reach the seat`);

      gs.sorinSupply = 0;               // end-game trigger 1
      checkEndGame(gs);
      assert.ok(gs.endGameTriggered, `${label}: the end-game trigger did not fire`);
      assert.strictEqual(gs.gameOver, false, `${label}: gameOver was set before the turn had even ended`);
      assert.strictEqual(
        gs.finalTurnsRemaining,
        playerCount - seat,
        `${label}: wrong number of turns owed — the triggering player plus every seat after them`
      );

      // Every seat after the triggering one is still owed a turn.
      for (let remaining = playerCount - seat; remaining > 1; remaining--) {
        endTurn(gs);
        assert.strictEqual(
          gs.gameOver,
          false,
          `${label}: the game ended with ${remaining - 1} turn(s) of the round still owed`
        );
      }

      const turnsBefore = gs.turnCount;
      endTurn(gs);                      // the last seat of the round finishes
      assert.strictEqual(
        gs.gameOver,
        true,
        `${label}: the round finished and the game carried on`
      );
      assert.strictEqual(
        (turnsBefore + 1) % playerCount,
        0,
        `${label}: the game ended part-way through a round — turns are not equal`
      );
      assert.ok(gs.gameOverReason, `${label}: gameOver is set but gameOverReason is null`);
      assert.ok(gs.finalScoresApplied, `${label}: the game ended without final scoring being applied`);
    }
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
  //
  // BAL-8 draws the starter island at random, so which connections P0 can build
  // from varies game to game — requiring a W-crossing lane to sit next to the
  // drawn start failed on roughly a quarter of draws. Find the geometry first,
  // then seat a worker on it.
  let conn = null;
  let lane = null;
  for (const c of gs.board.connections) {
    const crossing = getBridgeLanes(gs, c.id)
      .find(cells => cells.some(cell => wCells.has(`${cell.x},${cell.y}`)));
    if (crossing) { conn = c; lane = crossing; break; }
  }
  assert.ok(conn, 'harness bug: no lane on this board crosses a W tile at all');
  if ((gs.islands[conn.from].workers[0] || 0) === 0 && (gs.islands[conn.to].workers[0] || 0) === 0) {
    gs.islands[conn.from].workers[0] = 1;
  }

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

// R12 (Dean, 26 July 2026) REPLACES the over-cap ruling the old R8b check locked
// in. The 2 workers from a medium island's pagoda reward go ONTO THAT ISLAND
// while it has room under its worker cap (all players counted); whatever does not
// fit is owed to a START island, the player choosing per worker. The island may
// never end up above its cap.
//
// Driven at all three room levels, because the arithmetic is the whole rule.
check('R12', 'a pagoda recruit reward fills its own island to the cap and owes the rest to a start island', () => {
  // room, workers already there (P0/P1), expected: seated here / owed
  const CASES = [
    { label: 'room for both', workers: { 0: 1, 1: 1 }, seated: 2, owed: 0 },
    { label: 'room for one',  workers: { 0: 2, 1: 1 }, seated: 1, owed: 1 },
    { label: 'room for none', workers: { 0: 2, 1: 2 }, seated: 0, owed: 2 },
  ];

  for (const c of CASES) {
    const gs = newGame(2);
    clearWorkers(gs);
    const islandId = gs.board.islands.find(i => !i.isStarter).id;

    // SMALL, so the cap is 4 and each case above lands on a different branch.
    gs.islands[islandId].tile = {
      isStarter: false, size: 'small', vp: 1, image: 'island_small_1.png',
      reward: { type: 'recruit', amount: 2 },
    };
    setWorkers(gs, islandId, c.workers);
    beginTurn(gs, 0);

    const mineBefore = gs.islands[islandId].workers[0] || 0;
    const totalBefore = Object.values(gs.islands[islandId].workers).reduce((a, b) => a + (b || 0), 0);
    const supplyBefore = gs.players[0].workersInPersonalSupply;

    buildPagoda(gs, islandId);

    const landed = (gs.islands[islandId].workers[0] || 0) - mineBefore;
    const total = Object.values(gs.islands[islandId].workers).reduce((a, b) => a + (b || 0), 0);

    assert.strictEqual(landed, c.seated,
      `${c.label}: ${landed} workers landed on ${islandId} (cap 4, ${totalBefore} already there), expected ${c.seated}`);
    assert.ok(total <= 4,
      `${c.label}: ${islandId} ended on ${total} workers, over its cap of 4 — no reward may exceed a cap`);
    assert.strictEqual(supplyBefore - gs.players[0].workersInPersonalSupply, c.seated,
      `${c.label}: the seated workers did not come out of the personal supply`);
    assert.strictEqual(gs.turnState.pendingStartIslandRecruit, c.owed,
      `${c.label}: owed ${gs.turnState.pendingStartIslandRecruit} start-island workers, expected ${c.owed}`);
    assert.strictEqual(gs.turnState.pendingBridgeRecruit, null,
      `${c.label}: a pagoda reward must never become a bridge-island recruit`);
  }
});

// The overflow, resolved by the engine's headless placer — what the bots use.
check('R12b', 'autoPlaceOwedRecruits() puts the overflow on a start island, not past a cap', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const islandId = gs.board.islands.find(i => !i.isStarter).id;
  gs.islands[islandId].tile = {
    isStarter: false, size: 'small', vp: 1, image: 'island_small_1.png',
    reward: { type: 'recruit', amount: 2 },
  };
  setWorkers(gs, islandId, { 0: 2, 1: 2 });    // full: cap 4, so both overflow
  beginTurn(gs, 0);

  const supplyBefore = gs.players[0].workersInPersonalSupply;
  buildPagoda(gs, islandId);

  const placedOn = autoPlaceOwedRecruits(gs);

  assert.strictEqual(placedOn.length, 2, `placed ${placedOn.length} workers, expected 2`);
  for (const id of placedOn) {
    assert.ok(gs.islands[id].isStarter, `worker was placed on ${id}, which is not a start island`);
  }
  assert.strictEqual(gs.players[0].workersInPersonalSupply, supplyBefore - 2,
    'the placed workers did not come out of the personal supply');
  assert.strictEqual(gs.turnState.pendingStartIslandRecruit, 0,
    'the owed-recruit flag survived placement, so the workers could be placed twice');
  assert.strictEqual(
    Object.values(gs.islands[islandId].workers).reduce((a, b) => a + (b || 0), 0), 4,
    `${islandId} was pushed past its cap of 4 by the placer`
  );
});

// The cap counts EVERY player's workers, so an opponent crowding the island is
// what pushes your own reward off it. Split case, deliberately: 1 seated, 1 owed.
check('R12c', 'opponents\' workers count towards the room a recruit reward has', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const islandId = gs.board.islands.find(i => !i.isStarter).id;
  gs.islands[islandId].tile = {
    isStarter: false, size: 'medium', vp: 3, image: 'island_medium_1.png',
    reward: { type: 'recruit', amount: 2 },
  };
  // Medium, cap 5: P0 has the 1 worker it needs to build, P1 has 3. Room for 1.
  setWorkers(gs, islandId, { 0: 1, 1: 3 });
  beginTurn(gs, 0);

  buildPagoda(gs, islandId);

  assert.strictEqual(gs.islands[islandId].workers[0], 2,
    `P0 should hold 2 workers on ${islandId} — 1 already there plus the single one that fits`);
  assert.strictEqual(gs.turnState.pendingStartIslandRecruit, 1,
    'the worker that did not fit was not owed to a start island');
  assert.strictEqual(
    Object.values(gs.islands[islandId].workers).reduce((a, b) => a + (b || 0), 0), 5,
    `${islandId} should be exactly at its cap of 5`
  );
});

check('R7b', 'the two recruit flags start clean and stay distinct', () => {
  // R7 renamed pendingRecruit and split the destinations in two: a start-island
  // debt and a bridge-island debt, which are never interchangeable. BAL-13
  // deleted the §7.3 side action that used to be the start-island source, so a
  // pagoda tile's overflow (R12) is the only one left — but the SHAPE of the two
  // flags is what this checks, and every recruit path in the game depends on it.
  const gs = newGame(2);
  clearWorkers(gs);
  const islandId = gs.board.islands.find(i => !i.isStarter).id;
  gs.islands[islandId].tile = {
    isStarter: false, size: 'small', vp: 1, image: 'island_small_1.png',
    reward: { type: 'recruit', amount: 2 },
  };
  setWorkers(gs, islandId, { 0: 2, 1: 2 });    // full: cap 4, so both overflow
  beginTurn(gs, 0);

  assert.strictEqual(
    gs.turnState.pendingStartIslandRecruit,
    0,
    'turnState.pendingStartIslandRecruit is missing from a fresh turn state (R7 renames pendingRecruit)'
  );
  assert.strictEqual(gs.turnState.pendingBridgeRecruit, null, 'turnState.pendingBridgeRecruit should start as null');

  buildPagoda(gs, islandId);
  assert.strictEqual(
    gs.turnState.pendingStartIslandRecruit,
    2,
    'a recruit reward with no room on its own island did not owe 2 workers on a start island'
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
        // R12 (Dean, 26 July 2026): the workers go onto THIS island while it has
        // room under its cap. The island here holds a single worker and is medium
        // (cap 5), so both fit and nothing is owed. The room-limited cases are
        // R12/R12c below.
        assert.strictEqual(
          landedOnIsland, expected.amount,
          `${tile.image}: put ${landedOnIsland} workers on the island, expected ${expected.amount} — it has room for both`
        );
        assert.strictEqual(
          supplyBefore - player.workersInPersonalSupply, expected.amount,
          `${tile.image}: the workers did not come out of the personal supply`
        );
        assert.strictEqual(
          gainedRecruits, 0,
          `${tile.image}: also owed ${gainedRecruits} start-island workers, but the island had room for every one`
        );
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
// B2 — the number of bridges touching the island must be >= the pagoda's
// height. Count bridge pieces, not segments and not neighbours; all owners
// count. See B2c/B2d below for the two edges.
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
// B2c — Dean, 26 July 2026: B2 counts UNIQUE BRIDGE PIECES, and *"the length of
// these bridges is not relevant"*. B10 lets three bridges stack on one island
// pair; that is three bridges for B2, not one, so doubling up a crossing is a
// legitimate way to legalise a taller pagoda. It is a count of what touches the
// island, not of how many directions it can be reached from.
//
// This reverses the 25 July reading, which counted distinct neighbouring
// islands. Dean's bug report of 26 July (Daiko: 5 floors, 5 bridges, only 3
// neighbours) is the case that settled it.
// ===========================================================================

check('B2c', 'three bridges stacked on ONE connection count as three for B2', () => {
  const { gs, islandId } = gameWithHub(3);
  clearWorkers(gs);
  setTile(gs, islandId, { size: 'small', vp: 2 });   // min height 1, so B1 is satisfied
  setWorkers(gs, islandId, { 0: 1 });
  setFloors(gs, islandId, 0, 3);

  // Three bridge PIECES, all on the same island pair — one neighbour, and one
  // of them long enough to prove cells are not what is being counted.
  const conns = connectionsTouching(gs, islandId);
  addBridge(gs, conns[0].id, 0, ['w1', 'w2', 'w3', 'w4']);
  addBridge(gs, conns[0].id, 0);
  addBridge(gs, conns[0].id, 0);
  beginTurn(gs, 0);

  // getValidActions() must agree — it is what the bot and the UI read.
  assert.ok(
    getValidActions(gs, 0).some(a => a.type === 'festival' && a.islandId === islandId),
    'getValidActions() withheld a festival the engine accepts on B2 grounds'
  );

  expectOk(
    () => holdFestival(gs, islandId),
    '3-floor pagoda served by 3 bridges all on the same connection'
  );
});

// ===========================================================================
// B2d — the counterpart: one bridge is one bridge however long it is, so a
// single 4-cell crossing does NOT satisfy a 3-floor pagoda.
// ===========================================================================

check('B2d', 'a long bridge still counts once for B2', () => {
  const { gs, islandId } = gameWithHub(3);
  clearWorkers(gs);
  setTile(gs, islandId, { size: 'small', vp: 2 });
  setWorkers(gs, islandId, { 0: 1 });
  setFloors(gs, islandId, 0, 3);

  const conns = connectionsTouching(gs, islandId);
  addBridge(gs, conns[0].id, 0, ['w1', 'w2', 'w3', 'w4']);   // 4 cells, 1 bridge
  beginTurn(gs, 0);

  expectThrow(
    () => holdFestival(gs, islandId),
    '3-floor pagoda served by one 4-cell bridge',
    /bridge/i
  );
  assert.strictEqual(
    gs.islands[islandId].pagoda.sorinCapped,
    false,
    'the rejected festival still sealed the island'
  );
});

// ===========================================================================
// HUBS — Dean, 25 July 2026: the Hubs goal counts the NUMBER OF BRIDGES from an
// island, "rather than the length of the bridges". So a 4-cell bridge counts
// once, not four times.
//
// Since the 26 July B2 ruling this is the SAME counting rule as B2 above —
// bridges, not cells, not neighbours — differing only in whose bridges are
// counted: B2 takes every owner's, Hubs only the player's own.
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

  // Two bridges of ours STACKED on one connection count as 2 — the literal
  // reading of "number of bridges", and since the 26 July B2 ruling it is also
  // consistent with the festival requirement, which counts stacked bridges
  // separately too. Nothing in the game counts distinct neighbours.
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

  // The rates come from the constants, not from copies of them: BAL-4 changed
  // both the tile ladder and the Firefly rate, and a check that hard-codes the
  // arithmetic just has to be rewritten every time the balance moves. What is
  // under test here is WHICH WORKERS COUNT, not what they are worth.
  const vp = 2;
  const perWorker = rules.FESTIVAL.fireflyBonusPerWorker;
  setTile(gs, festival, { size: 'small', vp });
  setWorkers(gs, festival, { 0: 2, 1: 1 });   // 3 workers on the island itself
  setWorkers(gs, neighbour, { 1: 2 });        // 2 more one bridge away
  setFloors(gs, festival, 0, 1);              // small needs 1 floor
  addBridge(gs, conn.id, 0);                  // and 1 bridge; also makes `neighbour` adjacent
  beginTurn(gs, 0);

  const before = scores(gs);
  holdFestival(gs, festival);
  const gained = delta(before, scores(gs));

  // P0: 2 workers + 1 floor + 1 bridge = 4 pieces, at the tile rate
  // Firefly (caller only): 3 workers here + 2 next door, at the flat rate
  // Sōrin Bonus (caller only): the top rung, since this is the game's first
  // festival. Read from the ladder for the same reason the rates above are.
  const expectedIsland = 4 * vp;
  const expectedFirefly = (3 + 2) * perWorker;
  const expectedSorin = rules.festivalSorinBonus(0);
  const expectedTotal = expectedIsland + expectedFirefly + expectedSorin;
  assert.strictEqual(
    gained[0],
    expectedTotal,
    `the caller gained ${gained[0]} VP, expected ${expectedTotal} ` +
      `(${expectedIsland} island + ${expectedFirefly} firefly + ${expectedSorin} sōrin bonus). ` +
      `${gained[0] === expectedIsland + 2 * perWorker + expectedSorin ? 'The 3 workers on the festival island itself are missing from the Firefly Bonus.' : ''}`
  );
  assert.strictEqual(gained[1], vp, `P1 gained ${gained[1]} VP, expected ${vp} (1 worker at the tile rate)`);
});

// ===========================================================================
// SŌRIN BONUS (Dean, 7 August 2026) — the caller of a festival takes a bonus
// that falls with every festival the TABLE holds: 10 / 8 / 6 / 5 / 4 / 3 / 2 /
// 1 / 0, one shared ladder at every player count.
//
// Three separate things have to hold and each has its own way of going wrong:
// the ladder's shape, that it steps per-TABLE rather than per-player, and that
// running off the end pays 0 rather than crashing or wrapping.
// ===========================================================================

check('SB1', 'the Sōrin Bonus ladder is 10/8/6/5/4/3/2/1/0 and pays 0 past the end', () => {
  assert.deepStrictEqual(
    rules.FESTIVAL.sorinBonusLadder,
    [10, 8, 6, 5, 4, 3, 2, 1, 0],
    'the Sōrin Bonus ladder drifted from the 7 August 2026 ruling'
  );

  const ladder = rules.FESTIVAL.sorinBonusLadder;
  for (let i = 0; i < ladder.length; i++) {
    assert.strictEqual(
      rules.festivalSorinBonus(i), ladder[i],
      `festivalSorinBonus(${i}) disagrees with the ladder it is meant to read`
    );
  }

  // A 6-player game holds up to 15 festivals against a 9-rung ladder, so the
  // tail is reached in real play — it must be a flat 0, not undefined (which
  // would poison a score with NaN) and not a wrap back to 10.
  for (const past of [ladder.length, ladder.length + 1, 20, 100]) {
    assert.strictEqual(
      rules.festivalSorinBonus(past), 0,
      `festival ${past + 1} paid a bonus; past the ladder every festival pays 0`
    );
  }
});

check('SB2', 'the Sōrin Bonus steps down per TABLE, not per player, and only pays the caller', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const ladder = rules.FESTIVAL.sorinBonusLadder;

  // Two festivals on two different islands, called by DIFFERENT players. If the
  // ladder were per player, P1's festival would pay the top rung again.
  const targets = gs.board.connections
    .filter(c => !isStarter(gs, c.to))
    .filter((c, i, all) => all.findIndex(o => o.to === c.to) === i)
    .slice(0, 2);
  assert.ok(targets.length === 2, 'harness bug: need 2 distinct non-starter festival islands');

  const gained = [];
  for (let n = 0; n < 2; n++) {
    const caller = n;                      // P0 calls the first, P1 the second
    const island = targets[n].to;
    setTile(gs, island, { size: 'small', vp: 2 });
    setWorkers(gs, island, { [caller]: 1 });
    setFloors(gs, island, caller, 1);
    addBridge(gs, targets[n].id, caller);
    beginTurn(gs, caller);

    const before = scores(gs);
    holdFestival(gs, island);
    gained.push(delta(before, scores(gs)));
  }

  // Everything except the bonus is identical between the two festivals (1 worker
  // + 1 floor + 1 bridge at 2 VP, and 1 worker of firefly), so the whole of the
  // difference in the callers' takes is the ladder stepping down.
  const step = ladder[0] - ladder[1];
  assert.strictEqual(
    gained[0][0] - gained[1][1], step,
    `the second festival's caller took ${gained[1][1]} against the first's ${gained[0][0]}; ` +
      `the ladder should have cost them ${step} VP. A per-player ladder would show 0 here.`
  );

  // And the non-caller takes none of it either time.
  assert.strictEqual(gained[0][1], 0, 'a player who did not call the festival was paid a Sōrin Bonus');

  assert.strictEqual(gs.festivalsHeld, 2, `festivalsHeld is ${gs.festivalsHeld} after 2 festivals`);
});

// ===========================================================================
// BAL-4 — the tile ladder and the size table must agree.
//
// Festival scoring reads the TILE's `vp`, but the bots, the renderer and the
// festival-eligibility rules read ISLAND_SIZES.vpPerPiece. Nothing forces the
// two to match, so a half-applied balance change would silently pay one rate
// and display another.
// ===========================================================================

check('BAL-4', 'every island tile scores exactly its size\'s vpPerPiece (flat 1 / 2 / 4)', () => {
  assert.deepStrictEqual(
    Object.fromEntries(Object.entries(rules.ISLAND_SIZES).map(([s, v]) => [s, v.vpPerPiece])),
    { small: 1, medium: 2, large: 4 },
    'ISLAND_SIZES.vpPerPiece drifted from the BAL-4a 1/2/4 ladder'
  );
  for (const [size, variants] of Object.entries(ISLAND_TILES)) {
    const expected = rules.ISLAND_SIZES[size].vpPerPiece;
    for (const tile of variants) {
      assert.strictEqual(
        tile.vp, expected,
        `${tile.image} prints ${tile.vp} VP but a ${size} island is worth ${expected} — ` +
          `boards.js and rules.js disagree, so festivals and the UI would show different rates`
      );
    }
  }
  assert.strictEqual(
    rules.FESTIVAL.fireflyBonusPerWorker, 1,
    'the Firefly Bonus drifted from the BAL-31 rate of 1 VP per worker'
  );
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
// BAL-28 — seat compensation is EXACTLY ONE currency, chosen by board side.
// 12-island (1 starter, 2-3p) pays in workers and flat coins; 18-island
// (2 starters, 4-6p) pays in coins and flat workers. Both at once would double
// the dose, and the measurement says either one alone is already enough to
// overshoot if it is mistuned.
// ===========================================================================

check('BAL-28', 'seat compensation is coins OR workers, never both, never neither', () => {
  const { coins, coinsPerSeatStep } = rules.STARTING_RESOURCES;

  assert.ok(
    coinsPerSeatStep > 0,
    `coinsPerSeatStep is ${coinsPerSeatStep} — BAL-28 needs a positive step or the 18-island board has no seat compensation at all`
  );

  for (const playerCount of [2, 3, 4, 5, 6]) {
    const gs = newGame(playerCount);
    const purses = gs.players.map(p => p.coins);
    const onBoard = gs.players.map((unused, i) =>
      Object.values(gs.islands)
        .reduce((n, isl) => n + ((isl.workers && isl.workers[i]) || 0), 0));

    const coinsRamp = purses.some(c => c !== purses[0]);
    const workersRamp = onBoard.some(w => w !== onBoard[0]);

    assert.ok(
      coinsRamp !== workersRamp,
      `${playerCount}p: seat compensation is ${coinsRamp && workersRamp ? 'BOTH coins and workers' : 'NEITHER coins nor workers'} ` +
        `(purses ${purses.join('/')}, workers on board ${onBoard.join('/')})`
    );

    // Whichever currency is in play must rise monotonically with seat index —
    // compensation that is not monotonic is not compensation.
    const ramp = coinsRamp ? purses : onBoard;
    for (let i = 1; i < ramp.length; i++) {
      assert.ok(
        ramp[i] > ramp[i - 1],
        `${playerCount}p: seat ${i} is not compensated above seat ${i - 1} (${ramp.join('/')})`
      );
    }

    if (coinsRamp) {
      // The big board: the step is exactly coinsPerSeatStep off the base purse.
      const want = gs.players.map((unused, i) => coins + i * coinsPerSeatStep);
      assert.deepStrictEqual(
        purses, want,
        `${playerCount}p: coin ladder is ${purses.join('/')}, expected ${want.join('/')}`
      );
      // ...and every player still owns the same 12 workers.
      assert.ok(
        onBoard.every(w => w === onBoard[0]),
        `${playerCount}p: the coin board also ramped workers (${onBoard.join('/')}) — that is a double dose`
      );
    }
  }
});

// ===========================================================================
// SETUP — a player owns 12 workers: 4 on the board (2 per starter island) and 8
// left in the personal supply. Bug found 26 July 2026: createGame() subtracted
// the 4 starting workers from `workersInSupply`, which ALREADY excludes them, so
// everybody began on 4 in supply instead of 8 and ran dry after two recruits.
// ===========================================================================

check('SETUP', 'starting workers match the starter count and the two-player split', () => {
  const { workerOnBoard, workersInSupply, startWorkersFirstSeat } = rules.STARTING_RESOURCES;
  assert.strictEqual(
    workerOnBoard + workersInSupply, 12,
    `STARTING_RESOURCES splits ${workerOnBoard} + ${workersInSupply} workers, which is not the 12 a player owns`
  );

  // BAL-8: starters are DRAWN, one on the small board and two on the big one,
  // so this asserts the count rather than the identity of S1/S2.
  const expectedStarters = { 2: 1, 3: 1, 4: 2, 6: 2 };

  for (const playerCount of [2, 3, 4, 6]) {
    const gs = newGame(playerCount);
    const starters = gs.board.islands.filter(i => gs.islands[i.id].isStarter);
    assert.strictEqual(
      starters.length, expectedStarters[playerCount],
      `${playerCount}p on ${gs.board.name} drew ${starters.length} starter islands, expected ${expectedStarters[playerCount]}`
    );
    assert.strictEqual(
      starters.length, gs.board.starterCount,
      `${gs.board.name} drew ${starters.length} starters but declares starterCount ${gs.board.starterCount}`
    );

    for (const player of gs.players) {
      const onBoard = Object.values(gs.islands)
        .reduce((sum, island) => sum + (island.workers[player.id] || 0), 0);

      // BAL-9: the worker progression by seat applies only where there is a
      // SINGLE starter island (the 12-island board). With two starters extra
      // workers dilute across both and the progression backfires, so those
      // counts place the flat workerOnBoard — see the note in createGame().
      const expectedOnBoard = starters.length === 1
        ? startWorkersFirstSeat + player.id
        : workerOnBoard;
      assert.strictEqual(onBoard, expectedOnBoard,
        `${playerCount}p: ${player.name} (seat ${player.id}) starts with ${onBoard} workers on the board, expected ${expectedOnBoard}`);

      // Every starting worker is on a STARTER island, never anywhere else.
      const offStarter = Object.values(gs.islands)
        .filter(i => !i.isStarter)
        .reduce((sum, i) => sum + (i.workers[player.id] || 0), 0);
      assert.strictEqual(offStarter, 0,
        `${playerCount}p: ${player.name} starts with ${offStarter} workers off the starter island(s)`);

      // A player always OWNS 12, however the split falls.
      // Race mode adds a third place a worker can be: on a race goal card.
      const owned = onBoard + player.workersInPersonalSupply + (player.workersOnGoals || 0);
      assert.strictEqual(owned, 12,
        `${playerCount}p: ${player.name} owns ${owned} workers in total, expected 12`);
    }
  }
});

// ===========================================================================
// B6 — the 12-island (2-3 player) game deals Small 4 / Medium 3 / Large 3.
// ===========================================================================

check('B6', 'a 2-3 player game deals 5 small, 3 medium and 3 large island tiles', () => {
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
      { small: 5, medium: 3, large: 3 },
      // BAL-8: the small board dropped from two starters to one, and the freed
      // position takes an extra Small tile — 11 tiles for 11 non-starter islands.
      `${playerCount}p dealt ${JSON.stringify(counts)}, expected {"small":5,"medium":3,"large":3}`
    );
  }
});

// ===========================================================================
// B7 — the island-group ladder (BAL-20, Dean 26 July 2026).
//
// REVERTED to the ladders printed on the two boards. BAL-2 raised the floor to 6
// and BAL-5 rescaled the rungs, both measured against the longest simple PATH;
// BAL-15 then redefined the number as the largest connected GROUP, which runs
// about two islands larger for the same network, and the ladders never moved.
// Re-measured against the group rule the printed originals are the better fit,
// so both are back:
//   12-island: 4/6/8/9/10/12  -> 5/10/15/20/30/40
//   18-island: 4/6/8/10/12/14 -> 5/10/15/20/30/40
// The check asserts the printed constants AND that calculateFinalScores() pays
// exactly what the board's own table says, so the two can never drift apart.
// ===========================================================================

check('B7a', 'the group ladders are the printed VP column on both boards', () => {
  assert.deepStrictEqual(
    boards.BOARD_12.chainBonusTable,
    [[4, 5], [6, 10], [8, 15], [9, 20], [10, 30], [12, 40]],
    '12-island group table drifted from the printed ladder'
  );
  // BAL-26: the 18-island THRESHOLDS moved to 6/8/10/11/12/14 — the 12-island
  // ladder shifted by two — after BAL-25's sixteen extra connections made every
  // island group about two longer on this map. The VP column is still BAL-20's.
  assert.deepStrictEqual(
    boards.BOARD_18.chainBonusTable,
    [[6, 5], [8, 10], [10, 15], [11, 20], [12, 30], [14, 40]],
    '18-island group table drifted from the BAL-26 ladder'
  );
  // Both boards pay the same VP column, rung for rung — only the thresholds
  // differ, which is what makes the two ladders one design rather than two.
  assert.deepStrictEqual(
    boards.BOARD_18.chainBonusTable.map(([, vp]) => vp),
    boards.BOARD_12.chainBonusTable.map(([, vp]) => vp),
    'the two boards no longer share a VP column'
  );
  // A group shorter than the first rung pays nothing on either board.
  for (const board of [boards.BOARD_12, boards.BOARD_18]) {
    const firstRung = board.chainBonusTable[0][0];
    for (let short = 0; short < firstRung; short++) {
      const paid = scoring.getChainBonus({ board }, short);
      assert.strictEqual(paid, 0, `${board.name}: a ${short}-island group paid ${paid}, expected 0`);
    }
  }
  // The 18-island top rung reads "14" and the printed board says "14+": anything
  // above it takes the same 40 VP, because getChainBonus() keeps the highest
  // threshold reached rather than requiring an exact match.
  for (const big of [15, 16, 17, 18]) {
    assert.strictEqual(
      scoring.getChainBonus({ board: boards.BOARD_18 }, big), 40,
      `an ${big}-island group should still score the 14+ rung`
    );
  }
});

check('B7', 'a chain scores exactly what its own board\'s table prints', () => {
  const problems = [];
  for (const playerCount of [2, 4]) {
    for (const chainIslands of [6, 8, 10, 12]) {
      const gs = newGame(playerCount);
      // The expectation comes from the board in play, not from a copy of the
      // table kept here — the two tables differ since BAL-2.
      const tableBonus = scoring.getChainBonus(gs, chainIslands);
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
      // BAL-30: the board's table IS the whole payment. The +15 that used to be
      // added here, for holding the largest group of all, is deleted.
      const expected = tableBonus;
      if (gained !== expected) {
        problems.push(
          `${gs.board.name}: a ${chainIslands}-island chain scored ${gained}, expected ${expected}` +
          (gained === expected + 15
            ? ` — exactly 15 too many, so the BAL-30 deletion of the "largest group of all" bonus has been reverted`
            : '')
        );
      }
    }
  }
  assert.strictEqual(problems.length, 0, problems.join(' | '));
});

// ===========================================================================
// B7b — BAL-15: the end-game number is the size of the largest CONNECTED GROUP
// of islands, not the longest route through them. The fixture is a "T": a
// 4-island path plus a spur hanging off an interior island. The longest simple
// path through that shape is 4 islands; the group is 5. Assert 5.
// ===========================================================================

check('B7b', 'end-game islands are the largest connected group, not the longest route', () => {
  const gs = newGame(2);
  clearWorkers(gs);

  const adj = adjacency(gs);
  const path = findIslandPath(gs, 4);
  const onPath = new Set(path.islands);

  // A spur off an INTERIOR island of the path (index 1 or 2), so it cannot
  // simply extend the route.
  let spur = null;
  for (const idx of [1, 2]) {
    const hub = path.islands[idx];
    for (const [next, cid] of adj[hub] || []) {
      if (!onPath.has(next)) { spur = cid; break; }
    }
    if (spur) break;
  }
  assert.ok(spur, `harness bug: no spur off the interior of the path on ${gs.board.name}`);

  for (const cid of [...path.connectionIds, spur]) addBridge(gs, cid, 0);

  const measured = scoring.getIslandGroupSize(gs, 0);
  assert.strictEqual(
    measured, 5,
    `a 4-island path with a spur is a group of 5 islands, but scoring reports ${measured} ` +
      `(4 would mean the longest-path rule is still in force)`
  );

  // Two SEPARATE groups score only the bigger one — they are not added together.
  const g2 = newGame(2);
  clearWorkers(g2);
  const first = findIslandPath(g2, 4);
  const firstIslands = new Set(first.islands);
  const second = Object.keys(adjacency(g2))
    .flatMap(node => (adjacency(g2)[node] || []).map(([next, cid]) => ({ node, next, cid })))
    .find(e => !firstIslands.has(e.node) && !firstIslands.has(e.next));
  assert.ok(second, `harness bug: no disjoint second connection on ${g2.board.name}`);
  for (const cid of [...first.connectionIds, second.cid]) addBridge(g2, cid, 0);
  assert.strictEqual(
    scoring.getIslandGroupSize(g2, 0), 4,
    'a separate 2-island group must not be added to the 4-island one — only the largest group counts'
  );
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
// shows the chain detail the engine must record.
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

check('B9b', 'final scoring records the per-player chain detail', () => {
  const gs = newGame(2);
  const path = findIslandPath(gs, 6);
  for (const cid of path.connectionIds) addBridge(gs, cid, 0);

  const scoreBefore = gs.players.map(p => p.score);
  calculateFinalScores(gs);

  for (const player of gs.players) {
    const detail = player.endGame;
    assert.ok(detail, `player ${player.name} has no endGame detail after final scoring`);
    // BAL-13 removed an end-game VP penalty with the §7.3 side action that
    // charged it — see R2f. BAL-30 then removed `longestChainBonus`, the +15 for
    // the largest group of all. These two are the whole breakdown now.
    for (const key of ['chainLength', 'chainBonus']) {
      assert.strictEqual(typeof detail[key], 'number', `${player.name}.endGame.${key} is not a number`);
    }
    assert.strictEqual(
      detail.longestChainBonus, undefined,
      `${player.name}.endGame still carries longestChainBonus — BAL-30 deleted the ` +
        `+15 for the largest group of all, so the field should not be written at all`
    );
  }
  assert.strictEqual(gs.players[0].endGame.chainLength, 6, "P0's recorded chain length is wrong");
  // What is under test is that the breakdown is RECORDED, not what the ladder
  // pays — so the expectation reads the board's own table rather than a copy of
  // it. B7a is the check that guards the printed values themselves.
  const expectedBonus = scoring.getChainBonus(gs, 6);
  assert.strictEqual(
    gs.players[0].endGame.chainBonus,
    expectedBonus,
    `a 6-island chain recorded ${gs.players[0].endGame.chainBonus} VP but the board's table pays ${expectedBonus}`
  );
  // BAL-30: P0 holds the ONLY group on the board and still scores nothing beyond
  // the ladder. Being the biggest is worth nothing in itself any more.
  assert.strictEqual(
    gs.players[0].score - scoreBefore[0], expectedBonus,
    `P0 holds the only island group on the board and gained ` +
      `${gs.players[0].score - scoreBefore[0]} VP, but the ladder pays ${expectedBonus} — ` +
      `end-game island scoring must depend only on a player's own network (BAL-30)`
  );
});

/**
 * A connection with 3+ bridge lanes, with P0 seated on one end.
 *
 * BAL-8 draws the starter island at random, so a fixture can no longer assume
 * P0 happens to stand next to the geometry it wants to test — "a 3-lane
 * connection P0 already has a worker on" failed on roughly half of all draws.
 * This finds the geometry first and then puts a worker there.
 */
function threeLaneConnection(gs) {
  const conn = gs.board.connections.find(c => engine.getBridgeLanes(gs, c.id).length >= 3);
  assert.ok(conn, 'harness bug: this board has no connection with 3 bridge lanes at all');
  if ((gs.islands[conn.from].workers[0] || 0) === 0 && (gs.islands[conn.to].workers[0] || 0) === 0) {
    gs.islands[conn.from].workers[0] = 1;
  }
  return conn;
}

// ===========================================================================
// B10 — up to 3 bridges may connect the same pair of islands. A 4th is illegal,
// and getValidActions() must go on offering the connection until it is full.
// ===========================================================================

check('B10a', 'three bridges may share a connection and a fourth is rejected', () => {
  const gs = newGame(2);
  gs.players[0].coins = 60;
  beginTurn(gs, 0);

  const conn = threeLaneConnection(gs);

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

  const conn = threeLaneConnection(gs);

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
// W1-W3 — the "randomise water rewards" setup option (26 July 2026).
//
// The option must be a PERMUTATION over fixed cells: same cells, same mix of
// rewards, only the pairing changes. It must also leave the printed board
// alone, since BOARD_12/BOARD_18 are module constants shared by every game.
// ---------------------------------------------------------------------------

/** Sorted "type@count" summary of a bonus list — order-independent. */
function rewardMix(bonuses) {
  const counts = {};
  for (const b of bonuses) counts[b.type] = (counts[b.type] || 0) + 1;
  return Object.entries(counts).sort().map(([t, n]) => `${t}@${n}`).join(' ');
}

const cellKeys = bonuses => bonuses.map(b => `${b.x},${b.y}`).sort().join(' ');

function newGameWithOptions(playerCount, options) {
  const configs = Array.from({ length: playerCount }, (_, i) => ({
    isHuman: false,
    name: `P${i}`,
    aiDifficulty: 'easy',
  }));
  return createGame(configs, null, options);
}

check('W1', 'randomised water rewards keep the same cells and the same reward mix', () => {
  // Both boards: 2 players is the 12-island map, 4 the 18-island one.
  for (const [playerCount, printed] of [[2, boards.BOARD_12], [4, boards.BOARD_18]]) {
    const gs = newGameWithOptions(playerCount, { randomiseWaterRewards: true });
    const live = gs.board.waterBonuses;

    assert.strictEqual(
      live.length, printed.waterBonuses.length,
      `${printed.name}: randomising changed the number of water rewards`
    );
    assert.strictEqual(
      cellKeys(live), cellKeys(printed.waterBonuses),
      `${printed.name}: randomising moved a reward to a cell the printed board does not use`
    );
    assert.strictEqual(
      rewardMix(live), rewardMix(printed.waterBonuses),
      `${printed.name}: randomising changed the MIX of rewards, not just their placement`
    );

    // The payload must stay internally consistent — a '$2' that lost its
    // amount, or a 'W' that gained one, means the shuffle split a reward up.
    for (const b of live) {
      const source = printed.waterBonuses.find(p => p.type === b.type);
      assert.strictEqual(b.reward, source.reward, `${b.type} carries the wrong reward kind after shuffling`);
      assert.strictEqual(b.amount, source.amount, `${b.type} carries the wrong amount after shuffling`);
      assert.ok(!('amount' in b) || b.amount !== undefined, `${b.type} gained an undefined amount key`);
    }
  }
});

check('W2', 'randomising never mutates the printed board constants', () => {
  const before12 = JSON.stringify(boards.BOARD_12.waterBonuses);
  const before18 = JSON.stringify(boards.BOARD_18.waterBonuses);

  for (let i = 0; i < 5; i++) {
    newGameWithOptions(2, { randomiseWaterRewards: true });
    newGameWithOptions(4, { randomiseWaterRewards: true });
  }

  assert.strictEqual(JSON.stringify(boards.BOARD_12.waterBonuses), before12,
    'BOARD_12.waterBonuses was mutated in place — the next game would inherit the shuffle');
  assert.strictEqual(JSON.stringify(boards.BOARD_18.waterBonuses), before18,
    'BOARD_18.waterBonuses was mutated in place — the next game would inherit the shuffle');
});

check('W3', 'with the option off the rewards sit exactly where the board prints them', () => {
  // Off and absent must both mean "printed layout" — the option defaults off.
  for (const options of [undefined, {}, { randomiseWaterRewards: false }]) {
    const gs = options === undefined ? newGame(4) : newGameWithOptions(4, options);
    assert.strictEqual(
      JSON.stringify(gs.board.waterBonuses),
      JSON.stringify(boards.BOARD_18.waterBonuses),
      `options=${JSON.stringify(options)} changed the water rewards; only an explicit opt-in may`
    );
  }
});

// ===========================================================================
// MAP1-MAP3 — the connection list must agree with the board's geometry, in
// BOTH directions (1 August 2026).
//
// §5.1 knows nothing about a connection list: "a bridge runs in a straight
// line between two islands, along the water spaces". The list in boards.js is
// therefore not a design choice about which pairs MAY be bridged — it is a
// cache of the geometry, and it has been wrong in both directions:
//
//   listed, no lane   I-L / J-M / L-P were diagonal, so getBridgeLanes()
//                     returned nothing and they were silently unbuildable in
//                     every 4-5 player game. Removed 25 July 2026.
//   lane, not listed  F-H (25 July) and then A-G, C-E, D-I, E-G plus sixteen
//                     pairs on the big board (1 August) had a perfectly clear
//                     straight run of water that the board refused to bridge.
//                     Dean filed firefly-bug-2026-08-01-1035 against A-G, five
//                     cells of open water he could see and could not use.
//
// The 25 July audit only ever ran the first direction, which is exactly why
// the second went unnoticed for a week. MAP2 is the missing half.
// ===========================================================================

/**
 * Every straight, island-free lane between two islands, as the ENGINE sees it.
 *
 * A synthetic connection is pushed onto the board and handed to the real
 * getBridgeLanes(), rather than reimplementing the 3x3 geometry here: a second
 * copy of that maths could drift from the first and would then agree with the
 * board data while both were wrong together.
 *
 * The list is REPLACED, never pushed into. chooseStarterIslands() copies the
 * board with a spread, so `connections` is still the very array held by the
 * BOARD_12 / BOARD_18 constants — mutating it in place would leak a synthetic
 * connection into every later game in the process, including the checks below.
 */
function lanesBetween(gs, fromId, toId) {
  const id = `__audit-${fromId}-${toId}`;
  const original = gs.board.connections;
  gs.board.connections = [...original, { id, from: fromId, to: toId }];
  try {
    return getBridgeLanes(gs, id);
  } finally {
    gs.board.connections = original;
  }
}

/** One game per board, so both are checked from a real createGame() state. */
const bothBoards = () => [newGame(2), newGame(4)];

const pairKey = (a, b) => [a, b].sort().join('-');

check('MAP1', 'every listed connection has a straight, island-free lane', () => {
  for (const gs of bothBoards()) {
    const dead = gs.board.connections
      .filter(c => getBridgeLanes(gs, c.id).length === 0)
      .map(c => c.id);
    assert.deepStrictEqual(
      dead, [],
      `${gs.board.name}: listed but unbuildable (diagonal, or blocked by a third island) — ${dead.join(', ')}`
    );
  }
});

check('MAP2', 'every pair with a clear lane IS listed — the other direction', () => {
  for (const gs of bothBoards()) {
    const listed = new Set(gs.board.connections.map(c => pairKey(c.from, c.to)));
    const missing = [];

    const islands = gs.board.islands;
    for (let i = 0; i < islands.length; i++) {
      for (let j = i + 1; j < islands.length; j++) {
        const key = pairKey(islands[i].id, islands[j].id);
        if (listed.has(key)) continue;
        const lanes = lanesBetween(gs, islands[i].id, islands[j].id);
        if (lanes.length > 0) missing.push(`${key} (${lanes[0].length} cells)`);
      }
    }

    assert.deepStrictEqual(
      missing, [],
      `${gs.board.name}: open water the board refuses to bridge — add to connections: ${missing.join(', ')}`
    );
  }
});

check('MAP3', 'a bridge really can be built on every listed connection', () => {
  // MAP1 asks the geometry helper; this asks buildBridge() itself, so a
  // connection that passes the lane test but is rejected by the build path
  // (an id the board cannot resolve, a lane the engine will not accept back)
  // still shows up. Coins, tokens and a worker are handed over so the only
  // thing under test is whether the connection is buildable at all.
  for (const playerCount of [2, 4]) {
    for (const conn of newGame(playerCount).board.connections) {
      const gs = newGame(playerCount);
      clearWorkers(gs);
      setWorkers(gs, conn.from, { 0: 1 });
      gs.players[0].coins = 99;
      gs.players[0].bridgeTokensRemaining = 99;
      beginTurn(gs, 0);
      expectOk(() => buildBridge(gs, conn.id), `${gs.board.name} ${conn.id}`);
    }
  }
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
