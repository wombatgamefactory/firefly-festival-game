/**
 * Heuristic bot - evaluates actions based on strategic scoring
 *
 * Deliberately one-ply: every legal action is scored on its own, in approximate
 * VP, and the best one is played. No search, no opponent modelling. The bar is
 * "plays sensibly and never proposes an illegal move", not "plays well".
 *
 * The bot is the project's correctness harness (tests/smoke.mjs plays bot vs
 * bot), so the FIRST duty of every scorer here is to return null rather than
 * propose something the engine will refuse. A rejected action is a failed test,
 * not a bad move.
 *
 * Rules conformance, 25 July 2026 (see RULES_FIX_CONTRACT.md):
 *   R3  one movement = a run of the mover's OWN bridges (any length, free), or
 *       a single hop over ONE opponent bridge (1 coin). Nothing else.
 *   R4  public goals award VP only - reward tiles are gone.
 *   BAL-19 the Lucky Fish side action does ONE thing again: spend a fish for an
 *       extra main action. The catch-up job is a fifth MAIN action — take
 *       PROSPERITY.coins and nothing else (§5.5). It costs the main action and
 *       leaves the side action alone, so the bot may take the money AND still
 *       claim a goal or spend a fish the same turn. §7.3 stays deleted outright.
 *   R1  Lucky Fish is priced off the player's own `fishPlaced`, not a track.
 *   R8  pagoda rewards are printed per tile, not flat coins by island size.
 *   B1/B2 a festival needs the island's minimum pagoda height AND at least as
 *       many BRIDGES touching the island as the pagoda is tall. Unique bridge
 *       pieces, any owner; length is irrelevant and a second bridge alongside
 *       an existing one counts again (Dean, 26 July 2026).
 *   B4  no pagodas on starter islands.
 *
 * 26 July 2026: the Lucky Fish scorer had been here all along, but
 * getValidActions() never offered the action, so neither bot could ever play one.
 * With it on the menu it was rebuilt around what actually decides it - see
 * planExtraMainActions(). scoreProsperity() is the same exercise for BAL-19's
 * Prosperity, and inherits the rescue machinery the deleted fish sacrifice and
 * private-goal bin were both built on.
 */

import { getValidActions, getBridgeCells, getIslandPieceCounts,
         prosperityPayout, isRaceMode, getRaceGoalClaimBlock } from '../engine/game.js';
import { getChainBonus, getIslandGroupSize } from '../engine/scoring.js';
import { describeProgress, checkGoalCondition } from '../engine/goal-conditions.js';
import {
  FESTIVAL,
  getRaceGoalPayouts,
  festivalSorinBonus,
  ISLAND_SIZES,
  PROSPERITY,
  LUCKY_FISH_COSTS,
  STARTING_RESOURCES,
  MAX_BRIDGES_PER_CONNECTION,
} from '../engine/rules.js';

// ---------------------------------------------------------------------------
// Tuning constants. All scores are in "roughly VP", so they can be compared.
// ---------------------------------------------------------------------------

/** Coins are worth no VP at the end of the game - only what they buy. */
const COIN_VP = 0.5;
/** A piece on an island only pays out if a festival is ever held there. */
const FESTIVAL_ODDS = 0.7;
/** VP handed to an opponent hurts, but less than VP gained helps. */
const OPPONENT_VP_WEIGHT = 0.6;
/**
 * How much of the opponents' festival payout you actually AVOID by declining,
 * when a rival is also able to call that festival. Nearly none: they can call it
 * themselves and pocket the Firefly Bonus too. See the note in scoreFestival().
 */
const CONTESTED_VP_AVOIDABLE = 0.15;
/**
 * A festival caps that island's pagoda and spends a Sorin off the shared clock.
 * Small: the cap only costs you if you still wanted to build there, and running
 * the clock down is not in itself bad. This was 4, which on its own exceeded the
 * median margin by which festivals were being out-bid.
 */
const FESTIVAL_OVERHEAD = 1;
/** A worker off the board is worth about this much once placed. */
const WORKER_VP = 1.5;
/** Expected value of an unseen private goal card drawn from the deck. */
const PRIVATE_GOAL_DRAW_VP = 3;
/**
 * Coin scarcity, for the actions that trade in coins by the handful (both halves
 * of the Lucky Fish - see marginalCoinValue()). At or above the floor a coin is
 * worth the flat COIN_VP; at nothing in the purse it is worth the multiplier
 * times that.
 *
 * The floor is 4 because that is about the span of a bridge worth building on
 * either board, so a player below it is a player who may not be able to build at
 * all. The multiplier is 2, which puts a coin at 1 VP when broke.
 */
const COIN_SCARCITY_FLOOR = 4;
const COIN_SCARCITY_MULTIPLIER = 2;
/**
 * What a rescue is worth ON TOP of the face value of the coins, to a player it
 * actually rescues — one with no main action at all, for whom the coins buy back
 * a turn rather than topping up a purse (see coinsBuyBackATurn()).
 *
 * This is the term that makes the discard STATE-DEPENDENT, and it has to be: a
 * flat valuation would have the bot dump a card every game or never, and either
 * way the measurement says nothing about the rule. BAL-17's whole claim is that
 * the same action is obviously right for a stuck player holding a dead card and
 * obviously wrong for a healthy one holding two live ones, so the scorer has to
 * be able to tell those apart.
 */
const BROKE_TURN_VP = 3;
/**
 * What placing a fish costs beyond its coins: it puts your own price up (3 -> 5
 * -> 7, R1) and the fish only comes back if a festival is later held somewhere
 * you have a worker. Small, but enough that the bot does not fish away its purse
 * on marginal second actions.
 *
 * Tuned on the head-to-head harness (one seat allowed to fish, the rest not, 50
 * 3-player games): the fishing seat won 65% at 0, 78% at 1 and 66% at 3. Both
 * ends lose the same way - at 0 it fishes away the coins its bridges needed, at 3
 * it declines fish that would have paid.
 */
const FISH_SLOT_VP = 1;
/**
 * The surplus of one Lucky Fish spend at the reset price - what the extra main
 * action is worth once its 3 coins and its slot cost are paid. Measured off the
 * self-play harness, where a fish mostly buys a pagoda floor (7 of the 15 a game)
 * worth 4-6 VP against a 3-coin, 1-slot outlay.
 *
 * This is the price tag on a fish as a HOLDING, which is what a festival's restock
 * hands back (R1) - see fishRestockValue().
 *
 * Worth 4.6 percentage points of win rate on its own: measured over 240 3-player
 * games across 5 seeds, the seat using the new side actions won 73.3% with this at
 * 0 (the bot blind to the restock, as it was until 26 July 2026) and 81.6% at 2
 * with the attendee penalty dropped. Do not raise it much: at 4 the bot starts
 * chasing restocks over the board position that earns the VP.
 */
const FISH_OPTION_VP = 2;
/**
 * Belt-and-braces only. This used to guard a real engine gap: holdFestival()
 * did not check pagoda.sorinCapped, so one island could host a festival every
 * turn, and left to itself the bot farmed a single big island - games ended in
 * 14 turns on 350 VP.
 *
 * Dean ruled on 25 July 2026 that an island hosts exactly one festival, and the
 * engine now enforces it in both holdFestival() and getValidActions(), so a
 * capped island should never reach the scorer at all. The penalty is kept as a
 * fallback in case the two ever disagree again.
 */
const REPEAT_FESTIVAL_PENALTY = 30;
/** Play nothing rather than something actively harmful. */
const END_TURN_THRESHOLD = -1;
/**
 * How much of a bridge's island-presence value a SECOND bridge of ours on the
 * same connection is worth. Not zero - it is a real extra piece and
 * it scores the island rate again at a festival - but a small fraction of the
 * first one: both bridges pay out in exactly the same worlds (a festival on one
 * of those two islands), whereas the same tokens spent on a new pair pay out in
 * more of them, and since Dean's 25 July 2026 B2 ruling a duplicate does nothing
 * at all for festival eligibility.
 *
 * Tuned against Dean's "it is rarely a good move to build a duplicate bridge":
 * over 30 3-player games, the share of bridges built onto a connection the
 * builder already owned ran 12-13% before this change, 8% at weight 0.4 and 4%
 * at 0.15. Duplicates that survive at 0.15 are the ones with a second reason -
 * an extra festival payout, or a Hubs / Double Bridges goal. See scoreBridge().
 */
const DUPLICATE_PRESENCE_WEIGHT = 0.15;
/**
 * Option value of one bridge TOKEN, charged on top of the coin cost once the
 * supply starts running down. The scorer used to charge only coins, so with a
 * full purse the bot treated tokens as free and spent them doubling up
 * connections it had already bought.
 */
const BRIDGE_TOKEN_VP = 0.6;
/**
 * How many workers the bot will walk across a bridge as it builds it (§5.1). The
 * engine sets no limit — every worker on either end may cross — but the value of
 * the second one is nearly always negative anyway (it empties the island behind
 * it), so this is a guard on the loop rather than a rule.
 */
const MAX_BRIDGE_CROSSINGS = 3;

// One Main Action and one optional Side Action per turn.
const MAIN_ACTION_TYPES = ['bridge', 'pagoda', 'festival', 'move3'];
const SIDE_ACTION_TYPES = [
  'completePublicGoal',
  'completePrivateGoal',
  // Race mode: claiming a race goal spends the same one side action.
  'claimRaceGoal',
  'luckyFish',
  'spendLuckyFish',
  // BAL-29: Prosperity is the Lucky Fish's second destination and spends the
  // same one side action, so it belongs HERE and not in MAIN_ACTION_TYPES. A
  // no-slot version was tried and rejected on measurement; if it ever comes
  // back, this entry is what has to move.
  'prosperity',
];

/**
 * What a Lucky Fish may buy at THE PALACE (§7.4): "one of the 4 main actions
 * (Build a Bridge, Build a Pagoda, Move 3, Hold a Festival)".
 *
 * Since BAL-29 this is the same set as MAIN_ACTION_TYPES, because Prosperity is
 * no longer a main action. It is KEPT as its own list anyway: the two answer
 * different questions ("does this spend my main action?" and "can a Palace fish
 * pay for this?"), and they have already diverged once. BAL-19 added Prosperity
 * to MAIN_ACTION_TYPES and the fish planner, reading that list, started offering
 * it - the bot proposed a fish-bought Prosperity every turn, the engine refused
 * it every turn, and the AI loop retried forever (bug
 * ffbug-20260801-164532-w780). Collapsing them into one constant re-arms that.
 *
 * Note that a fish can now reach Prosperity by the OTHER route - placing it on
 * the Prosperity area - but that is not a purchase and never comes through here.
 */
const LUCKY_FISH_ACTION_TYPES = ['bridge', 'pagoda', 'festival', 'move3'];

// ---------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------

/**
 * MOVE 3 REPETITION GUARD
 * -----------------------
 * A player who is out of coins and whose reachable non-starter islands are all
 * capped used to have exactly ONE legal action left: Move 3, because the §7.3
 * catch-up action of the day was locked behind 4 VP they did not have. The bot
 * then shuttled a worker A -> B -> A forever, because each individual hop looks
 * fine in isolation — measured, one game in a hundred ran to the turn cap on 420
 * consecutive Move 3s with both players on 0 points.
 *
 * This remembers the recent worker layouts each player has already produced and
 * refuses a Move 3 that recreates one. It is keyed on the game state object in a
 * WeakMap rather than stored on the state itself, so nothing is added to the
 * JSON the undo system snapshots and no engine behaviour changes.
 *
 * NOTE: this stops the shuffling; it does NOT resolve the underlying position.
 * BAL-17's discard is what gives that position a way out of itself — 3 coins for
 * a card, once a turn, available to anyone still holding one — but a player with
 * an empty hand has no valve at all, so this guard is still doing real work.
 */
const recentLayouts = new WeakMap();   // gameState -> Map<playerId, string[]>
const LAYOUT_MEMORY = 6;               // how many of a player's own layouts to remember

/** A compact, order-stable fingerprint of where this player's workers stand. */
function workerLayoutKey(gameState, playerId) {
  const parts = [];
  for (const islandId of Object.keys(gameState.islands).sort()) {
    const count = gameState.islands[islandId].workers[playerId] || 0;
    if (count > 0) parts.push(`${islandId}:${count}`);
  }
  return parts.join(',');
}

/** What the layout WOULD be after these movements, without touching the state. */
function layoutAfter(gameState, playerId, movements) {
  const counts = {};
  for (const islandId of Object.keys(gameState.islands)) {
    const n = gameState.islands[islandId].workers[playerId] || 0;
    if (n > 0) counts[islandId] = n;
  }
  for (const movement of movements || []) {
    const path = movement && movement.path;
    if (!Array.isArray(path) || path.length < 2) continue;
    const from = path[0];
    const to = path[path.length - 1];
    counts[from] = (counts[from] || 0) - 1;
    if (counts[from] <= 0) delete counts[from];
    counts[to] = (counts[to] || 0) + 1;
  }
  return Object.keys(counts).sort().map(id => `${id}:${counts[id]}`).join(',');
}

function rememberLayout(gameState, playerId, key) {
  let perPlayer = recentLayouts.get(gameState);
  if (!perPlayer) {
    perPlayer = new Map();
    recentLayouts.set(gameState, perPlayer);
  }
  const history = perPlayer.get(playerId) || [];
  history.push(key);
  if (history.length > LAYOUT_MEMORY) history.shift();
  perPlayer.set(playerId, history);
}

function isRepeatLayout(gameState, playerId, key) {
  const perPlayer = recentLayouts.get(gameState);
  if (!perPlayer) return false;
  const history = perPlayer.get(playerId);
  return Boolean(history && history.includes(key));
}

/**
 * Would this action shuffle workers back into a layout this player has just
 * been in (or leave them exactly where they are)?
 *
 * Exported because the guard has to live with whoever DRIVES the bot, not
 * inside scoreAction(): the scorer is documented as a pure function and is used
 * for diagnostics, so it must not carry memory. Any harness that picks actions
 * by calling scoreAction() directly — the simulator's jitter and archetype bots
 * do — needs to apply this itself, or it inherits the livelock.
 */
export function isPointlessMove3(gameState, playerId, action) {
  if (!action || action.type !== 'move3') return false;
  const key = layoutAfter(gameState, playerId, action.movements);
  return key === workerLayoutKey(gameState, playerId) || isRepeatLayout(gameState, playerId, key);
}

/**
 * Kept as a no-op export after BAL-19 deleted the game's only free action.
 *
 * Harnesses that rank actions by calling scoreAction() directly — the simulator's
 * jitter and archetype bots — import this, and a free action may well come back;
 * leaving the hook in place costs nothing and saves rediscovering that those
 * drivers need it. Always false today: Prosperity is a main action, so it is
 * gated by mainActionDone and competes on the same scale as every other one.
 */
export function isHarmfulFreeAction(/* action, score */) {
  return false;
}

/** Record an action the driver actually played, so the guard above can see it. */
export function noteChosenAction(gameState, playerId, action) {
  if (!action || action.type !== 'move3') return;
  rememberLayout(gameState, playerId, layoutAfter(gameState, playerId, action.movements));
}

export async function decideAction(gameState, playerId) {
  const actions = filterByTurnState(gameState, getValidActions(gameState, playerId));

  if (actions.length === 0) {
    return { endTurn: true };
  }

  const scoredActions = [];
  for (const action of actions) {
    const scored = scoreAction(gameState, action, playerId);
    // null = the bot cannot flesh the action out legally (no affordable bridge
    // route, no legal worker move); proposing it would just throw.
    if (!scored) continue;
    scoredActions.push(scored);
  }

  // Best first, so dropping a repeat falls through to the next real option
  // rather than to nothing.
  scoredActions.sort((a, b) => b.score - a.score);

  for (const scored of scoredActions) {
    if (scored.score <= END_TURN_THRESHOLD) break;

    // A FREE action is held to a STRICTER bar than everything else, and has to
    // be: END_TURN_THRESHOLD is -1 because a main action worth -0.5 VP can still
    // be the best use of a turn that has to be spent somehow. A free action is
    // never in that position — nothing competes with it, so its zero point is
    // exact, and playing one that scores below zero is a straight loss.
    //
    // BAL-19 left no free actions in the game, so this is a no-op today; the
    // hook is kept because a free action may come back and every harness that
    // drives the bot by calling scoreAction() directly needs it. See
    // isHarmfulFreeAction().
    if (isHarmfulFreeAction(scored.action, scored.score)) continue;

    if (scored.action.type === 'move3') {
      const key = layoutAfter(gameState, playerId, scored.action.movements);
      // Shuffling back to a layout this player has just been in achieves
      // nothing. Skip it and consider the next-best action instead.
      if (key === workerLayoutKey(gameState, playerId) || isRepeatLayout(gameState, playerId, key)) {
        continue;
      }
      rememberLayout(gameState, playerId, key);
    }

    return scored.action;
  }

  return { endTurn: true };
}

export function getHeuristicAction(gameState, playerId) {
  return decideAction(gameState, playerId);
}

/**
 * DUPLICATES ENGINE RULE (turn structure).
 * getValidActions() does not look at gameState.turnState, so it will happily
 * offer a second Main Action in the same turn; the engine then throws and
 * main.js swallows it. Filter here until getValidActions() does it itself.
 *
 * Exported so randomBot can use the same gate - there is nowhere shared to put
 * it without adding a file the engine does not know about.
 *
 * Note that this drops a main action once mainActionDone even when a Lucky Fish
 * has paid for another one. That is deliberate: a bot's fish arrives with its
 * extra action already attached (planLuckyFish()), so it never needs to come back
 * for the entitlement, and honouring `pendingLuckyFishAction` here would be a
 * second, unmetered route to the same free action.
 */
export function filterByTurnState(gameState, actions) {
  const turnState = gameState.turnState || {};

  return (actions || []).filter(action => {
    if (!action || action.endTurn || action.type === 'endTurn') return false;
    // PROSPERITY.freeAction is the measured-and-rejected no-slot arm, off in
    // every committed build. When a harness turns it on, Prosperity is not a
    // side action at all and must not be filtered as one — without this the arm
    // measures a half-free rule and reports a number that flatters it.
    if (PROSPERITY.freeAction && action.type === 'prosperity') return true;
    if (turnState.mainActionDone && MAIN_ACTION_TYPES.includes(action.type)) return false;
    if (turnState.sideActionDone && SIDE_ACTION_TYPES.includes(action.type)) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/**
 * Score one action. Returns { score, action } - `action` may carry extra fields
 * the engine needs but getValidActions() left off (a move3 path, for instance).
 * Returns null if the action cannot be played legally.
 *
 * Exported for diagnostics: it is a pure function of the state, so a harness can
 * ask "what did the bot think this was worth?" and attribute a decision, which
 * is the only practical way to tell a tuning problem from a rules problem.
 */
export function scoreAction(gameState, action, playerId) {
  const result = evaluateAction(gameState, action, playerId);
  if (!result) return null;

  // Small jitter so equal-scoring actions do not always resolve the same way.
  return { score: result.score + Math.random() * 0.5, action: result.action };
}

/**
 * scoreAction() without the jitter.
 *
 * Split out because planExtraMainActions() scores the four main actions against
 * each other to decide what a Lucky Fish should buy, and that comparison is then
 * scored AGAIN as the fish's own value. Jittering both would add noise twice and
 * let a 0.5 VP wobble decide which action the fish paid for.
 */
function evaluateAction(gameState, action, playerId) {
  let result = null;

  switch (action.type) {
    case 'festival':
      result = scoreFestival(gameState, action, playerId);
      break;
    case 'bridge':
      result = scoreBridge(gameState, action, playerId);
      break;
    case 'pagoda':
      result = scorePagoda(gameState, action, playerId);
      break;
    case 'move3':
      result = scoreMove3(gameState, action, playerId);
      break;
    case 'completePublicGoal':
      result = scorePublicGoal(gameState, action);
      break;
    case 'completePrivateGoal':
      result = scorePrivateGoal(gameState, action, playerId);
      break;
    case 'claimRaceGoal':
      result = scoreRaceGoal(gameState, action, playerId);
      break;
    case 'luckyFish':
    case 'spendLuckyFish':
      result = scoreLuckyFish(gameState, action, playerId);
      break;
    case 'prosperity':
      result = scoreProsperity(gameState, action, playerId);
      break;
    default:
      return null;
  }

  return result || null;
}

/**
 * Hold a Festival.
 * Everyone scores their own pieces on the island at the island's rate, so a
 * festival can be a gift to an opponent. The caller alone gets the Firefly
 * Bonus - FESTIVAL.fireflyBonusPerWorker per worker of ANY owner on the festival
 * island and on every island one bridge away (B3).
 */
function scoreFestival(gameState, action, playerId) {
  const islandId = action.islandId;

  // B1/B2. getValidActions() is supposed to apply these too, but a festival the
  // engine refuses is a failed action in the harness, so check independently.
  if (!festivalStructureReady(gameState, islandId)) return null;

  // BAL-18 removed the majority requirement, so presence is the whole of the
  // per-player half of §5.4: a worker of your own, standing here.
  if ((gameState.islands[islandId].workers[playerId] || 0) === 0) return null;

  const vp = islandVP(gameState, islandId);
  const pieces = countIslandPieces(gameState, islandId);

  let mine = 0;
  let theirs = 0;
  for (const id in pieces) {
    if (Number(id) === playerId) mine += pieces[id];
    else theirs += pieces[id];
  }

  let score = mine * vp;
  score += estimateFireflyBonus(gameState, islandId);

  // The Sōrin Bonus (Dean, 7 August 2026). Straight VP to the caller and no
  // estimate is needed - the rung is a fact about the game state, not about this
  // island - so it goes in at face value.
  //
  // Note what this does to the DECLINE branch below, which is the whole point of
  // the rule: unlike the island's VP, the bonus is not withheld by passing. A
  // rival who calls the festival instead takes the same rung, and the bot's next
  // festival is then worth one rung less whatever it does. So the bonus is
  // charged as a gain here and NOT discounted by CONTESTED_VP_AVOIDABLE - waiting
  // never preserves it.
  score += festivalSorinBonus(gameState.festivalsHeld || 0);

  // What declining ACTUALLY costs. The old model charged the opponents' payout
  // in full against every festival, as though passing meant the island never
  // scored. It does not: any rival with a worker here can call the very same
  // festival next turn. Then they collect the opponents' VP anyway AND take the
  // Firefly Bonus that would have been yours. Measured over 40 3-player games:
  // of the festivals the bot passed over, 63% could have been called by a rival
  // immediately.
  //
  // So the penalty only applies to the extent that YOU are the one choosing
  // whether the island ever pays out. Sole possible caller: full weight. Rival
  // ready to take it: nearly none, because their VP is not yours to withhold.
  //
  // BAL-18 makes this MORE common, not less: presence alone now qualifies, so
  // every rival standing on the island is a caller-in-waiting. The old test
  // asked for a rival among the piece leaders as well.
  const rivalCanCallToo = gameState.players.some(
    rival => rival.id !== playerId && (gameState.islands[islandId].workers[rival.id] || 0) > 0
  );
  const avoidable = rivalCanCallToo ? CONTESTED_VP_AVOIDABLE : 1;
  score -= theirs * vp * OPPONENT_VP_WEIGHT * avoidable;

  // R1, step 2 of holdFestival(): EVERY player with a worker on the island takes
  // their fish back out of the Palace and has their price reset to the first rung
  // with them. The caller always qualifies - a festival needs a worker there - so
  // a festival called while your fish are all spent hands you three fresh side
  // actions at 3 coins each. This was missing entirely, which meant the bot could
  // not see the cheapest restock in the game and treated a placed fish as gone.
  //
  // The attendees' restock is deliberately NOT charged against the festival, and
  // that is not an oversight - it was implemented, measured and removed. The
  // reasoning is the CONTESTED_VP_AVOIDABLE argument above, only stronger: the VP
  // on this island is unique to this island, but a rival's fish come back at ANY
  // festival they attend for the rest of the game, including ones they call
  // themselves. Declining therefore withholds almost none of it, and charging it
  // in full pushed the bot back towards the over-declining that
  // CONTESTED_VP_AVOIDABLE exists to cure. Measured over 240 3-player games on 5
  // seeds, the seat using these actions won 81.6% without the penalty and 77.9%
  // with it.
  score += fishRestockValue(gameState, playerId);

  score -= FESTIVAL_OVERHEAD;

  if (gameState.islands[islandId].pagoda.sorinCapped && hasUncappedFestivalTarget(gameState, playerId)) {
    score -= REPEAT_FESTIVAL_PENALTY;
  }

  return { score, action };
}

/**
 * Everything a festival needs from the island itself, independent of who is
 * asking: not a starter, not already used, a pagoda at least as tall as the
 * island's printed minimum (B1 / R9 - Small 1, Medium 3, Large 5), and at least
 * as many BRIDGES touching the island as the pagoda is tall (B2, all owners).
 *
 * Note the shape of B2: a tall pagoda still outruns a thinly bridged island, but
 * the cure is any bridge at all - including a second one alongside an existing
 * crossing, since B10 allows 3 per pair. scorePagoda() and scoreBridge() below
 * both price that in.
 */
function festivalStructureReady(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  if (!islandState) return false;
  if (islandState.isStarter) return false;
  if (islandState.pagoda.sorinCapped) return false;

  const size = islandState.tile ? islandState.tile.size : null;
  const sizeInfo = size ? ISLAND_SIZES[size] : null;
  if (!sizeInfo) return false;

  const height = islandState.pagoda.floors.length;
  if (height < sizeInfo.minFestivalHeight) return false;

  return countBridgesOnIsland(gameState, islandId) >= height;
}

/**
 * Could this player hold a festival somewhere that has not been used already?
 * Mirrors the festival legality test in getValidActions(): the island's height
 * and bridge-count requirements, plus a worker of this player's standing there.
 * Since BAL-18 that is the whole test - there is no majority clause left.
 */
function hasUncappedFestivalTarget(gameState, playerId) {
  for (const islandId in gameState.islands) {
    const islandState = gameState.islands[islandId];
    if ((islandState.workers[playerId] || 0) === 0) continue;
    if (festivalStructureReady(gameState, islandId)) return true;
  }
  return false;
}

/**
 * Build a Bridge.
 * The immediate board presence is the small part. The big part is the end-game
 * chain bonus: up to 40 VP off the board's table, plus 15 VP for the longest
 * chain overall. A bridge that lengthens our chain is worth far more than one
 * that does not, so that delta is scored directly.
 *
 * Since R3, a bridge is also MOBILITY: a worker runs any distance over the
 * owner's own bridges for free, but pays a coin and burns a whole movement to
 * cross someone else's. Reach is therefore scored explicitly.
 */
function scoreBridge(gameState, action, playerId) {
  const connection = getConnection(gameState, action.connectionId);
  if (!connection) return null;

  const player = gameState.players[playerId];

  // A bridge costs 1 coin AND 1 bridge token per water cell it spans, so a long
  // span is expensive. getValidActions() attaches the exact cells and has
  // already dropped unaffordable and unroutable connections; recompute only if
  // the action arrived from somewhere else.
  const cells = action.cells || getBridgeCells(gameState, connection.id);
  if (!cells) return null;

  const span = cells.length;
  if (span > player.coins || span > player.bridgeTokensRemaining) {
    return null;
  }

  const { from, to } = connection;

  // Is this a SECOND bridge of ours on a pair we already own, and is the pair
  // already spanned by anybody at all? Several terms below are worth exactly
  // nothing in those cases, and paying them anyway is what had the bot building
  // A-B twice in a row instead of pushing on to C.
  const duplicateOfMine = ownBridgesOnConnection(gameState, playerId, connection.id) > 0;
  const alreadyBridged = connectionIsBridged(gameState, connection.id);

  // Deferred value: what the chain bonus table pays before and after.
  //
  // BAL-15: this reads the largest connected GROUP, so joining two separate
  // groups of our own now shows up here as the full merged size - which is the
  // move the old longest-path measure could not see the value of.
  const probe = {
    ...gameState,
    bridges: [...gameState.bridges, { id: 'probe', connectionId: connection.id, ownerId: playerId, cells: [] }],
  };
  const chainBefore = getIslandGroupSize(gameState, playerId);
  const chainAfter = getIslandGroupSize(probe, playerId);

  // Smoothed, NOT the raw table delta. The printed table only steps on even
  // lengths (4/6/8/10/12/14), so a raw delta paid 0 for every second
  // chain-extending bridge - 4->5 scored nothing, 5->6 scored 5. On those zero
  // turns a genuine frontier bridge could not out-score infill on a developed
  // pair. chainProgressValue() spreads each rung across the lengths that earn
  // it, so every bridge that lengthens the chain is paid for doing so.
  let score = chainProgressValue(gameState, chainAfter) - chainProgressValue(gameState, chainBefore);

  // BAL-30 deleted the +15 for holding the largest group of all, so the term
  // that used to sit here — a bonus for out-building every rival's network — is
  // gone with it. The bot no longer looks at anyone else's group size when
  // pricing a bridge: end-game island scoring depends only on your own network,
  // and a heuristic that still raced for the biggest would be chasing a reward
  // the engine stopped paying.

  // The bridge is a piece on BOTH islands: it scores the island's rate at any
  // festival held at either end. A duplicate of
  // ours earns this too - it really is another piece - but discounted, because
  // it pays out only in the same worlds the first one already covers.
  const presenceWeight = duplicateOfMine ? DUPLICATE_PRESENCE_WEIGHT : 1;
  score += (islandVP(gameState, from) + islandVP(gameState, to)) * FESTIVAL_ODDS * presenceWeight;

  // B2: a festival needs BRIDGES touching >= pagoda height, so a bridge onto an
  // island that is one short of legalising its own pagoda is worth more than the
  // raw island rate suggests. Since 26 July that count is bridge pieces, so
  // doubling up an already-bridged pair unlocks it just as well - deliberately
  // NOT gated on `alreadyBridged`.
  score += festivalUnlockValue(gameState, from, connection.id) +
           festivalUnlockValue(gameState, to, connection.id);

  // Firefly reach: every worker on the far island becomes firefly VP to us at a
  // festival on the near one, and the other way round. The 0.3 weight below was
  // tuned when the rate was 2; BAL-31 halved the rate and the weight has NOT
  // been re-tuned, so this term now slightly over-values a bridge into a crowd.
  // Adjacency is a property
  // of the ISLAND PAIR and ignores who owns the bridge (see
  // estimateFireflyBonus), so if anything already spans this pair the two
  // islands are adjacent already and a further bridge adds none of it.
  if (!alreadyBridged) {
    score += (totalWorkers(gameState, from) + totalWorkers(gameState, to)) * 0.3;
  }

  // R3 mobility: how many more islands our workers can reach for free. Already
  // a delta, so a duplicate of ours scores 0 here - but our FIRST bridge on a
  // pair an opponent has spanned scores properly, since it turns a paid hop into
  // a free run.
  score += (freeReachCount(gameState, playerId, connection.id) -
            freeReachCount(gameState, playerId, null)) * 0.6;

  // Hubs goals count bridges radiating from a single island.
  score += goalPressure(gameState, playerId, 'bridgesFromIsland');

  // Coins, plus the tokens themselves. Bridge tokens are a limited supply and
  // the scorer used to treat them as free; charge for them as they run down, so
  // late-game infill has to beat the new connection those tokens could buy.
  score -= span * COIN_VP;
  score -= span * BRIDGE_TOKEN_VP * tokenScarcity(player);

  // Denial: an opponent standing at either end wanted this connection too.
  // Only the bridge that CLAIMS the pair denies anything - once it is spanned,
  // stacking more of our own on top takes nothing further away from them (B10
  // allows 3 per pair, so the slot is not meaningfully contested either).
  if (!alreadyBridged) {
    for (const opponent of gameState.players) {
      if (opponent.id !== playerId && opponentUsesConnection(gameState, connection, opponent.id)) {
        score += 1;
      }
    }
  }

  // §5.1: building a bridge lets your workers walk across it there and then, for
  // nothing, as part of the build. Both bots ignored this outright — every bridge
  // either bot has ever built was handed to the engine with an empty movement
  // list — so a bot that bridged onto a fresh island then had to spend a WHOLE
  // Move 3 next turn walking onto the island it had just paid to connect. That is
  // the single reason Move 3 looked like the best action so often: the free
  // movement that should have made it unnecessary was being thrown away.
  const crossing = planBridgeCrossings(gameState, playerId, connection);
  score += crossing.value;

  // Pass the cells AND the crossings through, so buildBridge() charges for
  // exactly the lane that was scored and moves exactly the workers that were.
  return {
    score,
    action: { ...action, cells, workerMovements: crossing.movements },
  };
}

/**
 * Which of our workers should walk across a bridge we are about to build (§5.1).
 *
 * The movement is free and does not touch the Move 3 action, so the only question
 * is whether each worker is worth more on the far island than where it stands.
 * That is exactly the question scoreWorkerStep() answers for Move 3, so it is
 * asked here too rather than re-derived — one valuation of "a worker over there",
 * used by both routes.
 *
 * Greedy over an overlay, like planWorkerMoves(): take the best crossing, apply
 * it, look again. Unlike Move 3 there is no "always plan the first one" — a
 * bridge is worth building on its own and a crossing that scores nothing simply
 * does not happen.
 *
 * DUPLICATES ENGINE RULE (worker cap). planBridgeWorkerMovements() does NOT check
 * the destination's cap, so the engine would accept a crossing that overfills an
 * island. The bot declines to exploit that; see hasRoomForWorker().
 */
function planBridgeCrossings(gameState, playerId, connection) {
  // The network is built as though the bridge already exists, so a worker that
  // crosses is credited with what it can reach onward from the far side.
  const network = buildMovementNetwork(gameState, playerId, connection.id);

  const workers = {};
  for (const islandId in gameState.islands) {
    workers[islandId] = { ...gameState.islands[islandId].workers };
  }

  const ends = [
    { from: connection.from, to: connection.to },
    { from: connection.to, to: connection.from },
  ];

  const movements = [];
  let value = 0;

  // At most one crossing per worker standing at either end. In practice it stops
  // after one or two: scoreWorkerStep() charges for walking an island empty.
  for (let i = 0; i < MAX_BRIDGE_CROSSINGS; i++) {
    let best = null;

    for (const end of ends) {
      if ((workers[end.from][playerId] || 0) <= 0) continue;
      if (!hasRoomForWorker(gameState, workers, end.to)) continue;

      const option = { to: end.to, path: [end.from, end.to], toll: 0, tollOwner: null };
      const stepValue = scoreWorkerStep(gameState, playerId, network, workers, end.from, option);

      if (!best || stepValue > best.value) {
        best = { from: end.from, to: end.to, value: stepValue };
      }
    }

    if (!best || best.value <= 0) break;

    workers[best.from][playerId] -= 1;
    workers[best.to][playerId] = (workers[best.to][playerId] || 0) + 1;
    movements.push({ from: best.from, to: best.to });
    value += best.value;
  }

  return { movements, value };
}

/**
 * The chain bonus table, smoothed into a per-island value.
 *
 * getChainBonus() is a step function - the printed table (§8, B7) pays at 4, 6,
 * 8, 10, 12 and 14 islands and nothing in between - so differencing it directly
 * values half of all chain-extending bridges at zero. That is right about the
 * BANKED points and wrong about the move: a chain of 5 is strictly better placed
 * to reach the 6-rung than a chain of 4, and the bot has to be able to see it.
 *
 * This walks the gap between the rung already earned and the next one, so a
 * bridge that lengthens the chain always pays, and the total paid across both
 * halves of a rung equals the rung. With the printed table:
 *
 *     length   0     1      2     3      4    5     6
 *     value    0    1.25   2.5   3.75    5   7.5   10
 *
 * The table is read off the board, so a board with different rungs still works.
 */
function chainProgressValue(gameState, length) {
  const table = (gameState.board && gameState.board.chainBonusTable) || [];
  const banked = getChainBonus(gameState, length);

  // The rung this length has already earned, and the next one up.
  let earnedAt = 0;
  let nextAt = null;
  let nextVp = 0;

  for (const [minLength, vp] of table) {
    if (minLength <= length && minLength > earnedAt) earnedAt = minLength;
    if (minLength > length && (nextAt === null || minLength < nextAt)) {
      nextAt = minLength;
      nextVp = vp;
    }
  }

  // Top of the table - nothing further to aim at.
  if (nextAt === null || nextAt === earnedAt) return banked;

  const fraction = (length - earnedAt) / (nextAt - earnedAt);
  return banked + (nextVp - banked) * fraction;
}

/**
 * How hard to press on the bridge-token supply, 0 (plenty left) to 1 (nearly
 * out). Squared so the charge stays negligible while the supply is comfortable
 * and only bites once tokens are genuinely the constraint.
 */
function tokenScarcity(player) {
  const total = STARTING_RESOURCES.bridgeTokens || 0;
  if (!total) return 0;
  const remaining = Math.max(0, Math.min(total, player.bridgeTokensRemaining || 0));
  const used = (total - remaining) / total;
  return used * used;
}

/**
 * B2 value of laying one more bridge on an island: does it take the island from
 * "pagoda taller than its bridge count" to festival-legal?
 *
 * `connectionId` is the connection about to be built, and is deliberately NOT
 * consulted beyond existing. Dean, 26 July 2026: B2 counts unique bridge PIECES,
 * so a second bridge alongside one already spanning the same pair advances the
 * count exactly as a bridge to a fresh neighbour does.
 */
function festivalUnlockValue(gameState, islandId, connectionId) {
  const islandState = gameState.islands[islandId];
  if (!islandState || islandState.isStarter || islandState.pagoda.sorinCapped) return 0;

  const size = islandState.tile ? islandState.tile.size : null;
  const sizeInfo = size ? ISLAND_SIZES[size] : null;
  if (!sizeInfo) return 0;

  const height = islandState.pagoda.floors.length;
  if (height < sizeInfo.minFestivalHeight) return 0;

  const bridges = countBridgesOnIsland(gameState, islandId);
  return bridges < height && bridges + 1 >= height ? 2.5 : 0;
}

/**
 * Build a Pagoda.
 * A floor is a permanent piece that scores the island's rate at any
 * festival, pays the tile's printed reward (R8), and feeds the Empire and Tower
 * goals. Since B1 it is also a PREREQUISITE for a festival on the island - and
 * since B2 an over-tall pagoda on a thinly bridged island locks that festival
 * back out again.
 */
function scorePagoda(gameState, action, playerId) {
  const islandId = action.islandId;
  const islandState = gameState.islands[islandId];
  if (!islandState) return null;

  // B4 - pagodas are never legal on a starter island.
  if (islandState.isStarter) return null;
  if (islandState.pagoda.sorinCapped) return null;
  if (islandState.pagoda.floors.length >= 5) return null;
  if ((islandState.workers[playerId] || 0) === 0) return null;
  if (gameState.players[playerId].pagodaFloorsRemaining <= 0) return null;

  const vp = islandVP(gameState, islandId);
  const size = islandState.tile ? islandState.tile.size : null;
  const sizeInfo = size ? ISLAND_SIZES[size] : null;

  let score = vp * FESTIVAL_ODDS;

  // R8: the reward is printed on the tile - coins, two recruits, or a private
  // goal card - so it differs island by island rather than by size.
  score += pagodaRewardVP(islandState.tile && islandState.tile.reward);

  // BAL-18 deleted the +2 "majority pressure" bonus that used to sit here. It
  // paid a floor for pulling this player level with the piece leader, which was
  // worth something only while leading on pieces was a festival requirement.
  // With that rule gone the term scored nothing real - the floor's actual value
  // is the island rate above, the reward, the goals below and the eligibility
  // arithmetic that follows.

  // B1/B2: where does this floor leave the island's festival eligibility?
  if (sizeInfo) {
    const height = islandState.pagoda.floors.length;
    // B2 counts bridge PIECES touching the island, any owner, any length (Dean,
    // 26 July 2026), so a second bridge alongside an existing crossing counts.
    const bridges = countBridgesOnIsland(gameState, islandId);
    const capacity = islandBridgeCapacity(gameState, islandId);

    // Could this island EVER host a festival? B2 needs bridges >= the pagoda's
    // height and B1 needs the tile's printed minimum. Since a connection carries
    // up to 3 bridges, even a 2-connection island can hold 6 - above the 5-floor
    // pagoda maximum - so under the piece-counting rule this is almost never the
    // answer. Kept because the board data, not this bot, decides that.
    const canEverHost = capacity >= sizeInfo.minFestivalHeight;

    if (!canEverHost) {
      // No festival to protect and none to chase. Floors here still pay through
      // the Empire and Tower goals below, so this is neither encouraged nor
      // blocked - just left to the goal terms.
    } else if (height + 1 > capacity) {
      // PERMANENT, and it kills a festival that was genuinely available. The
      // pagoda would stand taller than the island could ever carry in bridges,
      // and floors never come back down. Large enough to lose to almost anything
      // else, because it forfeits the whole island rather than delaying it.
      score -= 12;
    } else if (height + 1 > bridges) {
      // Recoverable: the pagoda out-grows the bridges BUILT so far, but the
      // island has room for more, so a later bridge reopens it.
      score -= 3;
    } else if (height + 1 >= sizeInfo.minFestivalHeight) {
      // The island becomes (or stays) festival-legal.
      score += height + 1 === sizeInfo.minFestivalHeight ? 4 : 1;
    } else {
      // Progress towards the minimum height, which is otherwise unreachable.
      score += 1.5;
    }
  }

  const myFloors = islandState.pagoda.floors.filter(f => f.playerId === playerId).length;
  if (myFloors === 0) score += goalPressure(gameState, playerId, 'pagodaIslands');
  score += goalPressure(gameState, playerId, 'pagodaHeight');
  score += goalPressure(gameState, playerId, 'coins') * 0.3;

  return { score, action };
}

/** R8 - the printed reward on the island tile, in approximate VP. */
function pagodaRewardVP(reward) {
  if (!reward || !reward.type) return 0;
  switch (reward.type) {
    case 'coins':
      return (reward.amount || 0) * COIN_VP;
    case 'recruit':
      // R12: these land on the island the floor was built on while it has room
      // under its cap, and overflow to a start island. Valued as plain workers —
      // pricing the split would need the island's occupancy, and the caller that
      // wants it (scorePagodaBuild) is choosing between islands, not between
      // destinations.
      return (reward.amount || 0) * WORKER_VP;
    case 'privateGoal':
      return PRIVATE_GOAL_DRAW_VP;
    default:
      return 0;
  }
}

/**
 * Move 3.
 * getValidActions() reports move3 with no path at all, which the engine rejects
 * and main.js retries forever. Plan the actual moves here, then only offer the
 * action if there is a legal plan.
 */
function scoreMove3(gameState, action, playerId) {
  const plan = planWorkerMoves(gameState, playerId);
  if (!plan) return null;

  return {
    score: plan.value,
    action: { ...action, movements: plan.movements },
  };
}

/** R4 - a public goal awards the VP printed on the card and nothing else. */
function scorePublicGoal(gameState, action) {
  const stack = gameState.publicGoalStacks[action.stackIndex];
  const card = stack && stack.cards[0];
  if (!card) return null;

  return { score: card.vp, action };
}

/** Complete a Private Goal - the card's VP plus 2 coins or 1 recruited worker. */
/**
 * R11 (Dean, 26 July 2026): a private goal pays the card's VP and nothing else.
 * The old "+1 worker or 2 coins" choice is gone from the design, so there is no
 * reward to weigh and the card is worth exactly its face value.
 */
function scorePrivateGoal(gameState, action, playerId) {
  const player = gameState.players[playerId];
  const goal = player.privateGoals[action.goalIndex];
  if (!goal) return null;

  return { score: goal.vp || 0, action };
}

// ---------------------------------------------------------------------------
// RACE GOALS (goalMode 'race') - claimRaceGoal, a side action
// ---------------------------------------------------------------------------
//
// A race card pays the next free space (12 / 8 / 4 VP; 12 / 8 at two players)
// and costs one of the claimant's workers PERMANENTLY (it sits on the card).
// Each player claims each card at most once. Classic mode never reaches any of
// this: getValidActions() emits no claimRaceGoal there, and every helper below
// begins by checking isRaceMode().
//
// THE POLICY (decided by the designer):
//
//   WORKER cards (`canBeLost`) - claim the moment the bot qualifies. The thing
//     they read (workers standing on islands) can be undone by the bot's own
//     next Move 3, so a qualification is a window, not a possession.
//
//   PAGODA and BRIDGE cards (permanent: floors and bridges are never removed) -
//     HOLD. The bot qualifies but keeps its worker and does not claim, until one
//     of three things is true (see getRaceGoalHold):
//       threatened   some opponent who has not claimed the card already meets it
//                    or is one step short of it (current >= required - 1; for a
//                    per-island card, islandsMeeting >= onIslands - 1);
//       near the end estimateRemainingTurns() <= 2, plus one more turn for every
//                    additional claimable held card (a turn has ONE side action,
//                    so two held cards need two turns to cash); or one Sorin
//                    left in the supply (one festival then starts the end);
//       last space   only one payout space is left and a rival who has not
//                    claimed is at least half way there (goalProgressFraction).
//     While holding, scoreRaceGoal() returns null, which is how the bot skips an
//     action. (A score below END_TURN_THRESHOLD would do the same, but null also
//     keeps scoreAction() callers that rank without the threshold safe, and
//     isHarmfulFreeAction() is a deliberate no-op - see above.)

/** Ask goalPressure() to steer building towards unclaimed race cards. */
const RACE_GOAL_PRESSURE = true;
/** A worker spent on a card is gone for good. VP-equivalent, by personal supply. */
const RACE_WORKER_COST_PLENTY = 0.5;   // 3 or more in supply: a recruit is easy
const RACE_WORKER_COST_LOW = 1.0;      // 1-2 in supply
const RACE_WORKER_COST_EMPTY = WORKER_VP; // 0: the worker comes off an island
const RACE_SUPPLY_PLENTY = 3;
/** Own turns left at or below which held permanent cards are cashed. */
const RACE_NEAR_END_TURNS = 2;
/** Sorin left at or below which a single festival can start the end: cash now. */
const RACE_LAST_SORIN = 1;
/** A rival this far along (0-1) makes the LAST payout space worth taking now. */
const RACE_LAST_SPACE_RIVAL_PROGRESS = 0.5;
/** Island choice: share of the card's payout lost by breaking a worker card we
 *  already meet (it would have been claimed next turn) / one we are a step off. */
const RACE_BREAK_MET_FRACTION = 0.6;
const RACE_BREAK_NEAR_FRACTION = 0.3;
/** Island choice: base cost of emptying a non-starter island of our presence,
 *  and the extra when we also own a pagoda floor there (festival presence). */
const RACE_PRESENCE_LOSS = 0.3;
const RACE_FLOOR_PRESENCE_LOSS = 0.5;

function hasClaimedRaceGoal(card, playerId) {
  return card.claims.some(claim => String(claim.playerId) === String(playerId));
}

/**
 * Is this player at, or one step short of, meeting the card? One step =
 * a whole-player metric one short of the threshold, or a per-island metric one
 * island short of the number of islands required.
 */
function isWithinOneStep(gameState, playerId, condition) {
  const progress = describeProgress(gameState, playerId, condition);
  if (progress.met) return true;
  if ((progress.onIslands || 1) > 1) {
    return (progress.islandsMeeting || 0) >= progress.onIslands - 1;
  }
  return typeof progress.required === 'number'
    && (progress.current || 0) >= progress.required - 1;
}

/**
 * Should the bot sit on a card it qualifies for? Exported for the measurement
 * script (tests/race-bot-check.mjs), which counts holds with the SAME rule the
 * scorer uses rather than a copy of it.
 *
 * Returns { hold: boolean, reason: string }. reason is 'worker-card' for a
 * claim-now card, otherwise 'threatened' | 'near-end' | 'last-space' (claim) or
 * 'holding' (hold).
 */
export function getRaceGoalHold(gameState, playerId, goalIndex) {
  const card = isRaceMode(gameState) && (gameState.raceGoals || [])[goalIndex];
  if (!card) return { hold: false, reason: 'no-card' };
  if (card.canBeLost) return { hold: false, reason: 'worker-card' };

  const payouts = getRaceGoalPayouts(gameState.players.length);
  const rivals = gameState.players.filter(p =>
    String(p.id) !== String(playerId) && !hasClaimedRaceGoal(card, p.id));

  if (rivals.some(p => isWithinOneStep(gameState, p.id, card.condition))) {
    return { hold: false, reason: 'threatened' };
  }

  // Own turns left, allowing one extra turn per other card waiting to be cashed.
  const waiting = (gameState.raceGoals || []).filter((other, i) =>
    !other.canBeLost && getRaceGoalClaimBlock(gameState, playerId, i) === null).length;
  // The Sorin clock is the one estimateRemainingTurns() under-reads: at the last
  // token it still says ~4 own turns (11 table turns per token), but ANY festival
  // then fires the trigger and the game ends within a round - measured, holds
  // were being left uncashed at the final whistle. One token left = near the end.
  const triggerOneAction = (gameState.sorinSupply || 0) <= RACE_LAST_SORIN;
  if (triggerOneAction
      || estimateRemainingTurns(gameState) <= RACE_NEAR_END_TURNS + Math.max(0, waiting - 1)) {
    return { hold: false, reason: 'near-end' };
  }

  if (payouts.length - card.claims.length <= 1
      && rivals.some(p => goalProgressFraction(gameState, p.id, card.condition)
                          >= RACE_LAST_SPACE_RIVAL_PROGRESS)) {
    return { hold: false, reason: 'last-space' };
  }

  // A hold only makes sense while the game is going somewhere. A player who has
  // had nothing to build, no festival, no fish and no Prosperity - Move 3 and the
  // claim are all that is left - for RACE_STUCK_TURNS of their own turns running
  // has nothing for the worker to be saved for, and in a position nobody can end
  // the game from an unclaimed card is VP left on the table for ever. A single
  // such turn is NOT enough: being briefly broke is routine, and releasing on it
  // measured as dissolving the hold altogether (holds 11.9 -> 1.4 per game at 2p).
  if (stuckForTurns(gameState, playerId) >= RACE_STUCK_TURNS) {
    return { hold: false, reason: 'stuck' };
  }

  return { hold: true, reason: 'holding' };
}

/** Own turns in a row (as seen by the hold rule) with only Move 3 on the menu. */
const RACE_STUCK_TURNS = 3;
const stuckMemory = new WeakMap();   // gameState -> Map<playerId, { turn, count }>

/**
 * How many consecutive turns of this player's - each counted once, at the first
 * time the hold rule is asked about it - have found them stuck. Not stored on the
 * state (the undo system snapshots it), same as the Move 3 layout memory. Reset
 * to 0 the first time a turn finds them with something to do.
 */
function stuckForTurns(gameState, playerId) {
  let perPlayer = stuckMemory.get(gameState);
  if (!perPlayer) { perPlayer = new Map(); stuckMemory.set(gameState, perPlayer); }
  const turn = gameState.turnCount;
  const memo = perPlayer.get(playerId) || { turn: -1, count: 0 };
  if (memo.turn !== turn) {
    memo.count = isStuckInRace(gameState, playerId) ? memo.count + 1 : 0;
    memo.turn = turn;
    perPlayer.set(playerId, memo);
  }
  return memo.count;
}

/**
 * RACE MODE ONLY. Is this player in a position where Move 3 (and a claim) is all
 * the engine will let them do - no bridge, pagoda, festival, Lucky Fish or
 * Prosperity on the menu?
 *
 * Classic has a second exit from such a position (the 'all public goals claimed'
 * end trigger); race mode does not, so a pair of players who have run out of
 * coins, tokens or reachable building sites can shuffle until the turn cap.
 * Measured at 2p over 3,000 jittered games: 1 capped game in classic, 9 in race.
 * Used for two things, both about not wasting such a position: the hold rule
 * releases once it has lasted RACE_STUCK_TURNS turns (stuckForTurns, above) and
 * Move 3 gets a push towards a place where a pagoda can be built, immediately
 * (see scoreWorkerStep). Always false in classic, so classic play is
 * untouched. getValidActions() answers for the player whose turn it is; it is
 * only asked of the player deciding.
 */
const STUCK_PRODUCTIVE_TYPES = ['bridge', 'pagoda', 'festival', 'luckyFish', 'spendLuckyFish', 'prosperity'];
function isStuckInRace(gameState, playerId) {
  if (!isRaceMode(gameState)) return false;
  return !getValidActions(gameState, playerId).some(a => STUCK_PRODUCTIVE_TYPES.includes(a.type));
}

/** Worker cost of a claim, by what is left in the personal supply. */
function raceWorkerCost(player) {
  const supply = player.workersInPersonalSupply || 0;
  if (supply >= RACE_SUPPLY_PLENTY) return RACE_WORKER_COST_PLENTY;
  if (supply > 0) return RACE_WORKER_COST_LOW;
  return RACE_WORKER_COST_EMPTY;
}

/**
 * What it costs to take the paid worker from THIS island (supply empty only).
 * Starter islands are free to leave (no pagoda, no capacity to lose); a
 * non-starter costs a little for the presence, more if the worker is the last one
 * there and we own a floor on it, less the more of our workers share it. On top,
 * any unclaimed worker-category race card we meet, or are a step off, is charged
 * if the removal would undo it. The state is mutated and restored in `finally`,
 * as prosperityValue() does.
 */
function raceIslandLoss(gameState, player, card, islandId) {
  const island = gameState.islands[islandId];
  const mine = island ? (island.workers[player.id] || 0) : 0;
  if (mine < 1) return null;

  let penalty = 0;
  if (!island.isStarter) {
    penalty += RACE_PRESENCE_LOSS / mine;
    const ownsFloor = ((island.pagoda && island.pagoda.floors) || [])
      .some(floor => String(floor.playerId) === String(player.id));
    if (mine === 1 && ownsFloor) penalty += RACE_FLOOR_PRESENCE_LOSS;
  }

  const payouts = getRaceGoalPayouts(gameState.players.length);
  const others = (gameState.raceGoals || []).filter(other =>
    other !== card && other.canBeLost
    && !hasClaimedRaceGoal(other, player.id) && other.claims.length < payouts.length);

  const before = others.map(other => ({
    other,
    met: checkGoalCondition(gameState, player.id, other.condition),
    near: isWithinOneStep(gameState, player.id, other.condition),
  })).filter(entry => entry.near);

  if (before.length > 0) {
    island.workers[player.id] = mine - 1;
    try {
      for (const entry of before) {
        const after = describeProgress(gameState, player.id, entry.other.condition);
        const nextVP = payouts[entry.other.claims.length];
        if (entry.met && !after.met) penalty += RACE_BREAK_MET_FRACTION * nextVP;
        else if (!entry.met && !isWithinOneStep(gameState, player.id, entry.other.condition)) {
          penalty += RACE_BREAK_NEAR_FRACTION * nextVP;
        }
      }
    } finally {
      island.workers[player.id] = mine;
    }
  }
  return penalty;
}

/**
 * Claim a race goal: the payout space it would take, less what the worker costs.
 *
 *   score = payout[next space] - raceWorkerCost(supply) - raceIslandLoss(island)
 *
 * The island term only exists once the supply is empty (getValidActions() then
 * emits one variant per island, and each is scored separately so the cheapest
 * island wins). Returns null while getRaceGoalHold() says to hold.
 */
function scoreRaceGoal(gameState, action, playerId) {
  if (!isRaceMode(gameState)) return null;
  const card = (gameState.raceGoals || [])[action.goalIndex];
  const player = gameState.players[playerId];
  if (!card || !player) return null;

  const vp = getRaceGoalPayouts(gameState.players.length)[card.claims.length];
  if (vp === undefined) return null;

  if (getRaceGoalHold(gameState, playerId, action.goalIndex).hold) return null;

  let penalty = 0;
  if ((player.workersInPersonalSupply || 0) <= 0) {
    if (action.fromIslandId === null || action.fromIslandId === undefined) return null;
    penalty = raceIslandLoss(gameState, player, card, action.fromIslandId);
    if (penalty === null) return null;
  }

  return { score: vp - raceWorkerCost(player) - penalty, action };
}

/**
 * TAKE COINS (BAL-19, §5.5) — the rescue valve, and the fifth main action.
 *
 * Six mechanisms have now been measured for the job of un-sticking a player with
 * no coins and no legal build (BAL-10 to BAL-17), and the first five failed the
 * same way: 100% of players used them, every game, so they were a tax rather than
 * a decision. The sixth — binning a private goal — failed differently: it was a
 * FREE action, so it cost nothing but the card and became the standard opening,
 * with four cards binned for every one completed.
 *
 * Prosperity costs the whole MAIN ACTION, and that is what makes it a decision:
 * it is not competing with nothing, it is competing with a bridge, a pagoda, a
 * festival and a Move 3. So this scorer does NOT subtract anything for the turn
 * given up — scoreAction() ranks all five together and the best one wins.
 *
 * Two terms, each a question about this player's position:
 *
 *   what the coins are worth   scarcity-priced coin by coin, and worth NOTHING
 *                              once the purse already exceeds what the player
 *                              can spend before the game ends.
 *   does it rescue a turn      the premium that lifts the whole thing over the
 *                              line for a player with no legal main action, asked
 *                              of the engine rather than estimated.
 *
 * THE CALIBRATION THAT MATTERS: a player with a good bridge or festival on the
 * table should score those ABOVE this. If the bot takes the money every game
 * regardless of position, this scorer is wrong; fix it before concluding the rule
 * is wrong. That exact mistake has already cost this project two rounds of work.
 */

/**
 * How many coins a player realistically converts into board position per turn
 * of their own. A bridge span is 3-4 coins every couple of turns, a fish 3-5 —
 * so a purse well beyond `turns x this` is money that will still be sitting
 * there when the game ends, and the bot should not pay for more of it.
 */
const COINS_SPENDABLE_PER_TURN = 2;

/**
 * Odds a player completes a private goal they have made NO progress on at all,
 * and the extra odds the progress bar buys them.
 *
 * ANCHORED ON THE CARD AUDIT, and it has to be: 58.2% of all card-holdings are
 * completed over 600 games (private-goal-audit.md), so a scorer whose average
 * card is worth much less than 0.58 x its face value will bin cards this deck
 * would in fact have completed.
 *
 * The floor is high on purpose. A card showing NO progress is not a card in
 * trouble: a large part of this deck flips late and all at once — "have 10 coins",
 * "call a festival with 3+ opponents present", "all of your fish in the Palace" —
 * so `current / required` reads 0 right up until it reads 1. The progress bar is
 * worth something, but much less than the base rate is.
 *
 * These two numbers were 0.2 / 0.55 for one measured round, and that landed the
 * average card near 0.35 of face. The bot then binned 2.66 cards per player per
 * game — more than half of every card it ever held, against a deck that completes
 * 58% of them. Do not lower them again without re-reading that audit.
 */
const GOAL_ODDS_FLOOR = 0.45;
const GOAL_ODDS_FROM_PROGRESS = 0.4;
/**
 * Turns of this player's own needed before an UNMET card is worth its full odds.
 * A card two turns from the end of the game is nearly dead however close it is:
 * finishing it needs board changes AND the side action to claim it.
 */
const GOAL_HORIZON_TURNS = 4;

/**
 * How far along a condition is, as 0-1, off the engine's own progress reporter.
 *
 * describeProgress() is used rather than a re-derivation because the bot must not
 * hold a second opinion about what a card needs — it already imports it for
 * goalPressure(). For per-island cards (`onIslands` > 1) the honest fraction is
 * how many islands qualify, not how high the best one is.
 */
function goalProgressFraction(gameState, playerId, condition) {
  if (!condition) return 0;
  if (condition.metric === 'unimplemented') return 0;

  const progress = describeProgress(gameState, playerId, condition);
  if (progress.met) return 1;

  if ((progress.onIslands || 1) > 1) {
    return Math.max(0, Math.min(1, (progress.islandsMeeting || 0) / progress.onIslands));
  }

  const required = progress.required;
  if (typeof required !== 'number' || required <= 0) return 0;
  return Math.max(0, Math.min(1, (progress.current || 0) / required));
}

/**
 * What one private goal card in hand is worth to THIS player, in VP.
 *
 * A card whose condition is met right now is worth its full face value — the bot
 * can claim it as its very next side action, so discarding it is simply throwing
 * the VP away. Everything else is odds times face value, damped by the turns
 * left to bring it in.
 *
 * An `unimplemented` condition can never be claimed (goal-conditions.js refuses
 * it deliberately), so such a card is worth exactly nothing and is the first
 * thing that should go.
 */
function privateGoalValue(gameState, playerId, goal) {
  if (!goal) return 0;
  const vp = goal.vp || 0;
  if (vp === 0) return 0;
  if (goal.condition && goal.condition.metric === 'unimplemented') return 0;

  const fraction = goalProgressFraction(gameState, playerId, goal.condition);
  if (fraction >= 1) return vp;                       // claimable now

  const horizon = Math.max(0, Math.min(
    1,
    estimateRemainingTurns(gameState) / GOAL_HORIZON_TURNS
  ));

  return vp * (GOAL_ODDS_FLOOR + GOAL_ODDS_FROM_PROGRESS * fraction) * horizon;
}

/**
 * What Prosperity pays THIS player, priced one coin at a time.
 *
 * The payout is asked of the engine rather than read off PROSPERITY.coins: with
 * the ramp term live it depends on how many pagoda tops this player owns, and a
 * bot pricing the flat figure would undervalue it for exactly the developed
 * player the ramp is aimed at.
 *
 * Two corrections to a flat `coins x COIN_VP`, and the decision turns on both:
 *   - the scarcity curve is steepest at the bottom, so a handful paid to a broke
 *     player is worth more than the same handful paid to a comfortable one, but
 *     not the broke rate all the way up — the purse stops being thin part-way in.
 *   - coins the player will never get to spend are worth zero. Without this the
 *     action reads as free money to a player sitting on a pile in the last two
 *     turns, which is exactly the position it should be obviously wrong in.
 *
 * The purse is mutated and restored in a `finally`, the way the rescue probe
 * below does: a scorer that left a player richer would be a silent cheat.
 */
function prosperityValue(gameState, playerId) {
  const player = gameState.players[playerId];
  if (!player) return 0;

  const capacity = estimateRemainingTurns(gameState) * COINS_SPENDABLE_PER_TURN;
  const purse = player.coins;
  let value = 0;

  try {
    for (let i = 0; i < prosperityPayout(gameState, playerId); i++) {
      if (player.coins >= capacity) break;   // saturated — more coins buy nothing
      value += marginalCoinValue(gameState, playerId);
      player.coins += 1;
    }
  } finally {
    player.coins = purse;
  }

  return value;
}

/**
 * Would PROSPERITY.coins hand this player a turn they do not otherwise have?
 *
 * This is the whole case for the rescue, so it is ASKED rather than estimated: if
 * the player has no main action at all, the coins are put in their purse, the
 * engine is asked again, and the purse is put back. Anything cheaper is a proxy
 * that gets the position wrong in both directions —
 *
 *   - a coins-in-hand threshold says a player on 4 coins is fine, when the
 *     cheapest remaining bridge span costs 7. Measured: exactly the position two
 *     of 300 two-player games sat in for 400 turns.
 *   - reading it AFTER the main action counts a player who has just had a
 *     perfectly good turn and spent down.
 *
 * Only the second half is expensive, and it only runs for a player the engine
 * has already offered nothing to — a few percent of turns.
 *
 * Inherited from BAL-13's fish sacrifice, where it was the single best signal for
 * "is this player actually stuck?". Repointed twice since, now at Prosperity.
 */
function coinsBuyBackATurn(gameState, playerId, coins) {
  const player = gameState.players[playerId];
  if (!player) return false;

  // A player who has already acted this turn was not stopped from acting.
  if (gameState.turnState && gameState.turnState.mainActionDone) return false;

  const canAct = actions => actions.some(
    a => a.type === 'bridge' || a.type === 'pagoda' || a.type === 'festival'
  );

  if (canAct(getValidActions(gameState, playerId))) return false;

  const purse = player.coins;
  try {
    player.coins = purse + coins;
    return canAct(getValidActions(gameState, playerId));
  } finally {
    player.coins = purse;
  }
}

function scoreProsperity(gameState, action, playerId) {
  const player = gameState.players[playerId];
  if (!player) return null;

  // Mirror the engine's gate so the bot never proposes what it would refuse.
  // BAL-29: the SIDE ACTION and the fish. Not `mainActionDone` — a player who
  // has already built may still take the money — and not
  // `pendingLuckyFishAction`, which is subsumed by the side-action check because
  // spendLuckyFish() closes that slot on its way through.
  if (!PROSPERITY.freeAction && (gameState.turnState || {}).sideActionDone) return null;
  if ((player.fish || 0) < PROSPERITY.fishCost) return null;

  // THE FISH IS SUBTRACTED HERE; the side action is not.
  //
  // The slot is handled the way scoreLuckyFish() handles it — by competing on
  // one scale. Prosperity, the Palace and both goal claims all score into the
  // same side-action slot, so the best of them wins by construction and
  // subtracting the alternative here would double-count it.
  //
  // The FISH is a different cost and does need pricing, because it outlives the
  // turn. FISH_SLOT_VP is the price scoreLuckyFish() already pays for exactly
  // this: "and now that fish is out of my hand until a festival gives it back".
  // A Prosperity fish owes it in full — unlike a fish that buys a festival,
  // which comes straight back in the same action, nothing about placing one here
  // returns it early.
  const value = prosperityValue(gameState, playerId)
    - PROSPERITY.fishCost * FISH_SLOT_VP
    + (coinsBuyBackATurn(gameState, playerId, prosperityPayout(gameState, playerId))
        ? BROKE_TURN_VP : 0);

  return { score: value, action };
}

/**
 * What a festival's fish restock is worth to one player, in VP (R1).
 *
 * Attending a festival sets `fish` back to that player's own `fishMax` AND
 * `fishPlaced` back to 0, so it both refills the supply and puts the price back
 * on the 3-coin rung. That makes
 * a festival the only way a fish ever returns, and it is why a spent fish is not
 * simply gone.
 *
 * Two things bound what the restock is actually worth, and both are applied here
 * rather than assumed:
 *
 *   - a fish is THE side action of a turn, so at most one can be spent per turn -
 *     three fish are no use with two turns left;
 *   - each costs coins off the 3/5/7 ladder, so a player who cannot pay 3+5 has no
 *     use for a second fish however many turns remain. Current coins are a
 *     conservative budget (income will arrive), which is the right way to be wrong
 *     about a term that is added to every festival.
 *
 * FISH_OPTION_VP is the surplus of one fish spend AT THE RESET PRICE, so the
 * price reset is already inside it and is deliberately not charged again.
 */
function fishRestockValue(gameState, playerId) {
  const player = gameState.players[playerId];
  if (!player) return 0;

  const fishMax = player.fishMax ?? STARTING_RESOURCES.fish;
  const regained = Math.max(0, fishMax - (player.fish || 0));
  if (regained === 0) return 0;                 // nothing in the Palace to get back

  let budget = player.coins || 0;
  let affordable = 0;
  for (let rung = 0; rung < regained && rung < LUCKY_FISH_COSTS.length; rung++) {
    if (budget < LUCKY_FISH_COSTS[rung]) break;
    budget -= LUCKY_FISH_COSTS[rung];
    affordable++;
  }

  const usable = Math.min(regained, affordable, estimateRemainingTurns(gameState));
  return usable * FISH_OPTION_VP;
}

/**
 * What one coin is worth to THIS player right now, in VP.
 *
 * COIN_VP is the flat rate - what a coin is worth on average across a game - and
 * it is the right number for pricing a bridge span against the VP that bridge
 * earns. It is the wrong number for the two actions that BUY coins or spend a
 * pile of them at once, because a coin is worth far more when the purse is what
 * is stopping the player acting: a bridge costs a coin a cell and
 * getValidActions() simply withholds the ones that cannot be paid for, so a bot
 * on no coins with a pile of bridge tokens has no build action at all.
 *
 * Used by the two halves of the Lucky Fish only. The rest of the scorers are
 * left on the flat rate, so this changes what the bot pays FOR coins without
 * disturbing anything it was already spending them on.
 */
function marginalCoinValue(gameState, playerId) {
  const player = gameState.players[playerId];
  if (!player) return COIN_VP;

  // Nothing left to build with, so coins buy only tolls and fish however few of
  // them there are. No scarcity premium.
  if ((player.bridgeTokensRemaining || 0) <= 0) return COIN_VP;

  const coins = Math.max(0, player.coins || 0);
  const thin = Math.max(0, (COIN_SCARCITY_FLOOR - coins) / COIN_SCARCITY_FLOOR);
  return COIN_VP * (1 + thin * (COIN_SCARCITY_MULTIPLIER - 1));
}

/**
 * How many more turns of their OWN this player is likely to get.
 *
 * This used to read the Sorin supply alone, scaled by 2, and it was wrong twice
 * over. It put a fresh 3-player game five turns from the end, when the real
 * figure is nearer twenty; and because festivals are rare (about five a game off
 * a supply of eight) it barely moved as the game went on, so a take on turn 50
 * was priced with as much income ahead of it as a take on turn 2. Both errors
 * landed on the per-turn income of the old §7.3 side action, which was then the
 * only caller; BAL-13 deleted both. The callers now are fishRestockValue() and
 * BAL-17's discard, where the questions are "how many more fish could I actually
 * spend?" and "have I time to finish this card, and to spend these coins?" — the
 * same question with the answer that matters.
 *
 * §8 ends the game on the FIRST of three triggers, so the honest horizon is the
 * nearest of the three clocks. Each rate below is measured off the seeded
 * self-play harness (40 3-player games, ~55 turns each, ~18 turns per seat):
 *
 *   pagoda   a player places a floor about every second turn of their own, and
 *            the game ends when the FASTEST builder runs out (26 floors a game
 *            across 3 seats). Counted in the asking player's own turns.
 *   sorin    one token per festival, ~5 festivals in ~55 turns of play.
 *   goals    ~13 of the 24 public goal cards are claimed in the same 55 turns.
 *
 * The last two are consumed by every player at once, so they are stated in total
 * turns and divided by the seat count; the pagoda clock is one player's own floors
 * going down at their own rate, so it already is in own turns.
 */
const OWN_TURNS_PER_PAGODA_FLOOR = 2;
const TURNS_PER_SORIN_TOKEN = 11;
const TURNS_PER_GOAL_CARD = 4;

function estimateRemainingTurns(gameState) {
  const players = Math.max(1, gameState.players.length);

  // BAL-27: once a trigger has fired there is nothing left to estimate. The game
  // plays the round out, so what remains is a known number of TABLE turns —
  // converted here to the asking player's own turns, the unit the three rate
  // estimates below are already in.
  if (gameState.endGameTriggered) {
    return Math.max(1, Math.round((gameState.finalTurnsRemaining || 0) / players));
  }

  const floorsLeft = gameState.players.reduce(
    (fewest, p) => Math.min(fewest, p.pagodaFloorsRemaining || 0),
    Infinity
  );
  const floorTurns = floorsLeft * OWN_TURNS_PER_PAGODA_FLOOR;

  const sorinTurns =
    (Math.max(0, gameState.sorinSupply || 0) * TURNS_PER_SORIN_TOKEN) / players;

  const cardsLeft = (gameState.publicGoalStacks || []).reduce(
    (n, stack) => n + ((stack.cards && stack.cards.length) || 0),
    0
  );
  // Race mode has no "all public goals claimed" end trigger and its
  // publicGoalStacks is [] - counting 0 cards left would read as "the goals clock
  // runs out next turn" and pin the estimate at 1 for the whole game. The goals
  // clock simply does not exist there.
  const goalTurns = isRaceMode(gameState)
    ? Infinity
    : (cardsLeft * TURNS_PER_GOAL_CARD) / players;

  return Math.max(1, Math.round(Math.min(floorTurns, sorinTurns, goalTurns)));
}

/**
 * Lucky Fish (R1, B8).
 * The price is read off THIS player's own fishPlaced (3 / 5 / 7), not a shared
 * board track, and all four main actions - Move 3 included - are legal targets.
 *
 * The plan carries the extra main action FLESHED OUT, not just its type, because
 * the fish and the action it pays for have to be applied together: spendLuckyFish()
 * only pays and records the entitlement, and an entitlement left standing is
 * honoured again and again (the engine never clears it - see the `luckyFish` case
 * in main.js executeAction()). One action in, one action out.
 */
export function planLuckyFish(gameState, playerId) {
  const player = gameState.players[playerId];
  if (!player) return null;

  // Dean, 1 Aug 2026, on the play this used to gate: taking Prosperity for 3
  // coins and then spending a fish that costs 3 is a wasted fish for no gain -
  // the coins arrive and leave in the same turn, and the play that was always
  // available is to take the action the fish would have bought as your MAIN
  // action, for free, and keep the fish. He is right about the play, and the
  // bot does it on roughly 6% of its fish spends (29 of 476, measured as the
  // control seat of the harness below).
  //
  // A gate HERE nevertheless made the bot WORSE, measurably: 25.3% and 33.6%
  // win rate over two 3-player runs against 36.7% and 35.8% for the ungated
  // control (tests/tmp/h2h-prosperity-fish.mjs). By the time this function is
  // reached, Prosperity is already committed as the main action - refusing the
  // fish does not buy back that choice, it just collapses the turn into "+3
  // coins and nothing else". The mistake is upstream, in preferring Prosperity
  // to the action the fish then goes and buys, so a fix belongs in
  // scoreProsperity(). Blocking the second half of a bad pair is worse than
  // letting it finish.
  //
  // The blunt upstream version - suppress Prosperity whenever a fish is
  // affordable - measured as noise either way (37.5% / 33.3%), so nothing is
  // shipped here yet. The harness is left in place to test a sharper one.
  //
  // BAL-29 CHANGES THE SHAPE OF THIS ENTIRELY, and the numbers above are now
  // historical. Prosperity no longer costs the main action, so "the play that
  // was always available is to take that action for free and keep the fish" is
  // no longer the alternative - the two are not competing for a slot at all.
  // What they compete for now is THE SAME FISH, directly: one fish is either 3
  // coins here or one main action at the Palace. scoreProsperity() prices that
  // with FISH_SLOT_VP, which is the same price this function pays below, so the
  // comparison is at least on one scale. Whether it lands in the right place is
  // unmeasured - re-run the harness before trusting either side of it.

  const placed = player.fishPlaced || 0;
  if (placed >= LUCKY_FISH_COSTS.length) return null;   // all of them already in the Palace
  if ((player.fish || 0) <= 0) return null;

  const cost = LUCKY_FISH_COSTS[placed];
  if (player.coins < cost) return null;

  const options = planExtraMainActions(gameState, playerId, cost);
  if (options.length === 0) return null;

  const best = options[0];
  return {
    cost,
    extraMainAction: best.type,
    extraAction: best.action,
    extraValue: best.score,
  };
}

/**
 * Every main action the player could take if their main action were still
 * unspent, fleshed out and scored, best first: [{ type, score, action }, ...].
 *
 * `luckyFishCost` is the price of the fish buying this action, and passing it
 * non-zero means "this is being bought with a Lucky Fish" - the only reason
 * anybody has an extra main action. The probe then spends BOTH the coins and the
 * fish, because each changes what the scorers see:
 *
 *   coins  or the planner picks a 3-cell bridge with 5 coins in hand and the
 *          engine refuses it two coins short, having already eaten the fish;
 *   fish   or a festival candidate is scored as restocking one fish fewer than it
 *          really would (R1 refills to 3 from wherever the placed fish left the
 *          supply) - see fishRestockValue().
 *
 * Exported so randomBot can pick uniformly from the same fleshed-out candidates.
 */
export function planExtraMainActions(gameState, playerId, luckyFishCost = 0) {
  // A probe rather than the real state: mainActionDone is what hides the four
  // main actions from getValidActions() at the point the fish is being weighed
  // up, since by then the bot has almost always taken its own main action.
  // Everything below is read-only, so the probe shares the board, the islands
  // and the bridges by reference and only replaces what it changes.
  const spendsFish = luckyFishCost > 0;
  const probe = {
    ...gameState,
    players: gameState.players.map(p => (p.id === playerId
      ? {
        ...p,
        coins: Math.max(0, p.coins - luckyFishCost),
        fish: Math.max(0, (p.fish || 0) - (spendsFish ? 1 : 0)),
        fishPlaced: (p.fishPlaced || 0) + (spendsFish ? 1 : 0),
      }
      : p)),
    turnState: {
      ...(gameState.turnState || {}),
      mainActionDone: false,
      pendingLuckyFishAction: null,
    },
  };

  const options = [];

  for (const action of getValidActions(probe, playerId)) {
    // The four actions a fish may buy and nothing else - which is also what
    // stops this recursing back into the fish through evaluateAction(). Note
    // this is LUCKY_FISH_ACTION_TYPES, not MAIN_ACTION_TYPES: Prosperity is a
    // main action that a fish cannot pay for (§7.4).
    if (!LUCKY_FISH_ACTION_TYPES.includes(action.type)) continue;

    const scored = evaluateAction(probe, action, playerId);
    if (!scored) continue;

    options.push({ type: action.type, score: scored.score, action: scored.action });
  }

  return options.sort((a, b) => b.score - a.score);
}

/**
 * A fish is worth exactly what the action it buys is worth, less what it costs.
 *
 * This used to be a flat EXTRA_MAIN_ACTION_VP guess, which was both too generous
 * for a fish that buys a third bridge and far too mean for one that buys a
 * 20 VP festival. Scoring the actual action means the bot spends fish on the
 * turns where the board has two good moves on it and sits on them otherwise.
 */
function scoreLuckyFish(gameState, action, playerId) {
  const plan = planLuckyFish(gameState, playerId);
  if (!plan) return null;

  // FISH_SLOT_VP prices "and now the fish is in the Palace until a festival gives
  // it back". A fish that buys a FESTIVAL does not owe that: holding a festival
  // needs a worker on the island, and R1 hands every worker's owner their fish
  // straight back, so the fish it was paid with returns in the same action. The
  // coins are the whole cost in that case.
  const returnsImmediately = plan.extraMainAction === 'festival';

  // Note the ordering this produces, which is the point: the fish can never
  // out-score the free main action that buys the SAME move (that one is not
  // paying the coins), so the bot always takes its own main action first and
  // only then reaches for a fish to buy the next-best thing.
  const score = plan.extraValue
    - plan.cost * marginalCoinValue(gameState, playerId)
    - (returnsImmediately ? 0 : FISH_SLOT_VP);

  return {
    score,
    action: {
      ...action,
      extraMainAction: action.extraMainAction || plan.extraMainAction,
      extraAction: action.extraAction || plan.extraAction,
    },
  };
}

/**
 * How hard the live public goals are pushing us towards a given metric.
 * A near-miss on an 11 VP card is worth steering for; a card we cannot reach
 * this decade is not. Goals whose condition is already met score nothing here -
 * the bot just claims them as its Side Action instead.
 */
function goalPressure(gameState, playerId, metric) {
  let best = 0;

  for (const stack of gameState.publicGoalStacks || []) {
    const card = stack.cards && stack.cards[0];
    if (!card || !card.condition || card.condition.metric !== metric) continue;

    const progress = describeProgress(gameState, playerId, card.condition);
    if (progress.met) continue;

    const gap = Math.max(1, (progress.required || 0) - (progress.current || 0));
    best = Math.max(best, card.vp / (gap + 1));
  }

  // Race mode: publicGoalStacks is [] so the loop above finds nothing. The
  // equivalent pull is the next free payout space on each race card this player
  // has not claimed yet. Same shape as the ladder cards, with the gap measured in
  // islands for per-island conditions (the engine's `current` is the best single
  // island there, which says nothing about how many more are needed).
  if (RACE_GOAL_PRESSURE && isRaceMode(gameState)) {
    const payouts = getRaceGoalPayouts(gameState.players.length);
    for (const card of gameState.raceGoals || []) {
      if (!card.condition || card.condition.metric !== metric) continue;
      if (hasClaimedRaceGoal(card, playerId)) continue;
      if (card.claims.length >= payouts.length) continue;

      const progress = describeProgress(gameState, playerId, card.condition);
      if (progress.met) continue;

      const gap = (progress.onIslands || 1) > 1
        ? Math.max(1, progress.onIslands - (progress.islandsMeeting || 0))
        : Math.max(1, (progress.required || 0) - (progress.current || 0));
      best = Math.max(best, payouts[card.claims.length] / (gap + 1));
    }
  }

  return best;
}

// ---------------------------------------------------------------------------
// Worker movement planning (R3)
// ---------------------------------------------------------------------------

/**
 * The mover's movement graph, split into the two things R3 allows.
 *
 *   own[islandId]  -> [islandId, ...]        connections the mover owns a bridge
 *                                            on. Runs of these are ONE free
 *                                            movement, however long.
 *   toll[islandId] -> [{ to, owner }, ...]   connections spanned only by other
 *                                            players' bridges. Crossing one is a
 *                                            movement in its own right, costs 1
 *                                            coin to the owner, and may not be
 *                                            continued past the far island.
 *
 * Where several bridges span one connection (up to MAX_BRIDGES_PER_CONNECTION),
 * the mover uses their own if they have one there, so the connection counts as
 * "own" and is free.
 *
 * `extraConnectionId` pretends the mover also owns a bridge on that connection,
 * which is how scoreBridge() prices the mobility a proposed bridge would buy.
 */
function buildMovementNetwork(gameState, playerId, extraConnectionId = null) {
  const own = {};
  const toll = {};
  for (const islandId in gameState.islands) {
    own[islandId] = [];
    toll[islandId] = [];
  }

  for (const connection of gameState.board.connections || []) {
    if (connection.from === connection.to) continue;
    if (!own[connection.from] || !own[connection.to]) continue;

    const bridges = (gameState.bridges || []).filter(b => b.connectionId === connection.id);
    const mineHere = connection.id === extraConnectionId ||
      bridges.some(b => b.ownerId === playerId);

    if (!mineHere && bridges.length === 0) continue;

    if (mineHere) {
      own[connection.from].push(connection.to);
      own[connection.to].push(connection.from);
    } else {
      toll[connection.from].push({ to: connection.to, owner: bridges[0].ownerId });
      toll[connection.to].push({ to: connection.from, owner: bridges[0].ownerId });
    }
  }

  return { own, toll };
}

/**
 * Every destination one legal movement can reach from `from`, as
 * { to, path, toll, tollOwner }.
 *
 * R3 exactly: the whole own-bridge component (cost 0, path may be any length),
 * plus each island exactly one OPPONENT bridge away (cost 1, path of length 2).
 * An island that is free-reachable is never also offered as a paid hop - the
 * free route is strictly better and the engine would charge for the paid one.
 */
function movementOptions(network, from) {
  const paths = { [from]: [from] };
  const queue = [from];
  const options = [];

  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of network.own[current] || []) {
      if (paths[next]) continue;
      paths[next] = [...paths[current], next];
      queue.push(next);
      options.push({ to: next, path: paths[next], toll: 0, tollOwner: null });
    }
  }

  for (const hop of network.toll[from] || []) {
    if (paths[hop.to]) continue;
    options.push({ to: hop.to, path: [from, hop.to], toll: 1, tollOwner: hop.owner });
  }

  return options;
}

/**
 * Plan up to 3 movements the engine will accept under R3.
 *
 * Greedy: take the best single movement, apply it to a local worker overlay,
 * repeat. The overlay keeps the batch legal as a whole - move3() validates the
 * whole batch against a scratch copy and charges the tolls together, so a plan
 * that only works one movement at a time would be rejected outright.
 *
 * Note the shape of the new rule: distance is free inside your own network but
 * a rival's bridge costs a WHOLE MOVEMENT plus a coin, so a target three
 * opponent bridges away is not "one move away, 3 coins" - it is the entire turn.
 * The planner never chains toll hops for exactly that reason: it takes at most
 * the best one per movement and re-evaluates.
 */
export function planWorkerMoves(gameState, playerId, maxMoves = 3) {
  const player = gameState.players[playerId];
  const network = buildMovementNetwork(gameState, playerId);

  const workers = {};
  for (const islandId in gameState.islands) {
    workers[islandId] = { ...gameState.islands[islandId].workers };
  }

  let coins = player.coins;
  const movements = [];
  let value = 0;

  // Islands this batch has already emptied of one of our workers, and islands it
  // has already filled. A greedy planner that ignores them will happily plan
  // B->H and then H->B in the same Move 3: the second movement collects the
  // "spread onto a fresh island" bonus for walking straight back into the
  // island the first one just vacated. Net effect nil, two movements gone, and
  // in a dead-end endgame the two bots swap the same pair of workers back and
  // forth for ever and the game never terminates. Observed, not theoretical.
  const vacated = {};
  const filled = {};
  const stuck = isStuckInRace(gameState, playerId);

  for (let i = 0; i < maxMoves; i++) {
    const step = bestWorkerStep(gameState, playerId, network, workers, coins, vacated, filled, stuck);
    if (!step) break;
    // Always plan the first movement, so move3 stays on the menu and simply
    // scores badly when the board offers nothing worth doing. Extra movements
    // have to earn their place.
    if (i > 0 && step.value <= 0) break;

    workers[step.from][playerId] = (workers[step.from][playerId] || 0) - 1;
    workers[step.to][playerId] = (workers[step.to][playerId] || 0) + 1;
    coins -= step.toll;
    vacated[step.from] = true;
    filled[step.to] = true;
    movements.push({ path: step.path });
    value += step.value;
  }

  return movements.length > 0 ? { movements, value } : null;
}

function bestWorkerStep(gameState, playerId, network, workers, coins, vacated, filled, stuck = false) {
  let best = null;

  for (const from in workers) {
    if ((workers[from][playerId] || 0) <= 0) continue;
    // Do not walk a worker straight back out of an island this batch just
    // walked one into - that is the second half of a no-op round trip.
    if (filled[from]) continue;

    for (const option of movementOptions(network, from)) {
      if (option.toll > coins) continue;
      if (vacated[option.to]) continue;
      // The worker cap applies to the DESTINATION only; pass-through is free.
      if (!hasRoomForWorker(gameState, workers, option.to)) continue;

      const value = scoreWorkerStep(gameState, playerId, network, workers, from, option, stuck);
      if (!best || value > best.value) {
        best = { from, to: option.to, path: option.path, toll: option.toll, value };
      }
    }
  }

  return best;
}

function scoreWorkerStep(gameState, playerId, network, workers, from, option, stuck = false) {
  const to = option.to;
  const mineAtFrom = workers[from][playerId] || 0;
  const mineAtTo = workers[to][playerId] || 0;

  let value = (islandVP(gameState, to) - islandVP(gameState, from)) * FESTIVAL_ODDS;

  // R3: the toll is a coin to us AND a coin to a rival, and the hop cannot be
  // continued - one whole movement buys exactly one island. Price both halves.
  value -= option.toll * COIN_VP * (1 + OPPONENT_VP_WEIGHT);

  // An island that has already hosted its festival, or whose pagoda is topped
  // out at 5, is finished: nothing can be built there and no festival can be
  // called there again. Standing on it buys nothing at all, so none of the
  // presence bonuses below should fire for it.
  const destinationSpent = isIslandSpent(gameState, to);

  if (destinationSpent) {
    value -= 2;
    // ...but a spent island is still a STAGING POST. Under R3 a toll hop may
    // only start from the island the worker is standing on, so "free run to a
    // dead island, then hop off it next movement" is often the only route to a
    // live one. Without this the bot sits on its finished islands until the
    // turn cap: measured, three bots with pagoda floors in hand and one
    // buildable island left between them all passed for 300 turns.
    value += bestOnwardValue(gameState, playerId, network, to) * 0.5;
  } else {
    // A festival now needs a tall-enough pagoda AND enough bridges (B1/B2), so
    // an island that already satisfies both is a far better place to stand than
    // a bare one of the same size.
    if (festivalStructureReady(gameState, to)) {
      // BAL-18: a worker landing on a ready island can CALL the festival, full
      // stop - the second +1.5 used to be conditional on the move also winning
      // the piece count, which was the old fourth requirement. That condition is
      // gone, so the bonus is unconditional rather than deleted: the case it
      // used to pay for is now every case.
      value += 3;

      // R1: a worker standing here when the festival fires takes this player's
      // fish back out of the Palace - and it does not matter WHO calls it, so
      // this is worth having even on an island a rival is about to take. Charged
      // at the odds a festival happens at all, like the island's VP above.
      //
      // This is the largest of the three fish terms by a distance, because it is
      // the only one that changes what the bot DOES rather than which of two
      // festivals it prefers: it sends workers to stand on ripe islands before
      // the festival lands. Over 120 3-player games on 3 seeds the seat using the
      // new side actions won 65% without this line and 80% with it.
      value += fishRestockValue(gameState, playerId) * FESTIVAL_ODDS;
    }

    // Spreading out opens new islands to build on, and Diversity goals count
    // islands occupied rather than workers held. Only a genuine spread counts:
    // walking the LAST worker off one island onto another leaves the island
    // count exactly where it was, and rewarding that had the bot pacing a lone
    // worker back and forth between two islands for the rest of the game.
    if (mineAtTo === 0 && mineAtFrom > 1) {
      value += 1.5 + goalPressure(gameState, playerId, 'workerIslands');
    }
  }

  // RACE MODE, stuck (see isStuckInRace): the worker is standing on islands where
  // nothing can be built, and the only way out is to walk to one where something
  // can. The ordinary terms price that at nothing - a small empty island is worth
  // LESS than the large finished one being left - so the bot shuffled between its
  // dead islands for ever (seed 9843: three free bridges away from an empty small
  // island, 600 turns). Worth about one pagoda floor; only fires while stuck, and
  // only for a player who still has floors to place.
  if (stuck && !destinationSpent && canBuildPagodaOn(gameState, playerId, to)) {
    value += RACE_UNSTICK_PAGODA_VP;
  }

  // Never walk off an island entirely - presence is what lets us act there.
  // Unless the island is spent, in which case the worker is doing nothing but
  // standing on a monument and leaving is the whole point.
  if (mineAtFrom === 1 && !isIslandSpent(gameState, from)) {
    value -= 2;
  }

  return value;
}

/** What reaching a buildable island is worth to a player with nothing else to do. */
const RACE_UNSTICK_PAGODA_VP = 3;

/** Could a worker standing on this island build a pagoda floor right now? */
function canBuildPagodaOn(gameState, playerId, islandId) {
  const player = gameState.players[playerId];
  const island = gameState.islands[islandId];
  return Boolean(player && island && !island.isStarter
    && (player.pagodaFloorsRemaining || 0) > 0
    && !island.pagoda.sorinCapped
    && island.pagoda.floors.length < 5);
}

/**
 * The best island one FURTHER movement could reach from here, ignoring anything
 * already spent. One movement of lookahead, used only to justify staging a
 * worker through a dead island - see scoreWorkerStep().
 */
function bestOnwardValue(gameState, playerId, network, from) {
  let best = 0;

  for (const option of movementOptions(network, from)) {
    if (isIslandSpent(gameState, option.to)) continue;
    const worth = islandVP(gameState, option.to) * FESTIVAL_ODDS -
      option.toll * COIN_VP * (1 + OPPONENT_VP_WEIGHT);
    if (worth > best) best = worth;
  }

  return best;
}

/**
 * An island nothing further can happen on. Starter islands are never "spent" -
 * they are where recruits land.
 *
 * This USED TO count a 5-floor pagoda as spent, which was badly wrong and is the
 * single biggest reason festivals dried up. A Large island needs EXACTLY 5
 * floors to be festival-legal (B1/R9), so "pagoda is full" describes the ripest
 * festival target on the board, not a dead one - and the bot was reading it as
 * dead. The damage ran both ways in scoreWorkerStep(): it would not move a
 * worker ONTO a finished Large island (skipping the festivalStructureReady
 * bonus and taking -2 on top), and it would happily walk its LAST worker OFF
 * one, forfeiting its own ability to ever call the festival there. Observed on
 * Dean's turn-75 game: Daiko, Enju, Peng and Fuji all built out and all
 * unfestivalled.
 *
 * What actually makes an island dead:
 *   - its festival has been held (sorinCapped) - closed to everything; or
 *   - its pagoda is already taller than the island could ever carry in bridges,
 *     so B2 can never be satisfied however much gets built. Floors only ever go
 *     up, so this is permanent. Under the 26 July piece-counting rule the
 *     capacity is 3 bridges per connection, which puts every island on both
 *     boards above the 5-floor pagoda maximum - so this arm should now be
 *     unreachable in practice, and is kept as a guard rather than a prediction.
 */
function isIslandSpent(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  if (!islandState || islandState.isStarter) return false;
  if (islandState.pagoda.sorinCapped) return true;
  return islandState.pagoda.floors.length > islandBridgeCapacity(gameState, islandId);
}

/**
 * The most bridges this island could ever carry, and so the ceiling on its B2
 * count: every connection the board gives it, each filled to the B10 limit of 3.
 */
function islandBridgeCapacity(gameState, islandId) {
  const connections = (gameState.board && gameState.board.connections) || [];
  const degree = connections.filter(c => c.from === islandId || c.to === islandId).length;
  return degree * MAX_BRIDGES_PER_CONNECTION;
}

/**
 * How many islands the player's workers can reach for free - i.e. the size of
 * the union of the own-bridge components the player currently stands in. This
 * is the mobility a bridge buys, and it is the only reach that is cheap under
 * R3. `extraConnectionId` adds a hypothetical bridge of ours.
 */
function freeReachCount(gameState, playerId, extraConnectionId) {
  const network = buildMovementNetwork(gameState, playerId, extraConnectionId);
  const seen = {};
  const queue = [];

  for (const islandId in gameState.islands) {
    if ((gameState.islands[islandId].workers[playerId] || 0) > 0 && !seen[islandId]) {
      seen[islandId] = true;
      queue.push(islandId);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of network.own[current] || []) {
      if (seen[next]) continue;
      seen[next] = true;
      queue.push(next);
    }
  }

  return Object.keys(seen).length;
}

/** DUPLICATES ENGINE RULE (worker cap, shared across all players). */
function hasRoomForWorker(gameState, workers, islandId) {
  const islandState = gameState.islands[islandId];
  const size = islandState.tile ? islandState.tile.size : null;
  const sizeInfo = size ? ISLAND_SIZES[size] : null;

  // Starter islands have no size and are uncapped.
  if (!sizeInfo || typeof sizeInfo.workerCap !== 'number') return true;

  const total = Object.values(workers[islandId]).reduce((n, c) => n + (c || 0), 0);
  return total + 1 <= sizeInfo.workerCap;
}

// ---------------------------------------------------------------------------
// Engine mirrors
// ---------------------------------------------------------------------------

function getConnection(gameState, connectionId) {
  const connections = (gameState.board && gameState.board.connections) || [];
  return connections.find(c => c.id === connectionId) || null;
}

/** DUPLICATES ENGINE HELPER getBridgesOnIsland(), which game.js keeps private. */
function getBridgesOnIsland(gameState, islandId) {
  return (gameState.bridges || []).filter(bridge => {
    const connection = getConnection(gameState, bridge.connectionId);
    return connection && (connection.from === islandId || connection.to === islandId);
  });
}

/**
 * DUPLICATES ENGINE HELPER countBridgesOnIsland().
 * B2 counts unique bridge PIECES touching the island, any owner, any length
 * (Dean, 26 July 2026) - the same count festival scoring uses.
 */
function countBridgesOnIsland(gameState, islandId) {
  return getBridgesOnIsland(gameState, islandId).length;
}

/** How many bridges this player already owns on a given connection (B10 caps at 3). */
function ownBridgesOnConnection(gameState, playerId, connectionId) {
  return (gameState.bridges || [])
    .filter(bridge => bridge.connectionId === connectionId && bridge.ownerId === playerId)
    .length;
}

/** Is this island pair already spanned by anybody's bridge? */
function connectionIsBridged(gameState, connectionId) {
  return (gameState.bridges || []).some(bridge => bridge.connectionId === connectionId);
}

/**
 * Pieces on an island, per player: workers + bridges touching it + pagoda floors.
 * The engine's getIslandPieceCounts() is imported rather than re-derived - it is
 * the pool a festival pays out on, so a divergent copy here would mis-price
 * every festival the bot considers. (It used to be a local count because the
 * engine only exposed the majority LEADERS; BAL-18 deleted that rule and left
 * the raw counts exported.)
 */
const countIslandPieces = getIslandPieceCounts;

/**
 * DUPLICATES ENGINE RULE calculateFireflyBonus().
 * B3: the festival caller scores the flat firefly rate per worker - ANY owner's worker - on the
 * festival island ITSELF as well as on every island joined to it by a bridge.
 */
function estimateFireflyBonus(gameState, islandId) {
  const adjacent = new Set([islandId]);

  for (const bridge of getBridgesOnIsland(gameState, islandId)) {
    const connection = getConnection(gameState, bridge.connectionId);
    adjacent.add(connection.from === islandId ? connection.to : connection.from);
  }

  let bonus = 0;
  for (const otherId of adjacent) {
    bonus += totalWorkers(gameState, otherId) * FESTIVAL.fireflyBonusPerWorker;
  }

  return bonus;
}

function islandVP(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  return (islandState && islandState.tile && islandState.tile.vp) || 0;
}

function totalWorkers(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  if (!islandState) return 0;
  return Object.values(islandState.workers).reduce((n, c) => n + (c || 0), 0);
}

/** Would this connection have been useful to an opponent? */
function opponentUsesConnection(gameState, connection, opponentId) {
  const atFrom = gameState.islands[connection.from].workers[opponentId] || 0;
  const atTo = gameState.islands[connection.to].workers[opponentId] || 0;
  return atFrom > 0 || atTo > 0;
}
