/**
 * Water reward tile definitions and systems
 * Different tile sizes for small/large maps to scale appropriately
 */

export const WATER_REWARD_TILES = {
  // All maps use the same artwork, scaled by board rendering system
  small: {
    W: { type: 'W', reward: 'worker', image: 'worker.png' },
    PG: { type: 'PG', reward: 'privateGoal', image: 'goal_private.png' },
    $2: { type: '$2', reward: 'coins', amount: 2, image: 'coin_2.png' },
    '5VP': { type: '5VP', reward: 'vp', amount: 5, image: 'vp_5.png' },
    '7VP': { type: '7VP', reward: 'vp', amount: 7, image: 'vp_7.png' },
  },

  // Same artwork as small - system scales tiles based on board size
  medium: {
    W: { type: 'W', reward: 'worker', image: 'worker.png' },
    PG: { type: 'PG', reward: 'privateGoal', image: 'goal_private.png' },
    $2: { type: '$2', reward: 'coins', amount: 2, image: 'coin_2.png' },
    '5VP': { type: '5VP', reward: 'vp', amount: 5, image: 'vp_5.png' },
    '7VP': { type: '7VP', reward: 'vp', amount: 7, image: 'vp_7.png' },
  },

  // Same artwork as small and medium - system scales tiles based on board size
  large: {
    W: { type: 'W', reward: 'worker', image: 'worker.png' },
    PG: { type: 'PG', reward: 'privateGoal', image: 'goal_private.png' },
    $2: { type: '$2', reward: 'coins', amount: 2, image: 'coin_2.png' },
    '5VP': { type: '5VP', reward: 'vp', amount: 5, image: 'vp_5.png' },
    '7VP': { type: '7VP', reward: 'vp', amount: 7, image: 'vp_7.png' },
  },
};

// Water bonuses extracted from Excel map layouts
export const SMALL_MAP_WATER_BONUSES = [
  { x: 4, y: 0, type: 'W', reward: 'worker' },
  { x: 4, y: 1, type: 'PG', reward: 'privateGoal' },
  { x: 9, y: 1, type: '$2', reward: 'coins', amount: 2 },
  { x: 13, y: 2, type: '$2', reward: 'coins', amount: 2 },
  { x: 1, y: 3, type: '$2', reward: 'coins', amount: 2 },
  { x: 6, y: 3, type: 'W', reward: 'worker' },
  { x: 8, y: 3, type: 'W', reward: 'worker' },
  { x: 3, y: 4, type: '5VP', reward: 'vp', amount: 5 },
  { x: 11, y: 4, type: 'W', reward: 'worker' },
  { x: 8, y: 5, type: 'PG', reward: 'privateGoal' },
  { x: 15, y: 5, type: '$2', reward: 'coins', amount: 2 },
  { x: 16, y: 5, type: 'PG', reward: 'privateGoal' },
  { x: 12, y: 6, type: 'W', reward: 'worker' },
  { x: 5, y: 7, type: '$2', reward: 'coins', amount: 2 },
  { x: 7, y: 7, type: '7VP', reward: 'vp', amount: 7 },
  { x: 2, y: 8, type: 'W', reward: 'worker' },
  { x: 8, y: 8, type: '5VP', reward: 'vp', amount: 5 },
  { x: 11, y: 8, type: '$2', reward: 'coins', amount: 2 },
  { x: 12, y: 8, type: 'W', reward: 'worker' },
  { x: 9, y: 9, type: '5VP', reward: 'vp', amount: 5 },
  { x: 16, y: 9, type: 'PG', reward: 'privateGoal' },
  { x: 5, y: 10, type: '$2', reward: 'coins', amount: 2 },
  { x: 7, y: 10, type: 'PG', reward: 'privateGoal' },
  { x: 17, y: 10, type: '$2', reward: 'coins', amount: 2 },
  { x: 10, y: 11, type: '$2', reward: 'coins', amount: 2 },
  { x: 14, y: 11, type: 'W', reward: 'worker' },
  { x: 12, y: 12, type: '7VP', reward: 'vp', amount: 7 },
];

export const LARGE_MAP_WATER_BONUSES = [
  { x: 9, y: 0, type: '7VP', reward: 'vp', amount: 7 },
  { x: 5, y: 1, type: '5VP', reward: 'vp', amount: 5 },
  { x: 16, y: 1, type: '$2', reward: 'coins', amount: 2 },
  { x: 4, y: 2, type: '$2', reward: 'coins', amount: 2 },
  { x: 12, y: 2, type: 'W', reward: 'worker' },
  { x: 18, y: 3, type: '7VP', reward: 'vp', amount: 7 },
  { x: 10, y: 4, type: 'W', reward: 'worker' },
  { x: 14, y: 4, type: 'W', reward: 'worker' },
  { x: 15, y: 4, type: '$2', reward: 'coins', amount: 2 },
  { x: 1, y: 5, type: '7VP', reward: 'vp', amount: 7 },
  { x: 5, y: 5, type: '$2', reward: 'coins', amount: 2 },
  { x: 7, y: 5, type: 'PG', reward: 'privateGoal' },
  { x: 9, y: 5, type: 'W', reward: 'worker' },
  { x: 2, y: 7, type: 'PG', reward: 'privateGoal' },
  { x: 9, y: 7, type: '5VP', reward: 'vp', amount: 5 },
  { x: 12, y: 7, type: 'PG', reward: 'privateGoal' },
  { x: 19, y: 7, type: 'PG', reward: 'privateGoal' },
  { x: 4, y: 8, type: 'PG', reward: 'privateGoal' },
  { x: 9, y: 8, type: '$2', reward: 'coins', amount: 2 },
  { x: 16, y: 8, type: 'W', reward: 'worker' },
  { x: 21, y: 8, type: '5VP', reward: 'vp', amount: 5 },
  { x: 6, y: 9, type: 'W', reward: 'worker' },
  { x: 13, y: 9, type: 'W', reward: 'worker' },
  { x: 9, y: 10, type: 'PG', reward: 'privateGoal' },
  { x: 17, y: 10, type: 'PG', reward: 'privateGoal' },
  { x: 2, y: 11, type: '$2', reward: 'coins', amount: 2 },
  { x: 8, y: 11, type: '$2', reward: 'coins', amount: 2 },
  { x: 4, y: 12, type: '$2', reward: 'coins', amount: 2 },
  { x: 14, y: 12, type: '$2', reward: 'coins', amount: 2 },
  { x: 15, y: 12, type: 'PG', reward: 'privateGoal' },
  { x: 12, y: 13, type: '$2', reward: 'coins', amount: 2 },
  { x: 18, y: 13, type: '$2', reward: 'coins', amount: 2 },
  { x: 6, y: 14, type: '5VP', reward: 'vp', amount: 5 },
  { x: 17, y: 15, type: 'W', reward: 'worker' },
];

/**
 * Get the appropriate water bonus tiles for a board
 */
export function getWaterBonusesForBoard(boardName) {
  if (boardName === '12-island') {
    return SMALL_MAP_WATER_BONUSES;
  } else if (boardName === '18-island') {
    return LARGE_MAP_WATER_BONUSES;
  }
  return [];
}

/**
 * Get the tile size category for a board
 * Small maps use small tiles, large maps use large tiles
 */
export function getTileSizeForBoard(boardName) {
  if (boardName === '12-island') {
    return 'small';
  } else if (boardName === '18-island') {
    return 'large';
  }
  return 'medium';
}

/**
 * Get water reward tile definition by board and type
 */
export function getWaterRewardTile(boardName, rewardType) {
  const tileSize = getTileSizeForBoard(boardName);
  return WATER_REWARD_TILES[tileSize]?.[rewardType];
}
