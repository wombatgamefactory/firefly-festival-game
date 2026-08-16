#!/usr/bin/env node
/**
 * Firefly Festival — targeted rules checks.
 *
 * A live progress report against IMPLEMENTATION_PLAN.md section 2 ("Critical
 * Defects"). Each check builds a small, hand-crafted game state, exercises one
 * rule, and prints PASS or FAIL. Nothing aborts the run: several of these are
 * EXPECTED to fail until the corresponding defect is fixed, and a red line here
 * is a correct result, not a broken test.
 *
 *   node tests/rules-check.mjs
 *   node tests/rules-check.mjs --strict     # exit 1 if anything fails (for CI)
 *   node tests/rules-check.mjs --verbose    # print stack traces for failures
 *
 * States are built by direct mutation of a fresh createGame() result rather
 * than by playing legally into position. Shapes used (see createGame()):
 *   gameState.islands[id].workers        = { playerId: count }   (numeric keys)
 *   gameState.islands[id].pagoda.floors  = [{ playerId }, ...]   (ordered)
 *   gameState.islands[id].tile           = { isStarter, size, vp, image }
 *   gameState.bridges                    = [{ id, connectionId, ownerId, cells }]
 *   gameState.board.connections          = [{ id, from, to }]
 *   gameState.turnState                  = { mainActionDone, sideActionDone, ... }
 *
 * Island ids and connections are looked up from the live board rather than
 * hard-coded, because the map layout in boards.js is still being edited.
 */

import assert from 'node:assert';

const args = Object.fromEntries(
  process.argv.slice(2).map(a => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);
const STRICT = Boolean(args.strict);
const VERBOSE = Boolean(args.verbose);

// ---------------------------------------------------------------------------
// Imports (the engine may be mid-edit — fail loudly but cleanly)
// ---------------------------------------------------------------------------

let engine, scoring, rules, movement;
try {
  engine = await import('../src/engine/game.js');
  scoring = await import('../src/engine/scoring.js');
  movement = await import('../src/engine/movement.js');
  // The Firefly rate is read from the constant rather than copied into the
  // expectations below: BAL-4 moved it from 2 to 1, and every check that had
  // baked the arithmetic in failed for a balance change rather than a defect.
  rules = await import('../src/engine/rules.js');
} catch (err) {
  console.error('\nFAILED TO IMPORT THE ENGINE — nothing can be checked.\n');
  console.error(err && err.stack ? err.stack : err);
  process.exit(2);
}

const { createGame, holdFestival, move3, endTurn, checkEndGame, calculateFinalScores,
        getValidActions } = engine;
const { getIslandGroupSize, getChainBonus } = scoring;
const { islandHasRoomForWorker } = movement;
const FIREFLY_PER_WORKER = rules.FESTIVAL.fireflyBonusPerWorker;
// The Sōrin Bonus the caller takes for the FIRST festival of a game. Every check
// below holds exactly one festival on a fresh state, so this is the rung every
// one of them lands on. Read from the ladder for the same reason the firefly
// rate is: a re-tuned ladder should not read as a defect in six other checks.
const FIRST_FESTIVAL_BONUS = rules.festivalSorinBonus(0);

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

const isStarter = (gs, islandId) => Boolean(gs.islands[islandId] && gs.islands[islandId].isStarter);

/** Force an island's tile so the VP maths in a check is predictable. */
function setTile(gs, islandId, { size = 'small', vp = 2 } = {}) {
  gs.islands[islandId].tile = { isStarter: false, size, vp, image: 'test.png' };
  return gs.islands[islandId];
}

function setWorkers(gs, islandId, workers) {
  gs.islands[islandId].workers = { ...workers };
}

function addBridge(gs, connectionId, ownerId, cells = []) {
  const conn = gs.board.connections.find(c => c.id === connectionId);
  assert.ok(conn, `harness bug: no connection "${connectionId}" on board ${gs.board.name}`);
  const bridge = { id: `test-bridge-${gs.bridges.length}`, connectionId, ownerId, cells };
  gs.bridges.push(bridge);
  return bridge;
}

function resetTurn(gs, playerIndex = 0) {
  gs.currentPlayerIndex = playerIndex;
  gs.turnState = {
    mainActionDone: false,
    sideActionDone: false,
    selectedAction: null,
    pendingBridgeSelection: null,
  };
}

/** A connection with at least one non-starter endpoint, returned as
 *  { conn, festival, neighbour } where `festival` is the non-starter side. */
function pickFestivalConnection(gs) {
  for (const conn of gs.board.connections) {
    if (!isStarter(gs, conn.to)) return { conn, festival: conn.to, neighbour: conn.from };
    if (!isStarter(gs, conn.from)) return { conn, festival: conn.from, neighbour: conn.to };
  }
  throw new Error('harness bug: no connection touches a non-starter island');
}

/** A connection whose two endpoints are both non-starter islands (so the
 *  destination has a size tile and therefore a worker cap). */
function pickInlandConnection(gs) {
  const conn = gs.board.connections.find(c => !isStarter(gs, c.from) && !isStarter(gs, c.to));
  assert.ok(conn, 'harness bug: no connection between two non-starter islands');
  return conn;
}

/** N connections that do not touch `islandId`. */
function pickConnectionsAwayFrom(gs, islandId, n) {
  const found = gs.board.connections.filter(c => c.from !== islandId && c.to !== islandId).slice(0, n);
  assert.strictEqual(found.length, n, `harness bug: fewer than ${n} connections avoid island ${islandId}`);
  return found;
}

/** Connection ids forming a simple path visiting at least `minIslands` islands. */
function findChain(gs, minIslands) {
  const adj = {};
  for (const c of gs.board.connections) {
    (adj[c.from] = adj[c.from] || []).push([c.to, c.id]);
    (adj[c.to] = adj[c.to] || []).push([c.from, c.id]);
  }
  let best = null;
  function dfs(node, visited, edges) {
    if (best) return;
    if (visited.size >= minIslands) {
      best = [...edges];
      return;
    }
    for (const [next, cid] of adj[node] || []) {
      if (visited.has(next)) continue;
      visited.add(next);
      edges.push(cid);
      dfs(next, visited, edges);
      if (best) return;
      edges.pop();
      visited.delete(next);
    }
  }
  for (const start of Object.keys(adj)) {
    dfs(start, new Set([start]), []);
    if (best) break;
  }
  assert.ok(best, `harness bug: no path of ${minIslands} islands exists on board ${gs.board.name}`);
  return best;
}

const scores = gs => gs.players.map(p => p.score);
const delta = (before, after) => after.map((s, i) => s - before[i]);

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
    // node:assert appends its own "actual !== expected" block; keep our message.
    detail = (e && e.message ? e.message : String(e)).split('\n\n')[0].trim();
    if (e instanceof TypeError) detail = `TypeError: ${detail}`;
  }
  results.push({ id, label, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id.padEnd(4)} ${label}`);
  if (!ok) {
    console.log(`         ${detail}`);
    if (VERBOSE && err && err.stack) {
      console.log(
        err.stack
          .split('\n')
          .slice(1, 5)
          .map(l => '           ' + l.trim())
          .join('\n')
      );
    }
  }
}

console.log('='.repeat(78));
console.log('FIREFLY FESTIVAL — RULES CHECKS  (IMPLEMENTATION_PLAN.md section 2)');
console.log('='.repeat(78));
console.log('');

// ---------------------------------------------------------------------------
// D1 — getConnection() called with the wrong argument.
// Festival crashed as soon as any bridge touched the festival island, and
// Move 3 crashed on every call, because getConnection(gameState.board, ...)
// returned null and the caller then read conn.from.
// ---------------------------------------------------------------------------

check('D1a', 'holdFestival on an island with a bridge attached does not throw', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const { conn, festival } = pickFestivalConnection(gs);
  setTile(gs, festival, { size: 'small', vp: 2 });
  setWorkers(gs, festival, { 0: 1 });
  addBridge(gs, conn.id, 0);
  // B1/B2 (§5.4): a festival needs the tile's minimum pagoda height — 1 on a
  // small island — and at least as many bridges as the pagoda is tall.
  gs.islands[festival].pagoda.floors = [{ playerId: 0 }];
  resetTurn(gs, 0);

  holdFestival(gs, festival); // must not throw
  assert.strictEqual(gs.turnState.mainActionDone, true, 'festival resolved but mainActionDone was not set');
});

check('D1b', 'move3 along a one-bridge path does not throw', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const conn = pickInlandConnection(gs);
  const from = conn.from;
  const to = conn.to;
  setTile(gs, from, { size: 'small', vp: 2 });
  setTile(gs, to, { size: 'small', vp: 2 });
  setWorkers(gs, from, { 0: 1 });
  addBridge(gs, conn.id, 0);
  resetTurn(gs, 0);

  move3(gs, [{ path: [from, to] }]); // must not throw
  assert.strictEqual(gs.islands[from].workers[0] || 0, 0, `worker did not leave ${from}`);
  assert.strictEqual(gs.islands[to].workers[0] || 0, 1, `worker did not arrive at ${to}`);
});

// ---------------------------------------------------------------------------
// D2 — Festival scoring counted EVERY bridge the player owned anywhere,
// instead of only bridges touching the festival island.
// ---------------------------------------------------------------------------

check('D2', 'festival scores only bridges touching the festival island', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const vp = 2;
  const { conn, festival } = pickFestivalConnection(gs);
  setTile(gs, festival, { size: 'small', vp });
  setWorkers(gs, festival, { 0: 1 });

  addBridge(gs, conn.id, 0); // touches the festival island
  for (const away of pickConnectionsAwayFrom(gs, festival, 2)) {
    addBridge(gs, away.id, 0); // elsewhere on the map — must not score
  }
  // B1/B2 (§5.4): small island needs 1 floor, and 1 bridge touches it.
  gs.islands[festival].pagoda.floors = [{ playerId: 0 }];
  resetTurn(gs, 0);

  const before = scores(gs);
  holdFestival(gs, festival);
  const gained = delta(before, scores(gs));

  // 1 worker + 1 touching bridge + 1 floor = 3 pieces, plus the firefly bonus.
  // B3 (§6.3): the firefly counts workers on the festival island ITSELF as well
  // as on directly connected islands — 1 worker here, and every other island has
  // been cleared, so 1 worker at the flat rate.
  // ...and the Sōrin Bonus: this is the first festival of the game, so the caller
  // takes the top rung of the ladder on top of everything else.
  const expected = 3 * vp + 1 * FIREFLY_PER_WORKER + FIRST_FESTIVAL_BONUS;
  assert.strictEqual(
    gained[0],
    expected,
    `P0 gained ${gained[0]} VP at a festival on ${festival}, expected ${expected} ` +
      `(${(gained[0] - expected) / vp} extra piece(s) scored — bridges elsewhere are being counted)`
  );
});

// ---------------------------------------------------------------------------
// D3 — Festival scoring iterated the island's workers, so a player with
// pagoda floors but no worker there scored nothing.
// ---------------------------------------------------------------------------

check('D3', 'a player with pagoda floors but no worker still scores at a festival', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const vp = 2;
  const { festival } = pickFestivalConnection(gs);
  setTile(gs, festival, { size: 'small', vp });
  setWorkers(gs, festival, { 0: 2 }); // only P0 has workers here
  gs.islands[festival].pagoda.floors = [{ playerId: 1 }, { playerId: 1 }]; // P1 owns 2 floors

  // B2 (§5.4): the pagoda is 2 floors tall, so 2 distinct bridges must touch the
  // island. They go to P0 so that the expected VP below stays hand-checkable —
  // since BAL-18 the owner no longer affects whether P0 may call the festival.
  const touching = gs.board.connections.filter(c => c.from === festival || c.to === festival);
  assert.ok(touching.length >= 2, `harness bug: fewer than 2 connections touch ${festival}`);
  addBridge(gs, touching[0].id, 0);
  addBridge(gs, touching[1].id, 0);
  resetTurn(gs, 0);

  const before = scores(gs);
  holdFestival(gs, festival);
  const gained = delta(before, scores(gs));

  // P1: 2 floors, no worker — still scores, which is the point of this check.
  assert.strictEqual(gained[1], 2 * vp, `P1 (2 pagoda floors, no worker) gained ${gained[1]} VP, expected ${2 * vp}`);
  // P0: 2 workers + 2 touching bridges = 4 pieces, plus the B3 firefly bonus
  // for each of its 2 workers standing on the festival island itself, plus the
  // first rung of the Sōrin Bonus ladder for calling it. P1's total above is
  // untouched by both — they are the caller's alone.
  const expectedP0 = 4 * vp + 2 * FIREFLY_PER_WORKER + FIRST_FESTIVAL_BONUS;
  assert.strictEqual(gained[0], expectedP0, `P0 (2 workers, 2 bridges) gained ${gained[0]} VP, expected ${expectedP0}`);
});

// ---------------------------------------------------------------------------
// D5 — applyEndGameBonuses() in scoring.js is fully written but never called,
// so the island-group ladder (up to 40 VP) is silently worth zero.
//
// BAL-30: the ladder is now the WHOLE of end-game island scoring. The +15 that
// used to go to the holder of the largest group of all is deleted, so the
// expectation below is the board's table and nothing added to it — and P0
// holding the only group on the board must NOT earn a comparative bonus.
// ---------------------------------------------------------------------------

check('D5', 'the island-group ladder is applied by calculateFinalScores()', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  for (const connectionId of findChain(gs, 5)) {
    addBridge(gs, connectionId, 0); // P0 owns a 5-island chain
  }
  // BAL-13: the chain bonus is the only end-game adjustment left, so nothing
  // needs zeroing here any more — the §7.3 VP penalty went with that action.

  const chain = getIslandGroupSize(gs, 0);
  assert.ok(chain >= 4, `harness bug: built a 5-island chain but scoring.js reports ${chain}`);
  const chainBonus = getChainBonus(gs, chain);
  const expected = chainBonus; // BAL-30: the board's table, and nothing else

  const before = scores(gs);
  calculateFinalScores(gs);
  const gained = delta(before, scores(gs));

  assert.strictEqual(
    gained[0],
    expected,
    `P0 gained ${gained[0]} VP at final scoring, expected ${expected} ` +
      `(a group of ${chain} islands = ${chainBonus} VP from the board's ladder). ` +
      (gained[0] === expected + 15
        ? `That is exactly 15 too many — the BAL-30 deletion of the "largest group of all" bonus has been reverted.`
        : `applyEndGameBonuses() in src/engine/scoring.js is probably still unimported.`)
  );
  assert.strictEqual(gained[1], 0, `P1 has no bridges but gained ${gained[1]} VP`);
});

// ---------------------------------------------------------------------------
// D6 — Majority ties were rejected. The rules then said: "Ties DO count — you
// don't need an absolute majority, provided no-one has more pieces than you."
// BAL-18 has since removed the majority requirement altogether, so this check
// is kept as the weaker guarantee it now is: a tie must never block a festival.
// The rule that replaced it is asserted by BAL-18 below.
// ---------------------------------------------------------------------------

check('D6', 'on a tied island both tied players may hold the festival', () => {
  const failures = [];
  for (const caller of [0, 1]) {
    const gs = newGame(2);
    clearWorkers(gs);
    const { conn, festival } = pickFestivalConnection(gs);
    setTile(gs, festival, { size: 'small', vp: 2 });
    setWorkers(gs, festival, { 0: 2, 1: 2 });
    // B1/B2 (§5.4): 1 floor meets a small island's minimum height, and 1 bridge
    // covers it. One of each, split between the players, so the tie survives:
    // P0 = 2 workers + 1 floor = 3 pieces, P1 = 2 workers + 1 bridge = 3.
    gs.islands[festival].pagoda.floors = [{ playerId: 0 }];
    addBridge(gs, conn.id, 1);
    resetTurn(gs, caller);
    try {
      holdFestival(gs, festival);
    } catch (err) {
      failures.push(`P${caller} was refused: ${err.message}`);
    }
  }
  assert.strictEqual(failures.length, 0, failures.join(' | '));
});

// ---------------------------------------------------------------------------
// BAL-18 — the majority requirement is GONE. A player with a single worker on
// an otherwise ready island may call the festival while badly outnumbered, and
// getValidActions() must offer it rather than quietly withholding it.
// ---------------------------------------------------------------------------

check('BAL-18', 'an outnumbered player with a worker present may hold the festival', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const { conn, festival } = pickFestivalConnection(gs);
  setTile(gs, festival, { size: 'small', vp: 2 });
  // P0 is alone against a crowd: 1 worker to P1's 3, and P1 owns the floor and
  // the bridge as well — 1 piece against 5. Under the old rule P0 could not
  // call this festival at all.
  setWorkers(gs, festival, { 0: 1, 1: 3 });
  gs.islands[festival].pagoda.floors = [{ playerId: 1 }];
  addBridge(gs, conn.id, 1);
  resetTurn(gs, 0);

  assert.ok(
    getValidActions(gs, 0).some(a => a.type === 'festival' && a.islandId === festival),
    'getValidActions() withheld a festival from the outnumbered player'
  );

  const before = scores(gs);
  holdFestival(gs, festival);
  const gained = delta(before, scores(gs));

  // Everyone still scores their own pieces, which is what makes calling from
  // behind a real cost: P0 takes 1 piece x 2 VP plus the firefly bonus for all
  // 4 workers standing here plus the first Sōrin Bonus rung; P1 takes 5 pieces
  // x 2 VP and neither bonus.
  assert.strictEqual(
    gained[0],
    1 * 2 + 4 * FIREFLY_PER_WORKER + FIRST_FESTIVAL_BONUS,
    `caller gained ${gained[0]} VP`
  );
  assert.strictEqual(gained[1], 5 * 2, `the outnumbering player gained ${gained[1]} VP`);
});

// ---------------------------------------------------------------------------
// D7 — destIsland.workerCap does not exist on a board island object, so
// `count > undefined` was always false and caps were never enforced.
// The cap must come from ISLAND_SIZES[tile.size].workerCap. A 'small' island
// caps at 4, and 4 workers of the mover's own colour is full under either
// reading of Q3 (per-player or total).
// ---------------------------------------------------------------------------

check('D7', 'worker cap is enforced — moving onto a full island is rejected', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const conn = pickInlandConnection(gs);
  const from = conn.from;
  const to = conn.to;
  setTile(gs, from, { size: 'small', vp: 2 });
  setTile(gs, to, { size: 'small', vp: 2 }); // workerCap 4
  setWorkers(gs, to, { 0: 4 }); // full
  setWorkers(gs, from, { 0: 1 });
  addBridge(gs, conn.id, 0);
  resetTurn(gs, 0);

  let thrown = null;
  try {
    move3(gs, [{ path: [from, to] }]);
  } catch (err) {
    thrown = err;
  }

  assert.ok(thrown, `move onto a full island (${to}: 4 workers, cap 4) was ACCEPTED — worker caps are not enforced`);
  // Distinguish a genuine cap rejection from an unrelated crash (e.g. D1).
  assert.ok(
    /cap|full/i.test(thrown.message),
    `move was rejected, but not because of the worker cap: "${thrown.message}"`
  );
  assert.strictEqual(gs.islands[to].workers[0], 4, 'rejected move still mutated the destination island');
  assert.strictEqual(gs.islands[from].workers[0], 1, 'rejected move still removed the worker from the source island');
});

// ---------------------------------------------------------------------------
// D7b — the worker cap held for Move 3 but NOT for the movement offered right
// after a bridge is built. That dialog checked only that the sending island
// still had a worker of yours, applied the movements to the board itself, and
// never asked the engine anything — so a bridge to a small island let you walk
// as many workers as you liked onto its 4 spaces.
//
// The dialog now asks islandHasRoomForWorker(), which is what this covers: the
// cap counts EVERY player's workers, and the dialog's movements are previews,
// so the pending net change has to count too.
// ---------------------------------------------------------------------------

check('D7b', 'islandHasRoomForWorker respects the shared cap and pending arrivals', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const conn = pickInlandConnection(gs);
  const from = conn.from;
  const to = conn.to;
  setTile(gs, from, { size: 'small', vp: 2 });
  setTile(gs, to, { size: 'small', vp: 2 });   // workerCap 4

  // Two of P0's and one of P1's — 3 of the 4 spaces are gone, and the third is
  // an opponent's, which the pre-fix dialog could not see at all.
  setWorkers(gs, to, { 0: 2, 1: 1 });
  setWorkers(gs, from, { 0: 5 });

  assert.strictEqual(
    islandHasRoomForWorker(gs, to), true,
    `${to} holds 3 of 4 workers and was reported full`
  );
  assert.strictEqual(
    islandHasRoomForWorker(gs, to, 1), false,
    `${to} accepted a 5th worker: one already queued in the dialog plus one more, on a cap of 4`
  );

  // A start island is uncapped (§5.3) and must stay that way.
  const starter = Object.keys(gs.islands).find(id => gs.islands[id].isStarter);
  assert.strictEqual(
    islandHasRoomForWorker(gs, starter, 99), true,
    `start island ${starter} reported itself full — starters have no worker limit`
  );

  // The same arithmetic the dialog runs: walk workers across one at a time and
  // it must refuse the one that would make 5.
  let queued = 0;
  for (let i = 0; i < 5; i++) {
    if (!islandHasRoomForWorker(gs, to, queued)) break;
    queued++;
  }
  assert.strictEqual(
    queued, 1,
    `the bridge dialog would have sent ${queued} workers onto an island with 1 space left`
  );
});

// ---------------------------------------------------------------------------
// D8 — buildBridge() used to take the caller's `cells` entirely on trust.
//
// The UI traces those cells from whichever edge cell the player clicked, so a
// bug there could lay a bridge along a line that was never a legal route: over
// a third island, or nowhere near the two islands the connection actually
// names. Nothing in the engine noticed — the cells were only ever checked for
// being unoccupied, then stored and charged for. §5.1's geometry is a rule, so
// the engine has to be the one enforcing it.
//
// The check feeds buildBridge() a deliberately bogus cell list for a real
// connection. A lane it must reject; the same connection with no cells at all
// must still build, because that is the path bots and scripted play take.
// ---------------------------------------------------------------------------

check('D8', 'buildBridge rejects cells that are not a legal lane for the connection', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const conn = pickInlandConnection(gs);
  setWorkers(gs, conn.from, { 0: 1 });
  resetTurn(gs, 0);
  gs.players[0].coins = 40;
  gs.players[0].bridgeTokensRemaining = 40;

  // Cells far out in open water, on no lane of this connection whatsoever.
  const bogus = [{ x: 40, y: 40 }, { x: 41, y: 40 }];
  let thrown = null;
  try {
    engine.buildBridge(gs, conn.id, [], bogus);
  } catch (err) {
    thrown = err;
  }

  assert.ok(
    thrown,
    `buildBridge ACCEPTED cells that are not a route for ${conn.id} — bridge geometry is not enforced`
  );
  assert.ok(
    /route|lane|straight/i.test(thrown.message),
    `rejected, but not on geometry: "${thrown.message}"`
  );
  assert.strictEqual(gs.bridges.length, 0, 'rejected bridge was still added to the board');
  assert.strictEqual(gs.players[0].coins, 40, 'rejected bridge still charged the player');

  // The legitimate route for the same connection must still build.
  engine.buildBridge(gs, conn.id, [], []);
  assert.strictEqual(gs.bridges.length, 1, 'a legal bridge on the same connection was refused');
});

// ---------------------------------------------------------------------------
// R5 — a trigger fires, then THE ROUND IS PLAYED OUT so every player finishes
// the game on the same number of turns.
//
// This is BAL-27 (Dean, 7 August 2026), which re-reverses the 25 July R5 ruling
// and restores the original D12 behaviour. The 25 July objection was that the
// players after the trigger were left in a broken game with no Sorin to take;
// BAL-27 answers it by making the Sorin supply a clock rather than a stock, so
// a festival held in the final round takes its seal from an unlimited reserve.
//
// A trigger still does not end the game mid-turn — checkEndGame() only raises
// endGameTriggered — but now endTurn() has to count the round out.
//
// The check is behavioural, so it does not care what the flag is named.
// ---------------------------------------------------------------------------

check('R5', 'the round is played out so every player takes the same number of turns', () => {
  const gs = newGame(2);
  resetTurn(gs, 0); // P0 (the start player) triggers the end
  gs.sorinSupply = 0; // end-game condition 1
  checkEndGame(gs);

  assert.ok(gs.endGameTriggered, 'the end-game trigger did not fire when the Sorin supply emptied');
  assert.strictEqual(
    gs.gameOver,
    false,
    'gameOver was set mid-turn, the instant the condition fired — the triggering player ' +
      'must still be allowed to finish the turn they are in.'
  );

  endTurn(gs); // P0's turn ends — but P1 has had one turn fewer
  assert.strictEqual(
    gs.gameOver,
    false,
    'the game ended the moment the triggering turn did — BAL-27 plays the round out, so ' +
      'P1 is still owed the turn that levels the count.'
  );
  assert.strictEqual(gs.currentPlayerIndex, 1, 'play did not pass to P1 for the final turn');

  endTurn(gs); // P1 takes the last turn of the round -> the game closes
  assert.strictEqual(
    gs.gameOver,
    true,
    'the round finished and the game still had not ended — BAL-27 ends it once every ' +
      'player has had the same number of turns, not later.'
  );
  assert.ok(gs.gameOverReason, 'gameOver is set but gameOverReason is null');
  assert.ok(gs.finalScoresApplied, 'the game ended without final scoring being applied');
});

// A trigger on the LAST seat of the round owes only the turn it fired on: the
// count is already level, so nothing is added. This is the one case where
// BAL-27 and the old sudden-death rule agree, and it is the case most likely to
// be broken by an off-by-one in the countdown.
check('R5', 'a trigger on the last seat of the round ends the game with that turn', () => {
  const gs = newGame(3);
  resetTurn(gs, 2); // P2 is the last seat
  gs.sorinSupply = 0;
  checkEndGame(gs);

  assert.ok(gs.endGameTriggered, 'the end-game trigger did not fire');
  endTurn(gs);
  assert.strictEqual(
    gs.gameOver,
    true,
    'the last seat in the round triggered the end and the game carried on — everyone ' +
      'already had equal turns, so nothing was owed.'
  );
});

// The Sorin supply is a clock, not a stock (BAL-27). An empty supply must not
// make a festival unavailable, and the borrowing has to be recorded rather than
// silently swallowed — otherwise "0 festivals left" and a festival happening are
// indistinguishable from a bug.
check('R5', 'an empty Sorin supply still allows a festival, taken from the reserve', () => {
  const gs = newGame(2);
  clearWorkers(gs);
  const { conn, festival } = pickFestivalConnection(gs);
  setTile(gs, festival, { size: 'small', vp: 2 });
  setWorkers(gs, festival, { 0: 1 });
  addBridge(gs, conn.id, 0);
  gs.islands[festival].pagoda.floors = [{ playerId: 0 }];
  resetTurn(gs, 0);

  gs.sorinSupply = 0;   // the supply is already spent...
  checkEndGame(gs);     // ...so the end game is under way
  assert.ok(gs.endGameTriggered, 'the end-game trigger did not fire');

  const held = gs.festivalsHeld;
  holdFestival(gs, festival);  // must not throw: the supply never refuses a festival

  assert.strictEqual(
    gs.sorinFromReserve,
    1,
    'a festival held on an empty supply did not record a seal taken from the reserve'
  );
  assert.strictEqual(gs.sorinSupply, 0, 'the supply went below zero — it is a clock, it stops at 0');
  assert.strictEqual(
    gs.festivalsHeld,
    held + 1,
    'the Sōrin Bonus ladder did not step on for a festival paid out of the reserve'
  );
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
  console.log('A FAIL here is a live defect from IMPLEMENTATION_PLAN.md section 2, not a');
  console.log('broken test. Re-run after each engine change to see the tally move.');
}
console.log('');

process.exit(STRICT && failed ? 1 : 0);
