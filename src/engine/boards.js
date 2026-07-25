/**
 * Board definitions for Firefly Festival
 * Grid coordinates map to actual board positions (0-17 × 0-13 for 12-island, 0-20 × 0-15 for 18-island)
 * Each island occupies a 3×3 block, identified by its top-left corner
 */

import { SMALL_MAP_WATER_BONUSES, LARGE_MAP_WATER_BONUSES } from './water-bonuses.js';

export const BOARD_12 = {
  name: '12-island',
  playerRange: [2, 3],
  gridWidth: 18,
  gridHeight: 14,
  // NOTE: no `sorinCount` here. The Sōrin supply scales with the PLAYER COUNT,
  // not the board (§3.13) -- see SORIN_BY_PLAYER_COUNT in rules.js.
  islands: [
    // Grid positions (top-left corner of 3×3 block)
    { id: 'S1', x: 0, y: 0, isStarter: true },
    { id: 'A', x: 0, y: 5 },
    { id: 'B', x: 1, y: 9 },
    { id: 'C', x: 5, y: 0 },
    { id: 'D', x: 4, y: 4 },
    { id: 'E', x: 6, y: 11 },  // Note: extends beyond grid (by design)
    { id: 'F', x: 9, y: 1 },
    { id: 'G', x: 8, y: 5 },
    { id: 'H', x: 10, y: 9 },
    { id: 'I', x: 13, y: 2 },
    { id: 'J', x: 14, y: 6 },
    { id: 'S2', x: 15, y: 11, isStarter: true },
  ],
  connections: [
    // Define valid bridge connections between islands.
    // Bridges are orthogonal only (see the geometry note on BOARD_18). Audited
    // 25 July 2026: all 20 connections here yield at least one bridge lane.
    //
    // That audit only ever ran one way — "every listed connection is
    // buildable" — which cannot catch the opposite fault: a pair with a
    // perfectly clear straight lane that nobody listed, so the board refuses a
    // bridge a player can see is possible. F-H was exactly that (Dean, 25 July
    // 2026): five cells straight down column 11, passing clear to the right of
    // G, and the only route between those two islands.
    { id: 'S1-A', from: 'S1', to: 'A' },
    { id: 'S1-C', from: 'S1', to: 'C' },
    { id: 'A-B', from: 'A', to: 'B' },
    { id: 'A-D', from: 'A', to: 'D' },
    { id: 'B-E', from: 'B', to: 'E' },
    { id: 'B-H', from: 'B', to: 'H' },
    { id: 'C-D', from: 'C', to: 'D' },
    { id: 'C-F', from: 'C', to: 'F' },
    { id: 'D-E', from: 'D', to: 'E' },
    { id: 'D-G', from: 'D', to: 'G' },
    { id: 'E-H', from: 'E', to: 'H' },
    { id: 'E-S2', from: 'E', to: 'S2' },
    { id: 'F-G', from: 'F', to: 'G' },
    { id: 'F-H', from: 'F', to: 'H' },
    { id: 'F-I', from: 'F', to: 'I' },
    { id: 'G-H', from: 'G', to: 'H' },
    { id: 'G-J', from: 'G', to: 'J' },
    { id: 'H-S2', from: 'H', to: 'S2' },
    { id: 'I-J', from: 'I', to: 'J' },
    { id: 'J-S2', from: 'J', to: 'S2' },
  ],
  waterBonuses: SMALL_MAP_WATER_BONUSES,
  // B7 -- both boards use the single printed table from §8: 4/6/8/10/12/14+.
  // On this board only 12 islands exist, so the 14-island row is unreachable.
  // That is faithful to the printed board and is deliberately left in place.
  chainBonusTable: [
    [4, 5],   // 4 islands = 5 VP
    [6, 10],  // 6 islands = 10 VP
    [8, 15],  // 8 islands = 15 VP
    [10, 20], // 10 islands = 20 VP
    [12, 30], // 12 islands = 30 VP
    [14, 40], // 14 islands = 40 VP (unreachable on the 12-island board)
  ],
};

export const BOARD_18 = {
  name: '18-island',
  playerRange: [4, 6],
  gridWidth: 21,  // 0-20
  gridHeight: 16, // 0-15
  // NOTE: no `sorinCount` here -- the supply is per player count (§3.13),
  // see SORIN_BY_PLAYER_COUNT in rules.js.
  islands: [
    // Grid positions (top-left corner of 3×3 block)
    { id: 'S1', x: 0, y: 0, isStarter: true },
    { id: 'A', x: 1, y: 4 },
    { id: 'B', x: 0, y: 8 },
    { id: 'C', x: 0, y: 12 },
    { id: 'D', x: 6, y: 2 },
    { id: 'E', x: 5, y: 6 },
    { id: 'F', x: 4, y: 10 },
    { id: 'G', x: 12, y: 0 },
    { id: 'H', x: 10, y: 4 },
    { id: 'I', x: 9, y: 8 },
    { id: 'J', x: 8, y: 12 },
    { id: 'K', x: 16, y: 0 },
    { id: 'L', x: 14, y: 5 },
    { id: 'M', x: 13, y: 9 },
    { id: 'N', x: 12, y: 13 },
    { id: 'O', x: 18, y: 4 },
    { id: 'P', x: 17, y: 9 },
    { id: 'S2', x: 18, y: 13, isStarter: true },
  ],
  connections: [
    // Define valid bridge connections between islands.
    //
    // GEOMETRY RULE (Dean, 25 July 2026): "Bridges can never be diagonal, they
    // are orthogonal only." Every connection listed here must therefore have its
    // two 3x3 island blocks sharing at least one grid row (for a horizontal
    // bridge) or one grid column (for a vertical one), with clear water between.
    // I-L, J-M and L-P used to be listed and satisfied neither - they were
    // diagonal, so getBridgeLanes() returned no route and they were silently
    // unbuildable in every 4-5 player game. Removed. The board is still fully
    // connected without them: every island remains reachable from both S1 and S2.
    { id: 'S1-A', from: 'S1', to: 'A' },
    { id: 'S1-B', from: 'S1', to: 'B' },
    { id: 'S1-D', from: 'S1', to: 'D' },
    { id: 'S1-G', from: 'S1', to: 'G' },
    { id: 'A-B', from: 'A', to: 'B' },
    { id: 'A-D', from: 'A', to: 'D' },
    { id: 'A-E', from: 'A', to: 'E' },
    { id: 'B-C', from: 'B', to: 'C' },
    { id: 'B-E', from: 'B', to: 'E' },
    { id: 'B-F', from: 'B', to: 'F' },
    { id: 'C-F', from: 'C', to: 'F' },
    { id: 'C-J', from: 'C', to: 'J' },
    { id: 'D-E', from: 'D', to: 'E' },
    { id: 'D-H', from: 'D', to: 'H' },
    { id: 'E-F', from: 'E', to: 'F' },
    { id: 'E-H', from: 'E', to: 'H' },
    { id: 'E-I', from: 'E', to: 'I' },
    { id: 'F-I', from: 'F', to: 'I' },
    { id: 'F-J', from: 'F', to: 'J' },
    { id: 'G-H', from: 'G', to: 'H' },
    { id: 'G-K', from: 'G', to: 'K' },
    { id: 'H-L', from: 'H', to: 'L' },
    { id: 'I-M', from: 'I', to: 'M' },
    { id: 'J-N', from: 'J', to: 'N' },
    { id: 'K-O', from: 'K', to: 'O' },
    { id: 'L-O', from: 'L', to: 'O' },
    { id: 'M-P', from: 'M', to: 'P' },
    { id: 'M-N', from: 'M', to: 'N' },
    { id: 'N-S2', from: 'N', to: 'S2' },
    { id: 'O-P', from: 'O', to: 'P' },
    { id: 'P-S2', from: 'P', to: 'S2' },
  ],
  waterBonuses: LARGE_MAP_WATER_BONUSES,
  // B7 -- the printed table from §8, identical on both boards.
  chainBonusTable: [
    [4, 5],    // 4 islands = 5 VP
    [6, 10],   // 6 islands = 10 VP
    [8, 15],   // 8 islands = 15 VP
    [10, 20],  // 10 islands = 20 VP
    [12, 30],  // 12 islands = 30 VP
    [14, 40],  // 14 islands = 40 VP
  ],
};

/**
 * Display names for the islands.
 *
 * The board still identifies an island by its letter everywhere in the rules,
 * the code and the saved state — these are purely what the player reads on the
 * tile. Each name starts with its own letter, so "Enju" and "E" are obviously
 * the same place and a rules reference still lands. Kept to two syllables so it
 * fits the name chip at any board size.
 *
 * Both boards share the map: the 12-island board uses S1/S2 and A–J, the
 * 18-island board carries on through P.
 */
export const ISLAND_NAMES = {
  S1: 'Sora',   // sky
  S2: 'Suzu',   // bell
  A: 'Ama',     // the sea divers
  B: 'Basho',   // place; also the poet
  C: 'Chiyo',   // a thousand generations
  D: 'Daiko',   // the festival drum
  E: 'Enju',    // the pagoda tree
  F: 'Fuji',
  G: 'Gion',    // Kyoto's lantern-festival quarter
  H: 'Hana',    // flower
  I: 'Iwa',     // rock
  J: 'Jomon',
  K: 'Koi',
  L: 'Lian',    // lotus
  M: 'Momo',    // peach
  N: 'Nara',
  O: 'Obon',    // the lantern festival
  P: 'Peng',    // the great myth-bird
};

/**
 * The name to print for an island. Falls back to the raw id so a board that
 * grows past P still renders something rather than "undefined".
 */
export function getIslandName(islandId) {
  return ISLAND_NAMES[islandId] || islandId;
}

/**
 * Island tile deck system - randomize and assign island sizes for each game.
 *
 * R8: the pagoda reward is PER TILE, read off the printed tile art, not a flat
 * amount derived from the island's size. Each tile therefore carries its own
 * `reward` object, gained immediately when a player adds a floor to that
 * island's pagoda (§5.2). Reward shapes:
 *   { type: 'coins',       amount: n }  gain n coins
 *   { type: 'recruit',     amount: n }  recruit n workers (R7: to a start island)
 *   { type: 'privateGoal', amount: n }  draw n private goal cards
 *
 * NOTE on `image`: the board no longer draws these files. Islands are painted
 * with the four `island_fancy_*` images, chosen by SIZE, and everything the old
 * tiles had printed on them (VP per piece, festival height, reward, the size
 * letter) is drawn over that art at render time — see renderIslandInfoHtml()
 * in ui/board-render.js. The filenames are kept because they are still the
 * canonical reference art for a tile variant, and the physical tiles are
 * printed from them.
 *
 * Verified against the printed art (Dean, 25 July 2026):
 *   island_small_1  = 1 coin        | island_small_2  = 2 coins
 *   island_medium_1 = recruit 2 workers ("two meeples +" icon)
 *   island_medium_2 = draw a private goal (red ritual-vessel icon, the same
 *                     artwork as images/goal_private.png)
 *   island_large_1  = 3 coins       | island_large_2  = 4 coins
 */
export const ISLAND_TILES = {
  small: [
    { variant: 1, vp: 1, image: 'island_small_1.png',  reward: { type: 'coins',       amount: 1 } },
    { variant: 2, vp: 2, image: 'island_small_2.png',  reward: { type: 'coins',       amount: 2 } },
  ],
  medium: [
    { variant: 1, vp: 3, image: 'island_medium_1.png', reward: { type: 'recruit',     amount: 2 } },
    { variant: 2, vp: 4, image: 'island_medium_2.png', reward: { type: 'privateGoal', amount: 1 } },
  ],
  large: [
    { variant: 1, vp: 5, image: 'island_large_1.png',  reward: { type: 'coins',       amount: 3 } },
    { variant: 2, vp: 6, image: 'island_large_2.png',  reward: { type: 'coins',       amount: 4 } },
  ],
};

/**
 * How many of each tile variant go into the deck, per board (§3.2).
 * The size totals are what the rulebook fixes; the split between the two
 * variants of a size is ours to choose within those totals.
 *
 *   12-island (2-3 players): Small 4 / Medium 3 / Large 3   (B6 -- was 3/5/2)
 *   18-island (4-6 players): Small 6 / Medium 6 / Large 4
 */
export const ISLAND_TILE_DISTRIBUTION = {
  '12-island': {
    small1: 2,
    small2: 2,
    medium1: 2,
    medium2: 1,
    large1: 2,
    large2: 1,
  },
  '18-island': {
    small1: 3,
    small2: 3,
    medium1: 3,
    medium2: 3,
    large1: 2,
    large2: 2,
  },
};

/**
 * Create a shuffled deck of island tiles for the game
 */
export function createIslandTileDeck(boardName) {
  const distribution = ISLAND_TILE_DISTRIBUTION[boardName];
  const deck = [];

  for (const [tileType, count] of Object.entries(distribution)) {
    const [sizeCategory, variant] = tileType.split(/(\d)$/);
    const islandSize = sizeCategory.replace(/\d$/, '');
    const variantIdx = parseInt(variant) - 1; // variant 1 = index 0, variant 2 = index 1
    for (let i = 0; i < count; i++) {
      const tileInfo = ISLAND_TILES[islandSize][variantIdx];
      deck.push({
        size: islandSize,
        variant: parseInt(variant),
        vp: tileInfo.vp,
        image: tileInfo.image,
        // Copy the reward rather than sharing the ISLAND_TILES object, so a
        // tile in play can never mutate the master table.
        reward: { ...tileInfo.reward },
      });
    }
  }

  // Shuffle the deck (Fisher-Yates)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  return deck;
}

/**
 * Assign island tiles from the shuffled deck to each island position.
 * The assignment is what lands in `gameState.islands[id].tile`, so it must carry
 * the tile's printed pagoda `reward` through (R8) -- buildPagoda() reads it.
 * Starter islands never take a pagoda (§5.2 / B4), so their reward is null.
 * Plain JSON only: null, never undefined, since state is snapshotted by
 * JSON round-tripping for undo.
 */
export function assignIslandTiles(board, tileDecks) {
  const assignments = {};
  let deckIndex = 0;

  // Assign tiles to non-starter islands
  for (const island of board.islands) {
    if (island.isStarter) {
      assignments[island.id] = {
        id: island.id,
        isStarter: true,
        vp: 0,  // Starters don't have VP value
        image: 'island_starter.png',
        reward: null,  // pagodas may never be built on a start island
      };
    } else {
      const tile = tileDecks[deckIndex];
      assignments[island.id] = {
        id: island.id,
        isStarter: false,
        size: tile.size,
        vp: tile.vp,
        image: tile.image,
        reward: tile.reward ? { ...tile.reward } : null,
      };
      deckIndex++;
    }
  }

  return assignments;
}

export function getIsland(board, islandId) {
  return board.islands.find(i => i.id === islandId);
}

export function getWaterBonus(board, x, y) {
  return board.waterBonuses.find(b => b.x === x && b.y === y);
}

export function isStarterIsland(board, islandId) {
  const island = getIsland(board, islandId);
  return island?.isStarter || false;
}

export function getStarterIslands(board) {
  return board.islands.filter(i => i.isStarter);
}
