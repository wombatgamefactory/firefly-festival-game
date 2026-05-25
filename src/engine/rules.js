/**
 * Game rules, constants, and card definitions
 */

// Player colors
export const PLAYER_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];

// Starting resources (from user input)
export const STARTING_RESOURCES = {
  coins: 5,
  fish: 3,
  workerOnBoard: 4,     // 2 on each starter island (one per starter)
  workersInSupply: 8,   // remaining workers in personal supply (12 total)
  pagodaFloors: 20,     // in personal supply
  bridgeTokens: 20,     // in personal supply
};

// Board selection by player count
export const BOARD_FOR_PLAYER_COUNT = {
  2: '12-island',
  3: '12-island',
  4: '18-island',
  5: '18-island',
  6: '18-island',
};

// AI difficulty levels
export const AI_DIFFICULTIES = {
  EASY: 'easy',      // Random moves
  HARD: 'hard',      // Heuristic evaluation
};

// Game phases
export const GAME_PHASES = {
  SETUP: 'setup',
  ACTION: 'action',
  END: 'end',
};

// Main actions
export const MAIN_ACTIONS = {
  BUILD_BRIDGE: 'bridge',
  BUILD_PAGODA: 'pagoda',
  HOLD_FESTIVAL: 'festival',
  MOVE_3: 'move3',
};

// Side actions
export const SIDE_ACTIONS = {
  COMPLETE_GOAL: 'goal',
  LUCKY_FISH: 'fish',
};

// Island sizes and their base VP per piece
export const ISLAND_SIZES = {
  small: { vpPerPiece: 1, workerCap: 4 },
  medium: { vpPerPiece: 3, workerCap: 5 },
  large: { vpPerPiece: 5, workerCap: 6 },
};

// Reward tiles for public goals
export const REWARD_TILES = {
  MOVE_3: 'move3',           // Gain extra move action
  RECRUIT_2: 'recruit2',     // Recruit 2 workers
  GAIN_3_COINS: 'coins3',    // Gain 3 coins
  FREE_PAGODA: 'pagoda1',    // Place 1 free pagoda floor
};

// Lucky Fish costs (escalating)
export const LUCKY_FISH_COSTS = [3, 5, 7];

// Crow mechanics
export const CROW = {
  firstTimePenalty: 4,     // -4 VP when first taking the crow
  returnCost: 12,          // 12 coins to return to board
  endGamePenalty: 8,       // -8 VP if holding at game end
  takeBonus1: 'recruit2',  // Recruit 2 workers
  takeBonus2: 'coins3',    // Or gain 3 coins
};

// Festival scoring
export const FESTIVAL = {
  fireflyBonusPerWorker: 2,  // 2 VP per adjacent worker
};

// Longest chain bonus
export const LONGEST_CHAIN_BONUS = 15;

// Public Goal Cards (8 categories × 6 difficulty levels)
// Placeholder definitions - user will provide actual conditions via CSV
export const PUBLIC_GOAL_STACKS = [
  {
    type: 'architect',
    rewardTile: REWARD_TILES.RECRUIT_2,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Architect 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Architect 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Architect 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Architect 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Architect 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Architect 6]', vp: 13 },
    ],
  },
  {
    type: 'chains',
    rewardTile: REWARD_TILES.MOVE_3,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Chains 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Chains 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Chains 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Chains 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Chains 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Chains 6]', vp: 13 },
    ],
  },
  {
    type: 'coins',
    rewardTile: REWARD_TILES.GAIN_3_COINS,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Coins 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Coins 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Coins 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Coins 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Coins 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Coins 6]', vp: 13 },
    ],
  },
  {
    type: 'diversity',
    rewardTile: REWARD_TILES.FREE_PAGODA,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Diversity 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Diversity 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Diversity 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Diversity 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Diversity 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Diversity 6]', vp: 13 },
    ],
  },
  {
    type: 'empire',
    rewardTile: REWARD_TILES.RECRUIT_2,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Empire 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Empire 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Empire 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Empire 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Empire 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Empire 6]', vp: 13 },
    ],
  },
  {
    type: 'infrastructure',
    rewardTile: REWARD_TILES.MOVE_3,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Infrastructure 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Infrastructure 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Infrastructure 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Infrastructure 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Infrastructure 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Infrastructure 6]', vp: 13 },
    ],
  },
  {
    type: 'merchant',
    rewardTile: REWARD_TILES.GAIN_3_COINS,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Merchant 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Merchant 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Merchant 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Merchant 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Merchant 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Merchant 6]', vp: 13 },
    ],
  },
  {
    type: 'tower',
    rewardTile: REWARD_TILES.FREE_PAGODA,
    cards: [
      { difficulty: 1, condition: '[Placeholder: Tower 1]', vp: 3 },
      { difficulty: 2, condition: '[Placeholder: Tower 2]', vp: 5 },
      { difficulty: 3, condition: '[Placeholder: Tower 3]', vp: 7 },
      { difficulty: 4, condition: '[Placeholder: Tower 4]', vp: 9 },
      { difficulty: 5, condition: '[Placeholder: Tower 5]', vp: 11 },
      { difficulty: 6, condition: '[Placeholder: Tower 6]', vp: 13 },
    ],
  },
];

// Private Goal Cards (placeholder)
export const PRIVATE_GOALS = [
  { id: 1, condition: '[Placeholder Private Goal 1]', vp: 5 },
  { id: 2, condition: '[Placeholder Private Goal 2]', vp: 5 },
  { id: 3, condition: '[Placeholder Private Goal 3]', vp: 5 },
  { id: 4, condition: '[Placeholder Private Goal 4]', vp: 5 },
  // More can be added as needed
];

// Initialize public goal stacks (clone and shuffle if needed)
export function createPublicGoalStacks() {
  return PUBLIC_GOAL_STACKS.map(stack => ({
    type: stack.type,
    rewardTile: stack.rewardTile,
    cards: [...stack.cards],  // Clone array
    completed: [],            // Cards completed in this game
  }));
}

export function dealPrivateGoals(playerCount) {
  // Deal 2 private goals to each player
  const goals = [];
  const goalsPerPlayer = 2;
  const totalNeeded = playerCount * goalsPerPlayer;

  // Simple shuffle and deal (in real implementation, should be proper shuffle)
  const shuffled = [...PRIVATE_GOALS].sort(() => Math.random() - 0.5);

  return {
    playerGoals: Array.from({ length: playerCount }, (_, i) =>
      shuffled.slice(i * goalsPerPlayer, (i + 1) * goalsPerPlayer)
    ),
    remaining: shuffled.slice(totalNeeded),
  };
}
