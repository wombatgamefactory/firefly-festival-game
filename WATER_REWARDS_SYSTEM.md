# Water Rewards System

## Overview

The Water Rewards System is a comprehensive, programmatically-driven system for managing and rendering water reward bonuses on Firefly Festival game boards. All water rewards are extracted from the Excel map layouts and rendered as visual tiles on the game board with appropriate sizing for small and large maps.

## Components

### 1. Data Extraction (`extract_water_bonuses.py`)

Automatically extracts water bonus positions and types from the Excel file (`map layout v1.xlsx`):

- **Source**: Two sheets in the Excel file:
  - `small_map`: 12-island board layout with water bonuses
  - `large_map`: 18-island board layout with water bonuses

- **Water Bonus Types**:
  - `W`: Worker reward
  - `PG`: Private Goal card reward
  - `$2`: 2 coins reward
  - `5VP`: 5 victory points reward
  - `7VP`: 7 victory points reward

**Usage**:
```bash
python3 extract_water_bonuses.py
```

Output is in JavaScript format, ready to be copied into `water-bonuses.js`.

### 2. Water Bonuses Definition (`src/engine/water-bonuses.js`)

Centralized definition system for water reward tiles with multiple size variants.

**Key Exports**:

- `WATER_REWARD_TILES`: Object containing tile definitions for three size categories:
  - `small`: For 12-island board (small map)
  - `medium`: Currently unused, reserved for future map variants
  - `large`: For 18-island board (large map)

- `SMALL_MAP_WATER_BONUSES`: Array of 27 water bonus locations extracted from Excel
- `LARGE_MAP_WATER_BONUSES`: Array of 34 water bonus locations extracted from Excel

**Helper Functions**:

```javascript
// Get water bonuses for a specific board
getWaterBonusesForBoard(boardName) // Returns array of bonuses

// Determine tile size category for a board
getTileSizeForBoard(boardName) // Returns 'small', 'medium', or 'large'

// Get specific tile definition
getWaterRewardTile(boardName, rewardType) // Returns tile object with image path
```

### 3. Board Integration (`src/engine/boards.js`)

Water bonuses are now directly imported and used in board definitions:

```javascript
import { SMALL_MAP_WATER_BONUSES, LARGE_MAP_WATER_BONUSES } from './water-bonuses.js';

export const BOARD_12 = {
  // ...
  waterBonuses: SMALL_MAP_WATER_BONUSES,
};

export const BOARD_18 = {
  // ...
  waterBonuses: LARGE_MAP_WATER_BONUSES,
};
```

### 4. Visual Rendering (`src/ui/board-render.js`)

Water rewards are rendered as individual tiles on the game board:

- Each water reward tile occupies exactly **1 grid cell**
- Tile images are sized appropriately for the map:
  - Small map (12-island): 64×64px tiles
  - Large map (18-island): 128×128px tiles
- Tiles are rendered with `z-index: 0`, appearing behind islands (`z-index: 1`)
- Uses `pixel-perfect` image rendering for crisp visuals

**Rendering Logic**:
```javascript
for (const waterBonus of board.waterBonuses) {
  const tile = getWaterRewardTile(board.name, waterBonus.type);
  // Render tile image at grid position
}
```

### 5. Tile Image Generation (`generate_water_reward_tiles.py`)

Generates placeholder water reward tile images:

**Generated Files** (15 total):
- `water_reward_w_[small|medium|large].png` - Worker tiles
- `water_reward_pg_[small|medium|large].png` - Private Goal tiles
- `water_reward_coins2_[small|medium|large].png` - Coin tiles
- `water_reward_5vp_[small|medium|large].png` - 5VP tiles
- `water_reward_7vp_[small|medium|large].png` - 7VP tiles

**Usage**:
```bash
python3 generate_water_reward_tiles.py
```

The generated images are **placeholders** with basic styling. Replace them with actual artwork as needed.

## Adding New Water Rewards

### 1. Update Excel Map Layout
Add water bonuses directly in the `map layout v1.xlsx` file using codes: `W`, `PG`, `$2`, `5VP`, `7VP`.

### 2. Extract from Excel
```bash
python3 extract_water_bonuses.py
```

### 3. Update `water-bonuses.js`
Copy the generated output into the appropriate constant arrays:
- `SMALL_MAP_WATER_BONUSES` for 12-island changes
- `LARGE_MAP_WATER_BONUSES` for 18-island changes

### 4. Create Artwork (Optional)
If adding new reward types, add entries to `REWARD_TYPES` in `generate_water_reward_tiles.py` and regenerate:
```bash
python3 generate_water_reward_tiles.py
```

## File Structure

```
firefly-festival-game/
├── src/
│   ├── engine/
│   │   ├── boards.js (uses water bonuses)
│   │   └── water-bonuses.js (definitions + data)
│   └── ui/
│       └── board-render.js (renders water tiles)
├── images/
│   ├── water_reward_w_small.png
│   ├── water_reward_w_medium.png
│   ├── water_reward_w_large.png
│   ├── water_reward_pg_*.png
│   ├── water_reward_coins2_*.png
│   ├── water_reward_5vp_*.png
│   └── water_reward_7vp_*.png
├── extract_water_bonuses.py (Excel → JavaScript)
└── generate_water_reward_tiles.py (Generate placeholder images)
```

## Map-Specific Tile Sizing

The system automatically scales water reward tiles based on the board:

| Aspect | 12-Island (Small) | 18-Island (Large) |
|--------|-------------------|-------------------|
| Grid Dimensions | 16×12 cells | 21×16 cells |
| Tile Size | 64×64px | 128×128px |
| Tile Category | `small` | `large` |
| Water Bonuses | 27 total | 34 total |

## Important Notes

1. **Coordinate System**: Water bonuses use grid coordinates (0,0) at top-left
2. **Cell Occupancy**: Each water bonus occupies exactly 1 grid cell (1×1)
3. **Rendering Order**: Water tiles (z-index: 0) are behind islands (z-index: 1)
4. **Placeholder Images**: Generated images are functional but should be replaced with proper artwork
5. **No Manual Updates**: All water bonus positions come from Excel; don't hardcode them

## Future Enhancements

- [ ] Add interactive tooltips showing reward details on hover
- [ ] Implement water bonus claiming/collection mechanics
- [ ] Add animations when rewards are collected
- [ ] Support for custom reward types (e.g., special abilities)
- [ ] Create high-quality artwork for all tile variants
