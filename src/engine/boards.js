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
  //
  // BAL-8: ONE starter island on the small board, drawn at random each game (see
  // chooseStarterIslands). The `S1`/`S2` ids are now just labels like any other
  // -- either can be an ordinary scoring island, and any island can be the
  // start. Board art should use neutral letters.
  starterCount: 1,
  islands: [
    // Grid positions (top-left corner of 3×3 block)
    { id: 'S1', x: 0, y: 0 },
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
    { id: 'S2', x: 15, y: 11 },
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
    //
    // 1 August 2026 — the reverse audit finally got written, and found four
    // more of exactly that shape on this board. Every one is now listed, and
    // MAP1/MAP2 in tests/rules-audit.mjs run BOTH directions over both boards
    // so the pair can never drift apart again. §5.1 knows nothing about a
    // connection list: a straight run of open water between two islands is a
    // bridge, so if the geometry allows it the data must list it.
    //   A-G  5 cells along row 7, threading under D  (Dean's bug report,
    //        firefly-bug-2026-08-01-1035 — the report that started this)
    //   C-E  8 cells down column 7
    //   D-I  6 cells along row 4
    //   E-G  3 cells down column 8
    // A-G and C-E also carried the only route to three water rewards, which
    // until now no bridge on this board could ever reach: (4,7), (7,3), (7,8).
    { id: 'S1-A', from: 'S1', to: 'A' },
    { id: 'S1-C', from: 'S1', to: 'C' },
    { id: 'A-B', from: 'A', to: 'B' },
    { id: 'A-D', from: 'A', to: 'D' },
    { id: 'A-G', from: 'A', to: 'G' },
    { id: 'B-E', from: 'B', to: 'E' },
    { id: 'B-H', from: 'B', to: 'H' },
    { id: 'C-D', from: 'C', to: 'D' },
    { id: 'C-E', from: 'C', to: 'E' },
    { id: 'C-F', from: 'C', to: 'F' },
    { id: 'D-E', from: 'D', to: 'E' },
    { id: 'D-G', from: 'D', to: 'G' },
    { id: 'D-I', from: 'D', to: 'I' },
    { id: 'E-G', from: 'E', to: 'G' },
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
  // BAL-20 (Dean, 26 July 2026): REVERTED to the ladder printed on the board.
  //
  // BAL-2 raised the floor to 6 and BAL-5 rescaled the rungs, both measured
  // against the LONGEST SIMPLE PATH. BAL-15 then changed what the number means —
  // it is now the largest connected GROUP, which is roughly two islands larger
  // for the same network — and the ladder never moved to match. Re-measured
  // against the group rule over 1,390 two-player and 885 three-player games, the
  // printed original turns out to be the better-calibrated table of the two, so
  // there is nothing to redesign: put it back.
  //
  // Share of players reaching at least each rung (2p / 3p):
  //   4 islands  99% / 96%      9 islands  72% / 47%
  //   6 islands  94% / 83%     10 islands  50% / 31%
  //   8 islands  83% / 64%     12 islands  12% /  3%
  chainBonusTable: [
    [4, 5],   // 4 islands  = 5 VP
    [6, 10],  // 6 islands  = 10 VP
    [8, 15],  // 8 islands  = 15 VP
    [9, 20],  // 9 islands  = 20 VP
    [10, 30], // 10 islands = 30 VP
    [12, 40], // 12 islands = 40 VP (every island on this board)
  ],
};

export const BOARD_18 = {
  name: '18-island',
  playerRange: [4, 6],
  gridWidth: 21,  // 0-20
  gridHeight: 16, // 0-15
  // NOTE: no `sorinCount` here -- the supply is per player count (§3.13),
  // see SORIN_BY_PLAYER_COUNT in rules.js.
  //
  // BAL-8: TWO starter islands on the big board (against one on the small one),
  // both drawn at random each game. Four-plus players on one starter concentrates
  // everyone in one place and hands the first player the pick of the whole
  // neighbourhood -- measured, seat 1 jumped to 43% of wins. Two starters spread
  // the opening out again.
  starterCount: 2,
  islands: [
    // Grid positions (top-left corner of 3×3 block)
    { id: 'S1', x: 0, y: 0 },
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
    { id: 'S2', x: 18, y: 13 },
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
    //
    // 1 August 2026: the reverse audit (see the note on BOARD_12) found SIXTEEN
    // pairs here with a clear straight lane that the list never carried — half
    // again as many as it listed. All sixteen are now listed, marked ⊕ below.
    // §5.1 has no concept of a connection list, so the rule was always that a
    // straight run of open water is a bridge; this list was simply incomplete.
    // MAP1/MAP2 in tests/rules-audit.mjs now check both directions.
    //
    // This is a real change to how open this map plays — H alone goes from two
    // listed neighbours to five — so the chain-bonus ladder above and the §5.4
    // bridge-count requirement were both calibrated against the OLD, sparser
    // network and want re-measuring at 4-6 players. See balance-changes.md.
    { id: 'S1-A', from: 'S1', to: 'A' },
    { id: 'S1-B', from: 'S1', to: 'B' },
    { id: 'S1-D', from: 'S1', to: 'D' },
    { id: 'S1-G', from: 'S1', to: 'G' },
    { id: 'A-B', from: 'A', to: 'B' },
    { id: 'A-D', from: 'A', to: 'D' },
    { id: 'A-E', from: 'A', to: 'E' },
    { id: 'A-H', from: 'A', to: 'H' },      // ⊕ 6 cells along row 5
    { id: 'B-C', from: 'B', to: 'C' },
    { id: 'B-E', from: 'B', to: 'E' },
    { id: 'B-F', from: 'B', to: 'F' },
    { id: 'B-I', from: 'B', to: 'I' },      // ⊕ 6 cells along row 9
    { id: 'C-F', from: 'C', to: 'F' },
    { id: 'C-J', from: 'C', to: 'J' },
    { id: 'D-E', from: 'D', to: 'E' },
    { id: 'D-G', from: 'D', to: 'G' },      // ⊕ 3 cells along row 2
    { id: 'D-H', from: 'D', to: 'H' },
    { id: 'D-J', from: 'D', to: 'J' },      // ⊕ 7 cells down column 8
    { id: 'E-F', from: 'E', to: 'F' },
    { id: 'E-H', from: 'E', to: 'H' },
    { id: 'E-I', from: 'E', to: 'I' },
    { id: 'E-L', from: 'E', to: 'L' },      // ⊕ 6 cells along row 7
    { id: 'F-I', from: 'F', to: 'I' },
    { id: 'F-J', from: 'F', to: 'J' },
    { id: 'F-M', from: 'F', to: 'M' },      // ⊕ 6 cells along row 11
    { id: 'G-H', from: 'G', to: 'H' },
    { id: 'G-K', from: 'G', to: 'K' },
    { id: 'G-L', from: 'G', to: 'L' },      // ⊕ 2 cells down column 14
    { id: 'G-M', from: 'G', to: 'M' },      // ⊕ 6 cells down column 13
    { id: 'H-I', from: 'H', to: 'I' },      // ⊕ 1 cell, two lanes (row 7, cols 10/11)
    { id: 'H-L', from: 'H', to: 'L' },
    { id: 'H-N', from: 'H', to: 'N' },      // ⊕ 6 cells down column 12
    { id: 'H-O', from: 'H', to: 'O' },      // ⊕ 5 cells along row 4
    { id: 'I-J', from: 'I', to: 'J' },      // ⊕ 1 cell, two lanes (row 11, cols 9/10)
    { id: 'I-M', from: 'I', to: 'M' },
    { id: 'J-N', from: 'J', to: 'N' },
    { id: 'K-L', from: 'K', to: 'L' },      // ⊕ 2 cells down column 16
    { id: 'K-O', from: 'K', to: 'O' },
    { id: 'K-P', from: 'K', to: 'P' },      // ⊕ 6 cells down column 17
    { id: 'L-M', from: 'L', to: 'M' },      // ⊕ 1 cell, two lanes (row 8, cols 14/15)
    { id: 'L-O', from: 'L', to: 'O' },
    { id: 'M-P', from: 'M', to: 'P' },
    { id: 'M-N', from: 'M', to: 'N' },
    { id: 'N-S2', from: 'N', to: 'S2' },
    { id: 'O-P', from: 'O', to: 'P' },
    { id: 'O-S2', from: 'O', to: 'S2' },    // ⊕ 6 cells down column 20
    { id: 'P-S2', from: 'P', to: 'S2' },
  ],
  waterBonuses: LARGE_MAP_WATER_BONUSES,
  // BAL-20 (Dean, 26 July 2026): REVERTED to the ladder printed on the board,
  // for the same reason as the 12-island table above — and this map needed it
  // more. BAL-5 stretched the top rung to 18, meaning a bridge network touching
  // EVERY island; across 792 four-player games that happened zero times, and the
  // 16 rung zero times, and the 14 rung once in a hundred. Three of seven rungs
  // paid nobody.
  //
  // The printed original tops out at 14, which lands where a top rung should:
  // rare, not impossible. Share of 4-player players reaching at least each rung:
  //   4 islands  96%     10 islands  24%
  //   6 islands  75%     12 islands   8%
  //   8 islands  48%     14 islands   1%
  //
  // Note the top rung reads "14" and not "14 or more" — getChainBonus() takes the
  // HIGHEST threshold the group reaches, so a group of 15 or 18 scores the 14-rung
  // 40 VP anyway. The "+" on the printed board is descriptive, not a seventh rung.
  //
  // ---------------------------------------------------------------------------
  // BAL-26 (1 August 2026): the THRESHOLD column moves to 6/8/10/11/12/14. The
  // VP column above is untouched, and so is the top rung.
  //
  // BAL-25 added sixteen connections to this map, and a denser network makes
  // longer island groups: the mean group went 7.98 → 9.50 at 4 players, which
  // slid every player about two rungs up a ladder BAL-20 had calibrated against
  // the sparse network. The bottom rung became a 100% participation prize and
  // the 12-rung went from a 3% payout to 23%. Nothing about the ladder was
  // wrong — the board underneath it moved.
  //
  // 6/8/10/11/12/14 is exactly the 12-island ladder above (4/6/8/9/10/12) shifted
  // by two, same 2-2-1-1-2 gradient, which is the relationship you would want
  // between a 12-island map and an 18-island one anyway.
  //
  // Measured, 150 games per arm, same engine and bots the same day. Share of
  // players reaching at least each rung, and the group VP a player takes home:
  //                          6    8   10   11   12   14      group VP
  //   4 players            93%  75%  47%  31%  22%   4%        14.8
  //   5 players            87%  61%  30%  18%   8%   1%        10.7
  // For scale: the live 4/6/8/10/12/14 ladder on this same map paid 18.3 at 4
  // players, and the pre-BAL-25 map paid 13.9 — so this lands back where BAL-20
  // put it. Every rung pays somebody at BOTH player counts, which `taper`
  // (6/8/10/11/13/15) did not: it left the top rung at 0% of 5-player games,
  // the exact "rungs that pay nobody" fault BAL-20 existed to fix.
  //
  // 6 players is still NOT validated — see balance-changes.md.
  chainBonusTable: [
    [6, 5],    // 6 islands  = 5 VP
    [8, 10],   // 8 islands  = 10 VP
    [10, 15],  // 10 islands = 15 VP
    [11, 20],  // 11 islands = 20 VP
    [12, 30],  // 12 islands = 30 VP
    [14, 40],  // 14 islands = 40 VP, and so is anything above it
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
// BAL-4 / BAL-4a (Dean, 26 July 2026): the printed VP is now flat per SIZE —
// Small 1, Medium 2, Large 4 — where it used to run 1/2, 3/4, 5/6 across the
// two variants. Both variants of a size score identically now; the variant is
// carried entirely by the pagoda `reward`, which is unchanged. Keep these in
// step with ISLAND_SIZES.vpPerPiece in rules.js: festival scoring reads the
// TILE's `vp`, so a mismatch would silently pay the wrong rate.
export const ISLAND_TILES = {
  small: [
    { variant: 1, vp: 1, image: 'island_small_1.png',  reward: { type: 'coins',       amount: 1 } },
    { variant: 2, vp: 1, image: 'island_small_2.png',  reward: { type: 'coins',       amount: 2 } },
  ],
  medium: [
    { variant: 1, vp: 2, image: 'island_medium_1.png', reward: { type: 'recruit',     amount: 2 } },
    { variant: 2, vp: 2, image: 'island_medium_2.png', reward: { type: 'privateGoal', amount: 1 } },
  ],
  large: [
    { variant: 1, vp: 4, image: 'island_large_1.png',  reward: { type: 'coins',       amount: 3 } },
    { variant: 2, vp: 4, image: 'island_large_2.png',  reward: { type: 'coins',       amount: 4 } },
  ],
};

/**
 * How many of each tile variant go into the deck, per board (§3.2).
 * The size totals are what the rulebook fixes; the split between the two
 * variants of a size is ours to choose within those totals.
 *
 *   12-island (2-3 players): Small 5 / Medium 3 / Large 3   (BAL-8 -- was 4/3/3)
 *   18-island (4-6 players): Small 6 / Medium 6 / Large 4
 *
 * The deck must supply exactly one tile per NON-STARTER island, so the totals
 * are (island count - starterCount). BAL-8 cut the small board from two starters
 * to one, which freed a position: it takes the extra Small tile below. The big
 * board still has two starters and 16 tiles, so it is unchanged.
 */
export const ISLAND_TILE_DISTRIBUTION = {
  '12-island': {
    small1: 3,   // BAL-8: was 2 -- the island freed by dropping to one starter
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

/**
 * Draw this board's starter islands at random (BAL-8).
 *
 * Starters used to be two fixed corners, S1 and S2, printed on the board. They
 * are now drawn from the same pool as every other island, exactly the way the
 * island TILES already are — the small board takes one, the big board two.
 *
 * Why: with two fixed corner starters, both shared by every player, nobody ever
 * chose between them — players simply worked whichever was nearer, so the second
 * starter was a readability tax rather than a decision, and two of twelve
 * islands could never score (a starter takes neither pagodas nor festivals).
 * Drawing the start instead makes the opening a different puzzle every game on a
 * board whose geometry is otherwise fixed. Measured across 200 games, game
 * length was identical (50 turns) whether the drawn starter was a 2-connection
 * corner or a 5-connection hub, so this adds variety without adding swing.
 *
 * Returns a COPY of the board config. BOARD_12/BOARD_18 are module-level
 * constants shared by every game in the tab, so flagging islands in place would
 * leak into the next game — the same hazard randomiseWaterRewards() guards
 * against.
 */
export function chooseStarterIslands(board, rng = Math.random) {
  const count = typeof board.starterCount === 'number' ? board.starterCount : 2;

  // Fisher-Yates over a copy of the indices, then take the first `count`.
  const indices = board.islands.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const chosen = new Set(indices.slice(0, Math.min(count, indices.length)));

  return {
    ...board,
    islands: board.islands.map((island, i) => ({ ...island, isStarter: chosen.has(i) })),
  };
}

export function getStarterIslands(board) {
  return board.islands.filter(i => i.isStarter);
}
