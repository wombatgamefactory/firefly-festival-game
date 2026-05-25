/**
 * Board definitions for Firefly Festival
 * Grid coordinates map to actual board positions (0-15 × 0-11 for 12-island, 0-18 × 0-11 for 18-island)
 * Each island occupies a 3×3 block, identified by its top-left corner
 */

export const BOARD_12 = {
  name: '12-island',
  playerRange: [2, 3],
  gridWidth: 16,
  gridHeight: 12,
  sorinCount: 8,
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
    // Define valid bridge connections between islands
    { id: 'S1-A', from: 'S1', to: 'A' },
    { id: 'S1-C', from: 'S1', to: 'C' },
    { id: 'A-B', from: 'A', to: 'B' },
    { id: 'A-D', from: 'A', to: 'D' },
    { id: 'A-E', from: 'A', to: 'E' },
    { id: 'C-D', from: 'C', to: 'D' },
    { id: 'C-F', from: 'C', to: 'F' },
    { id: 'D-E', from: 'D', to: 'E' },
    { id: 'D-G', from: 'D', to: 'G' },
    { id: 'E-H', from: 'E', to: 'H' },
    { id: 'F-I', from: 'F', to: 'I' },
    { id: 'G-H', from: 'G', to: 'H' },
    { id: 'G-J', from: 'G', to: 'J' },
    { id: 'H-S2', from: 'H', to: 'S2' },
    { id: 'I-J', from: 'I', to: 'J' },
    { id: 'J-S2', from: 'J', to: 'S2' },
  ],
  waterBonuses: [
    { x: 3, y: 0, type: 'W', reward: 'worker' },
    { x: 3, y: 1, type: 'PG', reward: 'privateGoal' },
    { x: 8, y: 1, type: '$2', reward: 'coins', amount: 2 },
    { x: 12, y: 2, type: '$2', reward: 'coins', amount: 2 },
    { x: 0, y: 3, type: '$2', reward: 'coins', amount: 2 },
    { x: 5, y: 3, type: 'W', reward: 'worker' },
    { x: 7, y: 3, type: 'W', reward: 'worker' },
    { x: 2, y: 4, type: '5VP', reward: 'vp', amount: 5 },
    { x: 10, y: 4, type: 'W', reward: 'worker' },
    { x: 7, y: 5, type: 'PG', reward: 'privateGoal' },
    { x: 14, y: 5, type: '$2', reward: 'coins', amount: 2 },
    { x: 15, y: 5, type: 'PG', reward: 'privateGoal' },
    { x: 11, y: 6, type: 'W', reward: 'worker' },
    { x: 4, y: 7, type: '$2', reward: 'coins', amount: 2 },
    { x: 6, y: 7, type: '7VP', reward: 'vp', amount: 7 },
    { x: 1, y: 8, type: 'W', reward: 'worker' },
    { x: 7, y: 8, type: '5VP', reward: 'vp', amount: 5 },
    { x: 10, y: 8, type: '$2', reward: 'coins', amount: 2 },
    { x: 11, y: 8, type: 'W', reward: 'worker' },
    { x: 8, y: 9, type: '5VP', reward: 'vp', amount: 5 },
    { x: 15, y: 9, type: 'PG', reward: 'privateGoal' },
    { x: 4, y: 10, type: '$2', reward: 'coins', amount: 2 },
    { x: 6, y: 10, type: 'PG', reward: 'privateGoal' },
  ],
  chainBonusTable: [
    [4, 5],   // 4 islands = 5 VP
    [6, 10],  // 6 islands = 10 VP
    [8, 15],  // 8 islands = 15 VP
    [9, 20],  // 9 islands = 20 VP
    [10, 30], // 10 islands = 30 VP
    [12, 40], // 12 islands = 40 VP
  ],
};

export const BOARD_18 = {
  name: '18-island',
  playerRange: [4, 5],
  gridWidth: 21,  // 0-20
  gridHeight: 16, // 0-15
  sorinCount: 12,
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
    // Define valid bridge connections between islands
    { id: 'S1-A', from: 'S1', to: 'A' },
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
    { id: 'I-L', from: 'I', to: 'L' },
    { id: 'I-M', from: 'I', to: 'M' },
    { id: 'J-M', from: 'J', to: 'M' },
    { id: 'J-N', from: 'J', to: 'N' },
    { id: 'K-O', from: 'K', to: 'O' },
    { id: 'L-O', from: 'L', to: 'O' },
    { id: 'L-P', from: 'L', to: 'P' },
    { id: 'M-P', from: 'M', to: 'P' },
    { id: 'M-N', from: 'M', to: 'N' },
    { id: 'N-S2', from: 'N', to: 'S2' },
    { id: 'O-P', from: 'O', to: 'P' },
    { id: 'P-S2', from: 'P', to: 'S2' },
  ],
  waterBonuses: [
    { x: 8, y: 0, type: '7VP', reward: 'vp', amount: 7 },
    { x: 4, y: 1, type: '5VP', reward: 'vp', amount: 5 },
    { x: 15, y: 1, type: '$2', reward: 'coins', amount: 2 },
    { x: 3, y: 2, type: '$2', reward: 'coins', amount: 2 },
    { x: 11, y: 2, type: 'W', reward: 'worker' },
    { x: 17, y: 3, type: '7VP', reward: 'vp', amount: 7 },
    { x: 9, y: 4, type: 'W', reward: 'worker' },
    { x: 13, y: 4, type: 'W', reward: 'worker' },
    { x: 14, y: 4, type: '$2', reward: 'coins', amount: 2 },
    { x: 0, y: 5, type: '7VP', reward: 'vp', amount: 7 },
    { x: 4, y: 5, type: '$2', reward: 'coins', amount: 2 },
    { x: 6, y: 5, type: 'PG', reward: 'privateGoal' },
    { x: 8, y: 5, type: 'W', reward: 'worker' },
    { x: 14, y: 5, type: 'PG', reward: 'privateGoal' },
    { x: 1, y: 7, type: 'PG', reward: 'privateGoal' },
    { x: 8, y: 7, type: '5VP', reward: 'vp', amount: 5 },
    { x: 11, y: 7, type: 'PG', reward: 'privateGoal' },
    { x: 18, y: 7, type: 'PG', reward: 'privateGoal' },
    { x: 3, y: 8, type: 'PG', reward: 'privateGoal' },
    { x: 8, y: 8, type: '$2', reward: 'coins', amount: 2 },
    { x: 15, y: 8, type: 'W', reward: 'worker' },
    { x: 20, y: 8, type: '5VP', reward: 'vp', amount: 5 },
    { x: 5, y: 9, type: 'W', reward: 'worker' },
    { x: 12, y: 9, type: 'W', reward: 'worker' },
    { x: 8, y: 10, type: 'PG', reward: 'privateGoal' },
    { x: 16, y: 10, type: 'PG', reward: 'privateGoal' },
    { x: 1, y: 11, type: '$2', reward: 'coins', amount: 2 },
    { x: 7, y: 11, type: '$2', reward: 'coins', amount: 2 },
    { x: 3, y: 12, type: '$2', reward: 'coins', amount: 2 },
    { x: 13, y: 12, type: '$2', reward: 'coins', amount: 2 },
    { x: 14, y: 12, type: 'PG', reward: 'privateGoal' },
    { x: 11, y: 13, type: '$2', reward: 'coins', amount: 2 },
    { x: 17, y: 13, type: '$2', reward: 'coins', amount: 2 },
    { x: 5, y: 14, type: '5VP', reward: 'vp', amount: 5 },
    { x: 16, y: 15, type: 'W', reward: 'worker' },
  ],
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
 * Island tile deck system - randomize and assign island sizes for each game
 */
export const ISLAND_TILES = {
  small: [
    { variant: 1, vp: 1, image: 'island_small_1.png' },
    { variant: 2, vp: 2, image: 'island_small_2.png' },
  ],
  medium: [
    { variant: 1, vp: 3, image: 'island_medium_1.png' },
    { variant: 2, vp: 4, image: 'island_medium_2.png' },
  ],
  large: [
    { variant: 1, vp: 5, image: 'island_large_1.png' },
    { variant: 2, vp: 6, image: 'island_large_2.png' },
  ],
};

export const ISLAND_TILE_DISTRIBUTION = {
  '12-island': {
    small1: 2,
    small2: 1,
    medium1: 3,
    medium2: 2,
    large1: 1,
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
 * Assign island tiles from the shuffled deck to each island position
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
      };
    } else {
      const tile = tileDecks[deckIndex];
      assignments[island.id] = {
        id: island.id,
        isStarter: false,
        size: tile.size,
        vp: tile.vp,
        image: tile.image,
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
