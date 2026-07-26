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
 *   R2  the Crow costs 4 VP on every take and needs 4+ VP to take at all.
 *   R1  Lucky Fish is priced off the player's own `fishPlaced`, not a track.
 *   R8  pagoda rewards are printed per tile, not flat coins by island size.
 *   B1/B2 a festival needs the island's minimum pagoda height AND at least as
 *       many BRIDGES touching the island as the pagoda is tall. Unique bridge
 *       pieces, any owner; length is irrelevant and a second bridge alongside
 *       an existing one counts again (Dean, 26 July 2026).
 *   B4  no pagodas on starter islands.
 */

import { getValidActions, getBridgeCells, getIslandMajority } from '../engine/game.js';
import { getChainBonus, getLongestChain } from '../engine/scoring.js';
import { describeProgress } from '../engine/goal-conditions.js';
import {
  FESTIVAL,
  ISLAND_SIZES,
  CROW,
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
/** Rough value of one extra main action (what Lucky Fish buys). */
const EXTRA_MAIN_ACTION_VP = 3;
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
 * same connection is worth. Not zero - it is a real extra piece for majority and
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
 * a majority swing, or a Hubs / Double Bridges goal. See scoreBridge().
 */
const DUPLICATE_PRESENCE_WEIGHT = 0.15;
/**
 * Option value of one bridge TOKEN, charged on top of the coin cost once the
 * supply starts running down. The scorer used to charge only coins, so with a
 * full purse the bot treated tokens as free and spent them doubling up
 * connections it had already bought.
 */
const BRIDGE_TOKEN_VP = 0.6;

// One Main Action and one optional Side Action per turn.
const MAIN_ACTION_TYPES = ['bridge', 'pagoda', 'festival', 'move3'];
const SIDE_ACTION_TYPES = [
  'completePublicGoal',
  'completePrivateGoal',
  'crow',
  'takeCrow',
  'crowGoal',
  'luckyFish',
  'spendLuckyFish',
];

const CROW_ACTION_TYPES = ['crow', 'takeCrow', 'crowGoal'];
const LUCKY_FISH_ACTION_TYPES = ['luckyFish', 'spendLuckyFish'];

// ---------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------

export async function decideAction(gameState, playerId) {
  const actions = filterByTurnState(gameState, getValidActions(gameState, playerId));

  if (actions.length === 0) {
    return { endTurn: true };
  }

  let bestAction = null;
  let bestScore = -Infinity;

  for (const action of actions) {
    const scored = scoreAction(gameState, action, playerId);
    // null = the bot cannot flesh the action out legally (no affordable bridge
    // route, no legal worker move); proposing it would just throw.
    if (!scored) continue;

    if (scored.score > bestScore) {
      bestScore = scored.score;
      bestAction = scored.action;
    }
  }

  if (!bestAction || bestScore <= END_TURN_THRESHOLD) {
    return { endTurn: true };
  }

  return bestAction;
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
 */
export function filterByTurnState(gameState, actions) {
  const turnState = gameState.turnState || {};

  return (actions || []).filter(action => {
    if (!action || action.endTurn || action.type === 'endTurn') return false;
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
    case 'crow':
    case 'takeCrow':
    case 'crowGoal':
      result = scoreCrow(gameState, action, playerId);
      break;
    case 'luckyFish':
    case 'spendLuckyFish':
      result = scoreLuckyFish(gameState, action, playerId);
      break;
    default:
      return null;
  }

  if (!result) return null;

  // Small jitter so equal-scoring actions do not always resolve the same way.
  return { score: result.score + Math.random() * 0.5, action: result.action };
}

/**
 * Hold a Festival.
 * Everyone scores their own pieces on the island at the island's rate, so a
 * festival can be a gift to an opponent. The caller alone gets the Firefly
 * Bonus - 2 VP per worker of ANY owner on the festival island and on every
 * island one bridge away (B3) - which is usually the larger half of the deal.
 */
function scoreFestival(gameState, action, playerId) {
  const islandId = action.islandId;

  // B1/B2. getValidActions() is supposed to apply these too, but a festival the
  // engine refuses is a failed action in the harness, so check independently.
  if (!festivalStructureReady(gameState, islandId)) return null;

  // Should be unreachable - getValidActions() already applies the majority rule
  // - but if the two ever disagree, make sure the bot loses the argument. The
  // majority test is the ENGINE's getIslandMajority(), imported rather than
  // re-derived, so the bot and the engine cannot drift on who may call it.
  const majority = getIslandMajority(gameState, islandId);
  if (!majority.leaders.includes(playerId)) return null;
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

  // What declining ACTUALLY costs. The old model charged the opponents' payout
  // in full against every festival, as though passing meant the island never
  // scored. It does not: majority allows ties (§5.4), so on a contested island a
  // rival with a worker there can usually call the very same festival next turn.
  // Then they collect the opponents' VP anyway AND take the Firefly Bonus that
  // would have been yours. Measured over 40 3-player games: of the festivals the
  // bot passed over, 63% could have been called by a rival immediately.
  //
  // So the penalty only applies to the extent that YOU are the one choosing
  // whether the island ever pays out. Sole possible caller: full weight. Rival
  // ready to take it: nearly none, because their VP is not yours to withhold.
  const rivalCanCallToo = majority.leaders.some(
    id => id !== playerId && (gameState.islands[islandId].workers[id] || 0) > 0
  );
  const avoidable = rivalCanCallToo ? CONTESTED_VP_AVOIDABLE : 1;
  score -= theirs * vp * OPPONENT_VP_WEIGHT * avoidable;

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
 * Mirrors the festival legality test in getValidActions(), including the new
 * height and bridge-count requirements.
 */
function hasUncappedFestivalTarget(gameState, playerId) {
  for (const islandId in gameState.islands) {
    const islandState = gameState.islands[islandId];
    if ((islandState.workers[playerId] || 0) === 0) continue;
    if (!festivalStructureReady(gameState, islandId)) continue;
    if (getIslandMajority(gameState, islandId).leaders.includes(playerId)) return true;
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
  const probe = {
    ...gameState,
    bridges: [...gameState.bridges, { id: 'probe', connectionId: connection.id, ownerId: playerId, cells: [] }],
  };
  const chainBefore = getLongestChain(gameState, playerId);
  const chainAfter = getLongestChain(probe, playerId);

  // Smoothed, NOT the raw table delta. The printed table only steps on even
  // lengths (4/6/8/10/12/14), so a raw delta paid 0 for every second
  // chain-extending bridge - 4->5 scored nothing, 5->6 scored 5. On those zero
  // turns a genuine frontier bridge could not out-score infill on a developed
  // pair. chainProgressValue() spreads each rung across the lengths that earn
  // it, so every bridge that lengthens the chain is paid for doing so.
  let score = chainProgressValue(gameState, chainAfter) - chainProgressValue(gameState, chainBefore);

  if (chainAfter > chainBefore) {
    const rivalBest = gameState.players
      .filter(p => p.id !== playerId)
      .reduce((max, p) => Math.max(max, getLongestChain(gameState, p.id)), 0);
    // Progress towards the +15 VP for the longest chain overall.
    score += chainAfter > rivalBest ? 3 : 1;
  }

  // The bridge is a piece on BOTH islands: it counts towards majority at either
  // end and scores the island's rate at any festival held there. A duplicate of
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

  // Firefly reach: every worker on the far island becomes 2 VP to us at a
  // festival on the near one, and the other way round. Adjacency is a property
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

  // Pass the cells through so buildBridge() charges for and occupies exactly
  // the lane that was scored.
  return { score, action: { ...action, cells } };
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
 * A floor is a permanent piece for majority, scores the island's rate at any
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

  // Majority pressure - the floor may be what unlocks a festival here later.
  const pieces = countIslandPieces(gameState, islandId);
  const mine = pieces[playerId] || 0;
  const best = Object.values(pieces).reduce((max, n) => Math.max(max, n), 0);
  if (mine + 1 >= best) score += 2;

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
      // the Empire and Tower goals below, and still count for majority, so this
      // is neither encouraged nor blocked - just left to the goal terms.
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

/**
 * Take the Crow (R2).
 * Every take costs 4 VP - there is no "already paid, now free" any more - and
 * you may not take it at all below 4 VP. Against that: 2 coins at the start of
 * each of your turns while you hold it, and -10 VP if you are still holding it
 * when the game ends. There is no buyback; the only way out is for somebody
 * else to take it.
 */
export function canTakeCrow(gameState, playerId) {
  const player = gameState.players[playerId];
  if (!player) return false;
  if (gameState.crowHolder === playerId) return false;   // already ours
  return player.score >= CROW.entryRequirement;          // R2 entry requirement
}

function scoreCrow(gameState, action, playerId) {
  if (!canTakeCrow(gameState, playerId)) return null;

  const turnsHeld = estimateRemainingTurns(gameState);
  // Income starts on the turn AFTER the take (endTurn() pays the incoming
  // player), so the turn you take it you collect nothing.
  const income = CROW.incomePerTurn * COIN_VP * Math.max(0, turnsHeld - 1);
  // Roughly even odds somebody takes it back off us before the end.
  const risk = CROW.endGamePenalty * 0.5;

  // R7 sends a `recruit2` bonus to a START island. The workers are no longer
  // lost to a headless bot (autoPlaceOwedRecruits() seats them), but the coins
  // are still the simpler half to value, so the choice stays coins.
  return {
    score: -CROW.takeCost + income - risk,
    action: { ...action, bonusChoice: action.bonusChoice || 'coins3' },
  };
}

/**
 * How many more turns this player is likely to get. The Sorin supply is the
 * game clock - one leaves per festival - so it is the best cheap proxy.
 */
function estimateRemainingTurns(gameState) {
  const players = Math.max(1, gameState.players.length);
  const sorin = Math.max(0, gameState.sorinSupply || 0);
  return Math.max(1, Math.round((sorin * 2) / players));
}

/**
 * Lucky Fish (R1, B8).
 * The price is read off THIS player's own fishPlaced (3 / 5 / 7), not a shared
 * board track, and all four main actions - Move 3 included - are legal targets.
 */
export function planLuckyFish(gameState, playerId) {
  const player = gameState.players[playerId];
  if (!player) return null;

  const placed = player.fishPlaced || 0;
  if (placed >= LUCKY_FISH_COSTS.length) return null;   // all 3 already in the Palace
  if ((player.fish || 0) <= 0) return null;

  const cost = LUCKY_FISH_COSTS[placed];
  if (player.coins < cost) return null;

  const extraMainAction = bestExtraMainAction(gameState, playerId);
  if (!extraMainAction) return null;

  return { cost, extraMainAction };
}

function scoreLuckyFish(gameState, action, playerId) {
  const plan = planLuckyFish(gameState, playerId);
  if (!plan) return null;

  return {
    score: EXTRA_MAIN_ACTION_VP - plan.cost * COIN_VP,
    action: { ...action, extraMainAction: action.extraMainAction || plan.extraMainAction },
  };
}

/**
 * Which main action the extra Lucky Fish action should buy. B8 puts Move 3 back
 * on the list, so all four are candidates; pick whichever the bot could still
 * flesh out into something legal on the current board.
 */
function bestExtraMainAction(gameState, playerId) {
  const player = gameState.players[playerId];

  for (const islandId in gameState.islands) {
    const islandState = gameState.islands[islandId];
    if ((islandState.workers[playerId] || 0) === 0) continue;
    if (festivalStructureReady(gameState, islandId) &&
        getIslandMajority(gameState, islandId).leaders.includes(playerId)) {
      return 'festival';
    }
  }

  for (const islandId in gameState.islands) {
    const islandState = gameState.islands[islandId];
    if ((islandState.workers[playerId] || 0) === 0) continue;
    if (islandState.isStarter || islandState.pagoda.sorinCapped) continue;
    if (islandState.pagoda.floors.length >= 5) continue;
    if (player.pagodaFloorsRemaining > 0) return 'pagoda';
  }

  if (planWorkerMoves(gameState, playerId)) return 'move3';
  return 'bridge';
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

  for (let i = 0; i < maxMoves; i++) {
    const step = bestWorkerStep(gameState, playerId, network, workers, coins, vacated, filled);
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

function bestWorkerStep(gameState, playerId, network, workers, coins, vacated, filled) {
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

      const value = scoreWorkerStep(gameState, playerId, network, workers, from, option);
      if (!best || value > best.value) {
        best = { from, to: option.to, path: option.path, toll: option.toll, value };
      }
    }
  }

  return best;
}

function scoreWorkerStep(gameState, playerId, network, workers, from, option) {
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
      value += 1.5;
      const pieces = countIslandPieces(gameState, to);
      const mine = pieces[playerId] || 0;
      const best = Object.values(pieces).reduce((max, n) => Math.max(max, n), 0);
      if (mine + 1 >= best) value += 1.5;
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

  // Never walk off an island entirely - presence is what lets us act there.
  // Unless the island is spent, in which case the worker is doing nothing but
  // standing on a monument and leaving is the whole point.
  if (mineAtFrom === 1 && !isIslandSpent(gameState, from)) {
    value -= 2;
  }

  return value;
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
 * (Dean, 26 July 2026) - the same count majority and festival scoring use.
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
 * This is the counting half of the engine's getIslandMajority(), which returns
 * only { maxCount, leaders } and so cannot answer "how many are MINE" - the
 * split the festival scorer needs. The WHO-MAY-CALL-A-FESTIVAL half is imported
 * from the engine rather than re-derived here.
 */
function countIslandPieces(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  const pieces = {};

  for (const playerId in islandState.workers) {
    pieces[playerId] = (pieces[playerId] || 0) + (islandState.workers[playerId] || 0);
  }

  for (const bridge of getBridgesOnIsland(gameState, islandId)) {
    pieces[bridge.ownerId] = (pieces[bridge.ownerId] || 0) + 1;
  }

  for (const floor of islandState.pagoda.floors) {
    pieces[floor.playerId] = (pieces[floor.playerId] || 0) + 1;
  }

  return pieces;
}

/**
 * DUPLICATES ENGINE RULE calculateFireflyBonus().
 * B3: the festival caller scores 2 VP per worker - ANY owner's worker - on the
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
