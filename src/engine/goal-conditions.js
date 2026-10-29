/**
 * Evaluation of goal card conditions (public AND private).
 *
 * A condition is a flat, JSON-serialisable object:
 *   { metric, op, value, onIslands, param, islandFilter, flag }
 *
 *   metric       - which quantity to measure (see METRICS below)
 *   op           - comparison operator ('>=', '>', '<=', '<', '==')
 *   value        - the threshold to compare against
 *   onIslands    - optional, default 1. For per-island metrics, how many DIFFERENT
 *                  islands must independently meet the threshold (the "N x2" public
 *                  cards use onIslands: 2). Ignored for whole-player metrics.
 *   param        - optional secondary number some metrics need, e.g. the minimum
 *                  bridge length for `bridgesOfMinLength`, or the loop size for
 *                  `ownLoopOfSize`.
 *   islandFilter - optional. Restricts a per-island metric to a subset of islands:
 *                  'starter' | 'nonStarter' | 'small' | 'medium' | 'large'.
 *                  Combines with onIslands: the filter is applied FIRST, then
 *                  onIslands counts qualifying islands within the filtered set
 *                  ("workers on 3 Large islands" = filter 'large', onIslands 3).
 *   flag        - only for metric 'eventFlag': the key to read out of
 *                  player.eventFlags (see EVENT FLAGS below).
 *
 * Everything here is a pure read over the state — no mutation, and no non-JSON
 * values are ever stored on a condition, because state is snapshotted with
 * JSON.parse(JSON.stringify(...)) for undo.
 *
 * EVENT FLAGS
 * -----------
 * Some private goals reward something that HAPPENED, which cannot be seen in a
 * state snapshot ("score if you start a festival with no other player's
 * workers"). The engine records those on a per-player `eventFlags` object:
 *
 *   player.eventFlags = {
 *     festivalsCalled: 0, festivalWithFewestWorkers: false, festivalAlone: false,
 *     festivalWith3PlusOpponents: false, festivalInvited2Islands: false,
 *     fishRestoredToThree: false, twoWaterBonusesOneBridge: false,
 *     publicGoalsClaimed: 0,
 *   }
 *
 * A missing `eventFlags` object, or a missing key on it, reads as 0/false rather
 * than throwing — the flags may not be populated by every caller (or by an older
 * saved state), and an unrecorded event simply means the goal is not met yet.
 */

// Player ids are numeric but come back as strings from Object.keys()
function samePlayer(a, b) {
  return String(a) === String(b);
}

function compare(current, op, value) {
  switch (op) {
    case '>=': return current >= value;
    case '>':  return current > value;
    case '<=': return current <= value;
    case '<':  return current < value;
    case '==': return current === value;
    default:   return false;
  }
}

function getConnection(gameState, connectionId) {
  const connections = (gameState.board && gameState.board.connections) || [];
  return connections.find(c => c.id === connectionId) || null;
}

function allBridges(gameState) {
  return gameState.bridges || [];
}

function playerBridges(gameState, playerId) {
  return allBridges(gameState).filter(b => samePlayer(b.ownerId, playerId));
}

function findPlayer(gameState, playerId) {
  return (gameState.players || []).find(p => samePlayer(p.id, playerId)) || null;
}

// Highest pagoda floor height owned by the player on one island
// (floors[0] is the ground floor, so index i is height i + 1)
function pagodaHeightOnIsland(island, playerId) {
  const floors = (island.pagoda && island.pagoda.floors) || [];
  let height = 0;
  for (let i = 0; i < floors.length; i++) {
    if (floors[i] && samePlayer(floors[i].playerId, playerId)) {
      height = i + 1;
    }
  }
  return height;
}

function islandSize(island) {
  return (island.tile && island.tile.size) || null;
}

function isStarter(island) {
  return island.isStarter === true || Boolean(island.tile && island.tile.isStarter);
}

/**
 * ISLAND FILTERS — restrict a per-island metric to a subset of the board.
 */
const ISLAND_FILTERS = {
  starter: island => isStarter(island),
  nonStarter: island => !isStarter(island),
  small: island => islandSize(island) === 'small',
  medium: island => islandSize(island) === 'medium',
  large: island => islandSize(island) === 'large',
};

function islandsFor(gameState, condition) {
  const islands = Object.values(gameState.islands || {});
  const filter = condition && condition.islandFilter && ISLAND_FILTERS[condition.islandFilter];
  return filter ? islands.filter(filter) : islands;
}

/**
 * GEOMETRY AND GRAPH HELPERS
 * --------------------------
 * Several private goals ask about the SHAPE of a player's bridge network — a
 * path between two corners, a loop, three islands in a line. Those need the real
 * topology, so they are computed here rather than approximated.
 */

// Islands are 3x3 blocks anchored at their top-left { x, y } — mirrors game.js
const ISLAND_SPAN = 3;

/** Board island records ({ id, x, y, isStarter }) — geometry lives on the board */
function boardIslands(gameState) {
  if (gameState.board && Array.isArray(gameState.board.islands)) {
    return gameState.board.islands;
  }
  return Object.values(gameState.islands || {});
}

/**
 * The four "corner" islands of the board, derived from geometry rather than
 * hard-coded, because there are two boards (and there may be more later).
 * For each of the four grid corners, the island whose centre is nearest to it is
 * that corner's island. Duplicates are collapsed, so a board could in principle
 * report fewer than four.
 */
export function getCornerIslandIds(gameState) {
  const islands = boardIslands(gameState);
  if (islands.length === 0) return [];

  const board = gameState.board || {};
  const maxX = Math.max(...islands.map(i => i.x + ISLAND_SPAN - 1));
  const maxY = Math.max(...islands.map(i => i.y + ISLAND_SPAN - 1));
  const width = board.gridWidth || maxX + 1;
  const height = board.gridHeight || maxY + 1;

  const gridCorners = [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: 0, y: height - 1 },
    { x: width - 1, y: height - 1 },
  ];

  const ids = [];
  for (const corner of gridCorners) {
    let best = null;
    let bestDistance = Infinity;
    for (const island of islands) {
      const cx = island.x + (ISLAND_SPAN - 1) / 2;
      const cy = island.y + (ISLAND_SPAN - 1) / 2;
      const distance = (cx - corner.x) ** 2 + (cy - corner.y) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = island;
      }
    }
    if (best && !ids.includes(best.id)) {
      ids.push(best.id);
    }
  }
  return ids;
}

function starterIslandIds(gameState) {
  return boardIslands(gameState).filter(i => i.isStarter === true).map(i => i.id);
}

/**
 * Adjacency map of the player's OWN bridge network.
 * Map<islandId, Set<islandId>>. Parallel bridges collapse to one edge, so a pair
 * of bridges on the same connection can never masquerade as a loop.
 */
function ownBridgeAdjacency(gameState, playerId) {
  const adjacency = new Map();
  const link = (a, b) => {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    adjacency.get(a).add(b);
  };

  for (const bridge of playerBridges(gameState, playerId)) {
    const connection = getConnection(gameState, bridge.connectionId);
    if (!connection || connection.from === connection.to) continue;
    link(connection.from, connection.to);
    link(connection.to, connection.from);
  }
  return adjacency;
}

/** Every island reachable from `start` through the given adjacency (inclusive) */
function reachableFrom(adjacency, start) {
  const seen = new Set();
  if (!adjacency.has(start)) return seen;
  const queue = [start];
  seen.add(start);
  while (queue.length) {
    const node = queue.shift();
    for (const next of adjacency.get(node) || []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/** Connected components of an adjacency map, as arrays of island ids */
function components(adjacency) {
  const visited = new Set();
  const found = [];
  for (const node of adjacency.keys()) {
    if (visited.has(node)) continue;
    const component = reachableFrom(adjacency, node);
    for (const id of component) visited.add(id);
    found.push([...component]);
  }
  return found;
}

/**
 * Is there a simple cycle of EXACTLY `size` distinct islands?
 * "Build bridges connecting 4 islands in an unbroken loop. A/B/C/D/A" means a
 * 4-cycle specifically: a 5-loop does not contain one unless it has a chord, and
 * this finds exactly that. Graphs here are tiny (<= 18 nodes) so the exhaustive
 * walk is free.
 */
function hasCycleOfSize(adjacency, size) {
  if (size < 3) return false;

  for (const start of adjacency.keys()) {
    const path = new Set([start]);

    const walk = (node, depth) => {
      const neighbours = adjacency.get(node) || new Set();
      if (depth === size) {
        return neighbours.has(start);
      }
      for (const next of neighbours) {
        if (path.has(next)) continue;
        path.add(next);
        if (walk(next, depth + 1)) return true;
        path.delete(next);
      }
      return false;
    };

    if (walk(start, 1)) return true;
  }
  return false;
}

/**
 * Orientation of a built bridge, read off the cells it occupies.
 * 'vertical' (one column), 'horizontal' (one row), or null if it has no cells.
 */
function bridgeOrientation(bridge) {
  const cells = bridge.cells || [];
  if (cells.length === 0) return null;
  if (cells.every(cell => cell.x === cells[0].x)) return 'vertical';
  if (cells.every(cell => cell.y === cells[0].y)) return 'horizontal';
  return null;
}

/**
 * The largest set of islands that all share one grid column (axis 'vertical') or
 * one grid row (axis 'horizontal') AND are connected to each other by the
 * player's own bridges. Islands overlap in a column exactly when a straight
 * vertical bridge between them is possible, so a shared column plus connectivity
 * IS "connected in a vertical line".
 */
function longestAlignedChain(gameState, playerId, axis) {
  const adjacency = ownBridgeAdjacency(gameState, playerId);
  if (adjacency.size === 0) return 0;

  const islands = boardIslands(gameState);
  const base = island => (axis === 'vertical' ? island.x : island.y);

  const lines = new Set();
  for (const island of islands) {
    for (let offset = 0; offset < ISLAND_SPAN; offset++) {
      lines.add(base(island) + offset);
    }
  }

  let best = 0;
  for (const line of lines) {
    const onLine = new Set(
      islands
        .filter(island => line >= base(island) && line < base(island) + ISLAND_SPAN)
        .map(island => island.id)
    );
    if (onLine.size < 2) continue;

    // Largest connected component using only edges between islands on this line
    const visited = new Set();
    for (const id of onLine) {
      if (visited.has(id) || !adjacency.has(id)) continue;
      const queue = [id];
      visited.add(id);
      let size = 0;
      while (queue.length) {
        const node = queue.shift();
        size++;
        for (const next of adjacency.get(node) || []) {
          if (onLine.has(next) && !visited.has(next)) {
            visited.add(next);
            queue.push(next);
          }
        }
      }
      if (size > best) best = size;
    }
  }
  return best;
}

/** How many bridges (any owner) touch this island */
function bridgeCountOnIsland(gameState, islandId) {
  return allBridges(gameState).filter(bridge => {
    const connection = getConnection(gameState, bridge.connectionId);
    return connection && (connection.from === islandId || connection.to === islandId);
  }).length;
}

/**
 * Per-island metrics: measured separately for every island, so they support the
 * `onIslands` multiplier and the `islandFilter` restriction. Each returns a
 * number for one island.
 */
const ISLAND_METRICS = {
  // Hubs / Hub Master / Master Builder / Starter: own bridges touching this island
  bridgesFromIsland(gameState, playerId, island) {
    return playerBridges(gameState, playerId).filter(bridge => {
      const connection = getConnection(gameState, bridge.connectionId);
      return connection && (connection.from === island.id || connection.to === island.id);
    }).length;
  },

  // Tower: highest floor the player owns in this island's pagoda
  pagodaHeight(gameState, playerId, island) {
    return pagodaHeightOnIsland(island, playerId);
  },

  // Island Monopoly: how many of this island's floors are the player's
  ownPagodaFloors(gameState, playerId, island) {
    const floors = (island.pagoda && island.pagoda.floors) || [];
    return floors.filter(floor => floor && samePlayer(floor.playerId, playerId)).length;
  },

  // Lone Wolf / Overcrowded / Homebody / Explorer: own workers standing here
  ownWorkers(gameState, playerId, island) {
    return (island.workers && island.workers[playerId]) || 0;
  },

  // Majority Rule / Starter Dominance: 1 if the player has STRICTLY the most
  // workers here.
  //
  // Ties do NOT qualify. Both cards say "have MOST meeples", and setup gives
  // every player 2 workers on each starter island — so if ties counted, card
  // #18 "Starter Dominance" would be claimable by everyone on turn 1 for a free
  // 10 VP. "Most" is therefore read as "more than anyone else".
  //
  // This is now the ONLY majority test left in the game: BAL-18 deleted the
  // festival's. It counts WORKERS only, not the festival's wider piece pool, so
  // do not repoint it at getIslandPieceCounts().
  workerMajority(gameState, playerId, island) {
    const workers = island.workers || {};
    const own = workers[playerId] || 0;
    if (own === 0) return 0;
    for (const id in workers) {
      if (samePlayer(id, playerId)) continue;
      if ((workers[id] || 0) >= own) return 0;
    }
    return 1;
  },

  // Monopolist: 1 if the TOP floor of this island's pagoda is the player's
  tallestPagodaOwner(gameState, playerId, island) {
    const floors = (island.pagoda && island.pagoda.floors) || [];
    if (floors.length === 0) return 0;
    const top = floors[floors.length - 1];
    return top && samePlayer(top.playerId, playerId) ? 1 : 0;
  },

  // Can I Come?: 1 if EVERY player in the game has a worker on this island
  allPlayersPresent(gameState, playerId, island) {
    const players = gameState.players || [];
    if (players.length === 0) return 0;
    const workers = island.workers || {};
    return players.every(player => (workers[player.id] || 0) > 0) ? 1 : 0;
  },

  // Race goal Shrine Keepers: 1 if the player has at least one worker AND at
  // least one of their own pagoda floors on this island (any floor, any level)
  workerWithOwnFloor(gameState, playerId, island) {
    const workers = (island.workers && island.workers[playerId]) || 0;
    if (workers < 1) return 0;
    return pagodaHeightOnIsland(island, playerId) > 0 ? 1 : 0;
  },
};

/**
 * Whole-player metrics: a single number for the whole game state.
 */
const PLAYER_METRICS = {
  // Architect / Long Road: longest bridge the player has built (length = cells)
  longestBridge(gameState, playerId) {
    return playerBridges(gameState, playerId)
      .reduce((max, bridge) => Math.max(max, (bridge.cells || []).length), 0);
  },

  // Diversity / Widespread Influence / Well Travelled: islands with own workers
  workerIslands(gameState, playerId) {
    return Object.values(gameState.islands || {})
      .filter(island => ((island.workers && island.workers[playerId]) || 0) > 0).length;
  },

  // Empire / Wide Empire / Ground Floor: islands with at least one own floor
  pagodaIslands(gameState, playerId) {
    return Object.values(gameState.islands || {})
      .filter(island => pagodaHeightOnIsland(island, playerId) > 0).length;
  },

  // Merchant / Wealthy Merchant / Pocket Money: the player's coins
  coins(gameState, playerId) {
    const player = findPlayer(gameState, playerId);
    return player ? player.coins : 0;
  },

  // Toll Collector / Spider's Web / First Steps: distinct islands own bridges touch
  bridgeIslands(gameState, playerId) {
    const touched = new Set();
    for (const bridge of playerBridges(gameState, playerId)) {
      const connection = getConnection(gameState, bridge.connectionId);
      if (!connection) continue;
      touched.add(connection.from);
      touched.add(connection.to);
    }
    return touched.size;
  },

  // Bridge Baron / Bridge Builder: individual bridge PIECES placed. A bridge
  // costs one token per water cell, so the cells are the pieces.
  bridgePieces(gameState, playerId) {
    return playerBridges(gameState, playerId)
      .reduce((total, bridge) => total + (bridge.cells || []).length, 0);
  },

  // Race goal Bridge Master: how many separate bridges the player owns. One per
  // bridge object, however long - NOT `bridgePieces`, which counts cells.
  bridgeCount(gameState, playerId) {
    return playerBridges(gameState, playerId).length;
  },

  // Race goal Seven Floors: the player's own pagoda floors standing on the
  // board, summed over every island
  pagodaFloorsBuilt(gameState, playerId) {
    let total = 0;
    for (const island of Object.values(gameState.islands || {})) {
      const floors = (island.pagoda && island.pagoda.floors) || [];
      total += floors.filter(floor => floor && samePlayer(floor.playerId, playerId)).length;
    }
    return total;
  },

  // Race goal Great Gathering: the player's own workers standing on islands,
  // summed over the board. Deliberately reads ONLY island.workers - workers in
  // the personal supply and workers paid onto race goal cards
  // (player.workersOnGoals) are not on an island and count for nothing here.
  workersOnIslands(gameState, playerId) {
    return Object.values(gameState.islands || {})
      .reduce((total, island) => total + ((island.workers && island.workers[playerId]) || 0), 0);
  },

  // Race-mode private goal #33 Goal Achiever: how many race goal cards this
  // player holds the TOP (space 0, first-claimant) space on. Reads
  // gameState.raceGoals[].claims; 0 in classic mode, where there are none.
  raceGoalTopSpaces(gameState, playerId) {
    return (gameState.raceGoals || []).filter(card =>
      (card.claims || []).some(claim => claim.space === 0 && samePlayer(claim.playerId, playerId))
    ).length;
  },

  // Double Bridges: most own bridges sharing one connection (one island pair)
  maxBridgesPerConnection(gameState, playerId) {
    const counts = new Map();
    for (const bridge of playerBridges(gameState, playerId)) {
      const key = bridge.connectionId;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts.size ? Math.max(...counts.values()) : 0;
  },

  // Efficient Engineer: own bridges at least `param` cells long
  bridgesOfMinLength(gameState, playerId, condition) {
    const minLength = (condition && condition.param) || 1;
    return playerBridges(gameState, playerId)
      .filter(bridge => (bridge.cells || []).length >= minLength).length;
  },

  // Parallel Lines: most own bridges of `param`+ length sharing one orientation
  parallelBridges(gameState, playerId, condition) {
    const minLength = (condition && condition.param) || 1;
    const counts = { vertical: 0, horizontal: 0 };
    for (const bridge of playerBridges(gameState, playerId)) {
      if ((bridge.cells || []).length < minLength) continue;
      const orientation = bridgeOrientation(bridge);
      if (orientation) counts[orientation]++;
    }
    return Math.max(counts.vertical, counts.horizontal);
  },

  // Dead End: own bridges whose far end is an island no other bridge reaches
  deadEndBridges(gameState, playerId) {
    let count = 0;
    for (const bridge of playerBridges(gameState, playerId)) {
      const connection = getConnection(gameState, bridge.connectionId);
      if (!connection) continue;
      const endpoints = [connection.from, connection.to];
      // "an island with no other bridges" — this bridge is the only one there
      if (endpoints.some(id => bridgeCountOnIsland(gameState, id) === 1)) {
        count++;
      }
    }
    return count;
  },

  // Size Collector: distinct island sizes carrying one of the player's floors
  pagodaSizeVariety(gameState, playerId) {
    const sizes = new Set();
    for (const island of Object.values(gameState.islands || {})) {
      if (pagodaHeightOnIsland(island, playerId) > 0 && islandSize(island)) {
        sizes.add(islandSize(island));
      }
    }
    return sizes.size;
  },

  // Size Matters: distinct island sizes carrying one of the player's workers
  workerSizeVariety(gameState, playerId) {
    const sizes = new Set();
    for (const island of Object.values(gameState.islands || {})) {
      const workers = (island.workers && island.workers[playerId]) || 0;
      if (workers > 0 && islandSize(island)) {
        sizes.add(islandSize(island));
      }
    }
    return sizes.size;
  },

  // Fishy: 1 when ALL of this player's own fish are in the Palace.
  //
  // R1: the Lucky Fish track is PER PLAYER, so "in the Palace" is simply their
  // own `fishPlaced` counter — there is no shared 3-slot board track to search.
  // A festival returns the fish and resets the counter, so the card has to be
  // claimed while they are still spent.
  //
  // BAL-13: relative to `player.fishMax`, not to a literal 3 — the card says "all
  // of your fish" and that is what it checks. Read as a boolean rather than as a
  // count, because "all of them" is the claim and the threshold is per player —
  // `fishPlaced >= 3` cannot express that, and a condition cannot carry a
  // per-player value (conditions are printed card data).
  //
  // BAL-17 deleted the rule that could lower `fishMax`, so this is the same test
  // as a literal 3 today. KEPT: the card text is Dean's wording, and this is what
  // makes it correct rather than lucky if the fish count ever varies again.
  //
  // `fishMax` is absent on a hand-built or pre-BAL-13 state, so it falls back to
  // the standing invariant that every fish a player owns is somewhere countable.
  // BAL-29 added a third place for one to be — the Prosperity area — so the
  // fallback is `fish + fishPlaced + fishProsperity`. Leaving the new term out
  // would shrink the denominator for a player who had spent fish on Prosperity
  // and hand them this goal on two Palace fish instead of three.
  //
  // The numerator stays `fishPlaced` alone: the card says "all of your fish in
  // THE PALACE", and BAL-29 keeps the two areas on separate counters precisely
  // so that Prosperity never satisfies it.
  allFishInPalace(gameState, playerId) {
    const player = (gameState.players || []).find(p => samePlayer(p.id, playerId));
    if (!player) return 0;
    const placed = player.fishPlaced || 0;
    const max = typeof player.fishMax === 'number'
      ? player.fishMax
      : (player.fish || 0) + placed + (player.fishProsperity || 0);
    if (max <= 0) return 0;
    return placed >= max ? 1 : 0;
  },

  // Corner to Corner: 1 if own bridges form a continuous path between the two
  // starter islands
  startersConnected(gameState, playerId) {
    const starters = starterIslandIds(gameState);
    if (starters.length < 2) return 0;
    const adjacency = ownBridgeAdjacency(gameState, playerId);
    for (let i = 0; i < starters.length; i++) {
      for (let j = i + 1; j < starters.length; j++) {
        if (reachableFrom(adjacency, starters[i]).has(starters[j])) return 1;
      }
    }
    return 0;
  },

  // Corner Connection: 1 if own bridges connect ANY two corner islands
  cornersConnected(gameState, playerId) {
    const corners = getCornerIslandIds(gameState);
    if (corners.length < 2) return 0;
    const adjacency = ownBridgeAdjacency(gameState, playerId);
    for (let i = 0; i < corners.length; i++) {
      const reachable = reachableFrom(adjacency, corners[i]);
      for (let j = i + 1; j < corners.length; j++) {
        if (reachable.has(corners[j])) return 1;
      }
    }
    return 0;
  },

  // Right Corridor: islands connected by own bridges in a vertical line
  verticalLineIslands(gameState, playerId) {
    return longestAlignedChain(gameState, playerId, 'vertical');
  },

  // Left Alliance: islands connected by own bridges in a horizontal line
  horizontalLineIslands(gameState, playerId) {
    return longestAlignedChain(gameState, playerId, 'horizontal');
  },

  // Big Walk / Small Walk: 1 if own bridges form a loop of exactly `param` islands
  ownLoopOfSize(gameState, playerId, condition) {
    const size = (condition && condition.param) || 3;
    return hasCycleOfSize(ownBridgeAdjacency(gameState, playerId), size) ? 1 : 0;
  },

  // Island Neighbours: most islands carrying an own pagoda floor inside a single
  // connected component of the player's own bridge network
  connectedPagodaIslands(gameState, playerId) {
    const adjacency = ownBridgeAdjacency(gameState, playerId);
    let best = 0;
    for (const component of components(adjacency)) {
      const withPagoda = component.filter(id => {
        const island = (gameState.islands || {})[id];
        return island && pagodaHeightOnIsland(island, playerId) > 0;
      }).length;
      if (withPagoda > best) best = withPagoda;
    }
    return best;
  },

  /**
   * Event-triggered goals: read a counter or a boolean out of player.eventFlags.
   * A boolean reads as 1/0 so the same '>=' comparison works for both, and an
   * absent eventFlags object (older state, or a caller that never set one) reads
   * as 0 rather than throwing.
   */
  eventFlag(gameState, playerId, condition) {
    const player = findPlayer(gameState, playerId);
    const flags = (player && player.eventFlags) || null;
    if (!flags || !condition || !condition.flag) return 0;
    const raw = flags[condition.flag];
    if (typeof raw === 'number') return raw;
    return raw ? 1 : 0;
  },
};

export const METRICS = [
  ...Object.keys(PLAYER_METRICS),
  ...Object.keys(ISLAND_METRICS),
];

/**
 * Measure a condition against the state.
 * Returns { current, required, met, onIslands, islandsMeeting }
 *   current       - best value achieved (max across islands for per-island metrics)
 *   islandsMeeting- how many distinct islands meet the threshold (per-island metrics)
 */
export function describeProgress(gameState, playerId, condition) {
  if (!condition || !condition.metric) {
    return { current: 0, required: 0, met: false, onIslands: 1, islandsMeeting: 0 };
  }

  const op = condition.op || '>=';
  const required = condition.value;
  const onIslands = condition.onIslands || 1;

  // An explicitly unimplemented card can never be claimed. It is deliberately
  // NOT auto-allowed: a goal nobody can claim is a smaller bug than free VP.
  if (condition.metric === 'unimplemented') {
    return { current: 0, required: required ?? 1, met: false, onIslands, islandsMeeting: 0 };
  }

  const islandMetric = ISLAND_METRICS[condition.metric];
  if (islandMetric) {
    const islands = islandsFor(gameState, condition);
    const values = islands.map(island => islandMetric(gameState, playerId, island, condition));
    const islandsMeeting = values.filter(v => compare(v, op, required)).length;
    return {
      current: values.length ? Math.max(...values) : 0,
      required,
      met: islandsMeeting >= onIslands,
      onIslands,
      islandsMeeting,
    };
  }

  const playerMetric = PLAYER_METRICS[condition.metric];
  const current = playerMetric ? playerMetric(gameState, playerId, condition) : 0;
  const met = Boolean(playerMetric) && compare(current, op, required);
  return {
    current,
    required,
    met,
    onIslands: 1,
    islandsMeeting: met ? 1 : 0,
  };
}

/**
 * True if the player currently satisfies the goal condition.
 */
export function checkGoalCondition(gameState, playerId, condition) {
  return describeProgress(gameState, playerId, condition).met;
}
