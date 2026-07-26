/**
 * Water reward tile definitions and systems
 * Different tile sizes for small/large maps to scale appropriately
 */

export const WATER_REWARD_TILES = {
  // All maps use the same artwork, scaled by board rendering system
  small: {
    W: { type: 'W', reward: 'worker', image: 'bonus_worker.png' },
    PG: { type: 'PG', reward: 'privateGoal', image: 'goal_private.png' },
    $2: { type: '$2', reward: 'coins', amount: 2, image: 'coin_2.png' },
    '5VP': { type: '5VP', reward: 'vp', amount: 5, image: 'vp_5.png' },
    '7VP': { type: '7VP', reward: 'vp', amount: 7, image: 'vp_7.png' },
  },

  // Same artwork as small - system scales tiles based on board size
  medium: {
    W: { type: 'W', reward: 'worker', image: 'bonus_worker.png' },
    PG: { type: 'PG', reward: 'privateGoal', image: 'goal_private.png' },
    $2: { type: '$2', reward: 'coins', amount: 2, image: 'coin_2.png' },
    '5VP': { type: '5VP', reward: 'vp', amount: 5, image: 'vp_5.png' },
    '7VP': { type: '7VP', reward: 'vp', amount: 7, image: 'vp_7.png' },
  },

  // Same artwork as small and medium - system scales tiles based on board size
  large: {
    W: { type: 'W', reward: 'worker', image: 'bonus_worker.png' },
    PG: { type: 'PG', reward: 'privateGoal', image: 'goal_private.png' },
    $2: { type: '$2', reward: 'coins', amount: 2, image: 'coin_2.png' },
    '5VP': { type: '5VP', reward: 'vp', amount: 5, image: 'vp_5.png' },
    '7VP': { type: '7VP', reward: 'vp', amount: 7, image: 'vp_7.png' },
  },
};

// Water bonuses extracted from Excel map layouts.
//
// Every x on BOTH boards is one less than the figure read off the Excel sheet:
// that sheet counts columns from 1, the grid from 0, so the imported set sat one
// column too far right on each map (Dean, 26 July 2026). On the large board the
// error was self-evident -- 11 of the 34 landed on island squares and one was
// off the board entirely. On this board the original set happened to fall on
// water throughout, so nothing flagged it; the correction is the same either way.
export const SMALL_MAP_WATER_BONUSES = [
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
  { x: 16, y: 10, type: '$2', reward: 'coins', amount: 2 },
  { x: 9, y: 11, type: '$2', reward: 'coins', amount: 2 },
  { x: 13, y: 11, type: 'W', reward: 'worker' },
  { x: 11, y: 12, type: '7VP', reward: 'vp', amount: 7 },
];

// Same one-column correction as the small map above.
export const LARGE_MAP_WATER_BONUSES = [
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
];

/**
 * Redistribute the rewards across the SAME set of water cells (setup option).
 *
 * Positions never move: every x/y in the returned list is one the printed board
 * already uses, so the map still looks like the map and the bridge geometry is
 * untouched. Only WHICH reward sits on each cell changes, and because it is a
 * permutation the mix is exactly the printed one -- the same count of every
 * reward type, no more 7VP tiles than the board is supposed to carry.
 *
 * The payload is spread rather than rebuilt field by field so a reward without
 * an `amount` (W, PG) does not gain an `amount: undefined` key: game state is
 * snapshotted by JSON round-tripping for undo, which silently drops undefined.
 *
 * rng: optional function returning 0..1 (seedable in tests).
 */
export function randomiseWaterRewards(bonuses, rng = Math.random) {
  const payloads = bonuses.map(({ x, y, ...reward }) => reward);

  // Fisher-Yates on the payloads only
  for (let i = payloads.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [payloads[i], payloads[j]] = [payloads[j], payloads[i]];
  }

  return bonuses.map((bonus, i) => ({ x: bonus.x, y: bonus.y, ...payloads[i] }));
}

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
