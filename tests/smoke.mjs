#!/usr/bin/env node
/**
 * Firefly Festival — headless engine smoke test.
 *
 * Plays a full bot-vs-bot game with NO browser and NO DOM, purely against
 * src/engine/game.js. The point is not to prove the engine is correct — it is
 * to prove the engine does not hang, and to QUANTIFY how often each action
 * throws. Exceptions are counted per action type rather than aborting the run.
 *
 *   node tests/smoke.mjs                  # default seed, reproducible
 *   node tests/smoke.mjs --seed=7         # different deal / different bot rolls
 *   node tests/smoke.mjs --seed=random    # non-deterministic
 *   node tests/smoke.mjs --players=3 --turns=800 --verbose
 *   node tests/smoke.mjs --skip=completePublicGoal   # longer game, more board play
 *   node tests/smoke.mjs --randomise-water           # shuffled water rewards
 *   node tests/smoke.mjs --randomise-water --water-seed=3   # ...on its own rng
 *
 * Exit code 0 = all end-of-run assertions passed. Non-zero = something to fix.
 */

import assert from 'node:assert';

// ---------------------------------------------------------------------------
// Args
// ---------------------------------------------------------------------------

const args = Object.fromEntries(
  process.argv.slice(2).map(a => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);

const MAX_TURNS = Number(args.turns ?? 500);
const PLAYER_COUNT = Number(args.players ?? 2);
const MAX_ACTIONS_PER_TURN = Number(args.actions ?? 12);
const VERBOSE = Boolean(args.verbose);
const SEED_ARG = args.seed ?? '20260725';
// Goal conditions are not enforced yet (plan Phase 4), so bots spam
// completePublicGoal and the game ends in ~10 turns. --skip=completePublicGoal
// suppresses those to get a longer game across more of the board.
const SKIP = String(args.skip ?? '').split(',').filter(Boolean);

// ---------------------------------------------------------------------------
// Deterministic RNG. createGame() shuffles the island tile deck and the bot
// picks uniformly, both via Math.random — overriding it makes a run repeatable
// so that "it crashed" can be reproduced by whoever is fixing the engine.
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let rng = Math.random;
if (SEED_ARG !== 'random') {
  const seedNum = Number(SEED_ARG) || 1;
  rng = mulberry32(seedNum);
  Math.random = rng;
}

const pick = arr => arr[Math.floor(rng() * arr.length)];

// ---------------------------------------------------------------------------
// Import the engine. Other agents may be mid-edit; fail loudly but cleanly.
// ---------------------------------------------------------------------------

let engine, bot, ruleConstants;
try {
  engine = await import('../src/engine/game.js');
  bot = await import('../src/bots/randomBot.js');
  // The Lucky Fish poke below needs the real price ladder, not a copy of it
  ruleConstants = await import('../src/engine/rules.js');
} catch (err) {
  console.error('\nFAILED TO IMPORT THE ENGINE — the game cannot even load.\n');
  console.error(err && err.stack ? err.stack : err);
  process.exit(2);
}

const {
  createGame,
  getValidActions,
  endTurn,
  checkEndGame,
  buildBridge,
  buildPagoda,
  holdFestival,
  move3,
  completePublicGoal,
  completePrivateGoal,
  spendLuckyFish,
  prosperity,
  autoPlaceOwedRecruits,
} = engine;

const { LUCKY_FISH_COSTS } = ruleConstants;

for (const [name, fn] of Object.entries({ createGame, getValidActions, endTurn, checkEndGame })) {
  if (typeof fn !== 'function') {
    console.error(`\nEngine does not export ${name}() — cannot run the smoke test.\n`);
    process.exit(2);
  }
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

const stats = new Map(); // actionType -> { attempts, ok, fail, errors: Map<msg, count> }

function stat(type) {
  if (!stats.has(type)) stats.set(type, { attempts: 0, ok: 0, fail: 0, errors: new Map() });
  return stats.get(type);
}

function record(type, err) {
  const s = stat(type);
  s.attempts++;
  if (!err) {
    s.ok++;
    return;
  }
  s.fail++;
  const msg = normaliseError(err);
  s.errors.set(msg, (s.errors.get(msg) || 0) + 1);
  if (VERBOSE) console.log(`      [${type}] ${msg}`);
}

function normaliseError(err) {
  const raw = err && err.message ? err.message : String(err);
  const kind = err instanceof TypeError ? 'TypeError: ' : '';
  // Collapse ids out of messages so the same defect groups into one row.
  return (kind + raw)
    .replace(/\b(bridge-\d+-\d+-\w+)\b/g, '<bridgeId>')
    .replace(/between [A-Z0-9]+ and [A-Z0-9]+/g, 'between <island> and <island>')
    .replace(/island [A-Z][0-9]?\b/g, 'island <island>')
    .slice(0, 120);
}

// ---------------------------------------------------------------------------
// Helpers to flesh out the bot's under-specified actions
// ---------------------------------------------------------------------------

/** The bot proposes `{ type: 'bridge', connectionId }` with no cells. Bridge
 *  cost is 1 token + 1 coin per cell, so an empty cell list is a free bridge.
 *  That is deliberate here: the smoke test measures crashes, not economy. */
function bridgeCells() {
  return [];
}

/** Fallback for a bot that proposes `{ type: 'move3' }` with no `movements`.
 *
 *  Both bots now ship real R3-legal movements, so this is only reached by a
 *  scripted or --skip-filtered choice. It returns a single legal one-bridge hop:
 *  under R3 (§5.3) a movement is either a run along your OWN bridges or exactly
 *  one hop across somebody else's for 1 coin, so an unbridged or unaffordable
 *  hop is not a move the engine can accept. It used to return those anyway, "so
 *  illegal-move handling is exercised" — which put guaranteed failures into the
 *  tally and made a clean run impossible to distinguish from a broken one. That
 *  belongs in rules-audit.mjs, which tests rejection deliberately. */
function pickMovePath(gs, playerId) {
  const held = Object.keys(gs.islands).filter(id => (gs.islands[id].workers[playerId] || 0) > 0);
  if (held.length === 0) return null;

  const conns = (gs.board.connections || []);
  const free = [];
  const tolled = [];

  for (const from of held) {
    for (const c of conns) {
      if (c.from !== from && c.to !== from) continue;
      const to = c.from === from ? c.to : c.from;
      const bridges = gs.bridges.filter(b => b.connectionId === c.id);
      if (bridges.length === 0) continue;
      // Own bridge wins where several span one connection — matches the engine's
      // findCrossingBridge(), so the harness never mis-predicts the toll.
      if (bridges.some(b => b.ownerId === playerId)) free.push([from, to]);
      else tolled.push([from, to]);
    }
  }

  const affordable = gs.players[playerId].coins >= 1 ? tolled : [];
  if (free.length) return pick(free);
  return affordable.length ? pick(affordable) : null;
}

/** randomBot.decideAction with --skip filtering applied. Same logic as the bot
 *  (uniform choice over getValidActions), minus the suppressed action types. */
function chooseFiltered(gs, playerId) {
  const valid = (getValidActions(gs, playerId) || []).filter(a => !SKIP.includes(a.type));
  if (valid.length === 0) return { endTurn: true };
  return pick(valid);
}

// ---------------------------------------------------------------------------
// Action dispatch
// ---------------------------------------------------------------------------

function perform(gs, action, playerId) {
  const type = action.type || 'unknown';
  try {
    switch (type) {
      case 'bridge':
        buildBridge(gs, action.connectionId, [], bridgeCells());
        break;
      case 'pagoda':
        buildPagoda(gs, action.islandId);
        break;
      case 'festival':
        holdFestival(gs, action.islandId);
        break;
      case 'move3': {
        // The bots plan their own R3-legal batch now, so honour it. Substituting
        // a harness-invented path here discarded the thing under test and then
        // blamed the bots for the rejection.
        if (Array.isArray(action.movements) && action.movements.length > 0) {
          move3(gs, action.movements);
          break;
        }
        const path = pickMovePath(gs, playerId);
        if (!path) throw new Error('No worker available to move');
        move3(gs, [{ path }]);
        break;
      }
      case 'completePublicGoal':
        completePublicGoal(gs, action.stackIndex);
        break;
      case 'completePrivateGoal':
        // R11: VP only — there is no reward choice to pass.
        completePrivateGoal(gs, action.goalIndex);
        break;
      case 'prosperity':
        // BAL-19 (§5.5) — the main action that just pays. No parameters at all.
        prosperity(gs);
        break;
      case 'luckyFish': {
        // Move 3 is a legal extra action now (B8), so rotate through all four.
        const extraType = action.extraMainAction
          || pick(['bridge', 'pagoda', 'festival', 'move3']);
        spendLuckyFish(gs, extraType);

        // A bot's fish arrives with the extra main action already fleshed out, and
        // the two halves belong together: spendLuckyFish() only pays, and the
        // entitlement it records is never cleared by the engine, so a fish left
        // half-applied is an unlimited supply of that action until endTurn().
        // Mirrors the `luckyFish` case in main.js executeAction().
        if (action.extraAction) {
          const mainActionBefore = gs.turnState.mainActionDone;
          perform(gs, action.extraAction, playerId);
          gs.turnState.mainActionDone = mainActionBefore;
        }
        gs.turnState.pendingLuckyFishAction = null;
        break;
      }
      default:
        throw new Error(`Harness does not handle action type "${type}"`);
    }

    // R7/R12 — a recruit is owed as a turnState flag for a human to place, and
    // endTurn() wipes whatever is still outstanding. This harness stands in for
    // autoPlayGame(), so it resolves them the same way the bots do; without it
    // every worker earned from a `W` tile or a medium island's pagoda
    // reward is silently forfeited and the game plays shorter than a real one.
    autoPlaceOwedRecruits(gs);

    record(type, null);
    return true;
  } catch (err) {
    record(type, err);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Game loop
// ---------------------------------------------------------------------------

const playerConfigs = Array.from({ length: PLAYER_COUNT }, (_, i) => ({
  isHuman: false,
  name: `Bot ${i + 1}`,
  aiDifficulty: 'easy',
}));

console.log('='.repeat(78));
console.log('FIREFLY FESTIVAL — ENGINE SMOKE TEST');
console.log('='.repeat(78));
console.log(`seed=${SEED_ARG}  players=${PLAYER_COUNT}  turn cap=${MAX_TURNS}  actions/turn cap=${MAX_ACTIONS_PER_TURN}`);
console.log('');

// Setup option, off by default exactly as on the setup screen. The shuffle runs
// on Math.random, which is already seeded above, so a randomised run is just as
// reproducible as a printed-layout one.
const RANDOMISE_WATER = Boolean(args['randomise-water']);

// --water-seed=N isolates the variable. Drawing the shuffle from Math.random
// consumes draws from the shared stream, so a randomised run deals different
// island tiles and different bot picks than the printed run it is compared
// against -- two variables at once, and "randomising causes X" cannot be told
// apart from "this deal causes X". With --water-seed the shuffle draws from its
// own generator, leaving the main stream untouched, so a randomised run and a
// printed run at the same --seed differ ONLY in which reward sits on which cell.
const WATER_SEED = args['water-seed'] !== undefined ? Number(args['water-seed']) : null;
const waterRng = WATER_SEED !== null ? mulberry32(WATER_SEED) : undefined;

let gs;
try {
  gs = createGame(playerConfigs, null, {
    randomiseWaterRewards: RANDOMISE_WATER,
    rng: waterRng,
  });
} catch (err) {
  console.error('createGame() threw — the game cannot be set up.\n');
  console.error(err && err.stack ? err.stack : err);
  process.exit(2);
}

console.log(`Board: ${gs.board.name} (${gs.board.islands.length} islands, ${gs.board.connections.length} connections, ${gs.sorinSupply} sorin)`);
console.log(`Water rewards: ${RANDOMISE_WATER ? 'RANDOMISED' : 'printed layout'}`);
console.log('');

let turnsPlayed = 0;
let hitTurnCap = false;
let loopError = null;

try {
  while (!gs.gameOver) {
    if (turnsPlayed >= MAX_TURNS) {
      hitTurnCap = true;
      break;
    }
    turnsPlayed++;

    const playerId = gs.currentPlayerIndex;
    let actionsThisTurn = 0;

    while (actionsThisTurn < MAX_ACTIONS_PER_TURN && !gs.gameOver) {
      actionsThisTurn++;
      let action;
      try {
        action = SKIP.length ? chooseFiltered(gs, playerId) : await bot.decideAction(gs, playerId);
      } catch (err) {
        record('decideAction', err);
        break;
      }
      if (!action || action.endTurn || action.type === 'endTurn') break;
      perform(gs, action, playerId);
    }

    // Since 26 July 2026 getValidActions() offers the Lucky Fish, so the bots
    // propose it on their own and these pokes are a backstop rather than the only
    // coverage: they still exercise the paths on a --skip run, and they fire the
    // shapes a bot does not (a fish with no extra action attached).
    //
    // The pokes must respect the same preconditions a player would: only one
    // side action per turn (§7.1/§7.4, now enforced by the engine), and a fish
    // plus the coins for YOUR next Palace slot (R1/§7.4). Firing them blind
    // guaranteed rejections every run, which is noise in the tally rather than
    // coverage — a failure here should mean a real defect.
    //
    // BAL-19: Prosperity is a MAIN action, so it needs an unspent main action and
    // nothing else — no card, no purse, no board position. It is the one action
    // that is never unavailable, which is the whole point of it, so a refusal
    // here is a real defect rather than an unlucky board.
    //
    // Poked BEFORE the side actions on purpose: the rule's claim is that taking
    // the money leaves the side action alone, so if the engine ever started
    // closing sideActionDone here, every fish and goal poke below would stop
    // firing and the run would show it.
    const p = gs.players[playerId];
    const sideFree = () => !gs.gameOver && !gs.turnState.sideActionDone;

    if (!gs.gameOver && !gs.turnState.mainActionDone
        && !gs.turnState.pendingLuckyFishAction && rng() < 0.08) {
      perform(gs, { type: 'prosperity' }, playerId);
    }
    if (sideFree() && p.fish > 0 && p.fishPlaced < LUCKY_FISH_COSTS.length
        && p.coins >= LUCKY_FISH_COSTS[p.fishPlaced] && rng() < 0.08) {
      perform(gs, { type: 'luckyFish' }, playerId);
    }

    if (gs.gameOver) break;

    try {
      endTurn(gs);
    } catch (err) {
      record('endTurn', err);
      break;
    }
    record('endTurn', null);

    if (!gs.gameOver) {
      try {
        checkEndGame(gs);
        record('checkEndGame', null);
      } catch (err) {
        record('checkEndGame', err);
      }
    }
  }
} catch (err) {
  loopError = err;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}
function padL(s, n) {
  s = String(s);
  return s.length >= n ? s : ' '.repeat(n - s.length) + s;
}

console.log('-'.repeat(78));
console.log('ACTION ATTEMPTS');
console.log('-'.repeat(78));
console.log(pad('action', 22) + padL('tries', 7) + padL('ok', 7) + padL('fail', 7) + padL('ok %', 8) + '   distinct errors');
console.log('-'.repeat(78));

const rows = [...stats.entries()].sort((a, b) => b[1].attempts - a[1].attempts);
let totalAttempts = 0;
let totalFail = 0;
for (const [type, s] of rows) {
  totalAttempts += s.attempts;
  totalFail += s.fail;
  const pct = s.attempts ? ((s.ok / s.attempts) * 100).toFixed(0) + '%' : '-';
  console.log(
    pad(type, 22) + padL(s.attempts, 7) + padL(s.ok, 7) + padL(s.fail, 7) + padL(pct, 8) + padL(s.errors.size, 12)
  );
}
console.log('-'.repeat(78));
console.log(
  pad('TOTAL', 22) +
    padL(totalAttempts, 7) +
    padL(totalAttempts - totalFail, 7) +
    padL(totalFail, 7) +
    padL(totalAttempts ? (((totalAttempts - totalFail) / totalAttempts) * 100).toFixed(0) + '%' : '-', 8)
);
console.log('');

const withErrors = rows.filter(([, s]) => s.errors.size > 0);
if (withErrors.length) {
  console.log('-'.repeat(78));
  console.log('DISTINCT ERRORS BY ACTION');
  console.log('-'.repeat(78));
  for (const [type, s] of withErrors) {
    console.log(`${type}:`);
    const sorted = [...s.errors.entries()].sort((a, b) => b[1] - a[1]);
    for (const [msg, count] of sorted) {
      console.log(`   ${padL('x' + count, 7)}  ${msg}`);
    }
  }
  console.log('');
}

console.log('-'.repeat(78));
console.log('FINAL STATE');
console.log('-'.repeat(78));
console.log(`gameOver:       ${gs.gameOver}`);
console.log(`reason:         ${gs.gameOverReason ?? '(none)'}`);
console.log(`turns played:   ${turnsPlayed}   (engine turnCount: ${gs.turnCount})`);
console.log(`sorin left:     ${gs.sorinSupply}`);
console.log(`bridges built:  ${gs.bridges.length}`);
const goalsLeft = (gs.publicGoalStacks || []).reduce((n, s) => n + s.cards.length, 0);
console.log(`public goals:   ${goalsLeft} cards remaining`);
if (loopError) {
  console.log('');
  console.log('GAME LOOP THREW (outside per-action handling):');
  console.log(loopError.stack || String(loopError));
}
console.log('');

console.log(pad('player', 12) + padL('score', 8) + padL('coins', 8) + padL('fish', 7) + padL('floors', 8) + padL('bridges', 9) + padL('workers', 9));
console.log('-'.repeat(78));
for (const p of gs.players) {
  const onBoard = Object.values(gs.islands).reduce((n, i) => n + (i.workers[p.id] || 0), 0);
  const bridges = gs.bridges.filter(b => b.ownerId === p.id).length;
  console.log(
    pad(p.name, 12) +
      padL(p.score, 8) +
      padL(p.coins, 8) +
      padL(p.fish, 7) +
      padL(p.pagodaFloorsRemaining, 8) +
      padL(bridges, 9) +
      padL(onBoard, 9)
  );
}
console.log('');

// ---------------------------------------------------------------------------
// Assertions — collected, all reported, then exit code set
// ---------------------------------------------------------------------------

const assertions = [];
function expect(label, fn) {
  try {
    fn();
    assertions.push({ label, ok: true });
  } catch (err) {
    assertions.push({ label, ok: false, detail: err.message });
  }
}

expect('game terminated (gameOver === true)', () => {
  assert.ok(!hitTurnCap, `hit the ${MAX_TURNS}-turn cap without ending — possible non-termination`);
  assert.strictEqual(gs.gameOver, true, 'game loop exited but gameOver is false');
});

expect('game loop did not throw', () => {
  assert.ok(!loopError, loopError ? String(loopError.message || loopError) : '');
});

expect('game-over reason is set', () => {
  assert.ok(gs.gameOverReason, 'gameOver is set but gameOverReason is null');
});

expect('every player has a finite numeric score', () => {
  for (const p of gs.players) {
    assert.strictEqual(typeof p.score, 'number', `${p.name} score is ${typeof p.score}`);
    assert.ok(Number.isFinite(p.score), `${p.name} score is ${p.score}`);
  }
});

expect('no player has negative coins', () => {
  for (const p of gs.players) {
    assert.ok(p.coins >= 0, `${p.name} has ${p.coins} coins`);
  }
});

// The table above has always COUNTED refused actions; nothing ever failed on
// them, so a bot proposing a move the engine rejects showed up as a number
// nobody was reading. It is never benign: a refusal leaves the state untouched,
// so in the real UI loop the same bot re-proposes the same move against the
// same board forever (bug ffbug-20260801-164532-w780 — the bot offered a
// fish-bought Prosperity, which §7.4 does not sell, and hung the game).
//
// Every proposal here comes from getValidActions() and the bot planners, so any
// refusal at all means the bot and the engine disagree about the rules.
expect('the engine refused no action the bots proposed', () => {
  const refused = [...stats.entries()].filter(([, s]) => s.fail > 0);
  assert.strictEqual(
    refused.length,
    0,
    'the bots proposed actions the engine threw on:\n' +
      refused.map(([type, s]) =>
        `         ${type}: ${s.fail}/${s.attempts} refused — ` +
        [...s.errors.keys()].join(' | ')
      ).join('\n')
  );
});

console.log('-'.repeat(78));
console.log('ASSERTIONS');
console.log('-'.repeat(78));
let failed = 0;
for (const a of assertions) {
  if (a.ok) {
    console.log(`PASS  ${a.label}`);
  } else {
    failed++;
    console.log(`FAIL  ${a.label}`);
    console.log(`         ${a.detail}`);
  }
}
console.log('-'.repeat(78));
console.log(`${assertions.length - failed}/${assertions.length} assertions passed.`);
console.log('');

process.exit(failed === 0 ? 0 : 1);
