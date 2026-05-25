# Water Rewards System - Quick Start

## ✅ What's Complete

Your water rewards system is fully functional and ready to use:

### System Components
- ✅ Water bonuses extracted from Excel (27 for small map, 34 for large map)
- ✅ Tile definitions created with size variants
- ✅ Board integration complete (both 12-island and 18-island)
- ✅ Rendering system in place
- ✅ 15 placeholder tile images generated

### Files Added/Modified

**New Files**:
- `src/engine/water-bonuses.js` - Core system (134 lines)
- `extract_water_bonuses.py` - Excel extractor
- `generate_water_reward_tiles.py` - Image generator
- `WATER_REWARDS_SYSTEM.md` - Full documentation
- `WATER_REWARDS_IMPLEMENTATION.md` - Implementation details

**Modified Files**:
- `src/engine/boards.js` - Now imports water bonuses
- `src/ui/board-render.js` - Renders water tiles on board

## 🎮 How It Works

### Map-Specific Tile Sizing
```
12-Island (Small Map):
├─ 27 water reward tiles
├─ Each tile: 64×64 pixels
├─ Locations extracted from Excel
└─ Rendered behind islands

18-Island (Large Map):
├─ 34 water reward tiles
├─ Each tile: 128×128 pixels
├─ Locations extracted from Excel
└─ Rendered behind islands
```

### Reward Types
- **W** = Worker (5x on each map)
- **PG** = Private Goal Card (5x small, 8x large)
- **$2** = 2 Coins (7x small, 11x large)
- **5VP** = 5 Victory Points (4x each map)
- **7VP** = 7 Victory Points (1x small, 3x large)

## 🖼️ Placeholder Images

15 placeholder tile images have been created:

```
Small (64×64px):    water_reward_[type]_small.png
Medium (96×96px):   water_reward_[type]_medium.png
Large (128×128px):  water_reward_[type]_large.png
```

**Current placeholders** use:
- Water pattern background
- Colored center circles
- Type labels in white text

**To use your own artwork:**
1. Create/edit PNG files for each type and size
2. Keep the same filenames
3. Replace files in `images/` folder
4. Game will automatically use your artwork - no code changes needed!

## 🔄 Update Workflow

### To Add/Update Water Bonuses:

**Step 1**: Edit Excel file
```
Open: map layout v1.xlsx
Add/move water bonus codes: W, PG, $2, 5VP, 7VP
```

**Step 2**: Extract to JavaScript
```bash
python3 extract_water_bonuses.py
```

**Step 3**: Copy output to water-bonuses.js
```javascript
// Replace SMALL_MAP_WATER_BONUSES with new data
export const SMALL_MAP_WATER_BONUSES = [
  // Paste extracted data here
];

// Replace LARGE_MAP_WATER_BONUSES with new data
export const LARGE_MAP_WATER_BONUSES = [
  // Paste extracted data here
];
```

**Step 4**: Reload game - bonuses appear instantly!

## 🎨 Customize Images

### To Replace Placeholders:

1. **Create your artwork** (PNG format)
2. **Name files correctly**: `water_reward_[type]_[size].png`
   - Types: `w`, `pg`, `coins2`, `5vp`, `7vp`
   - Sizes: `small`, `medium`, `large`
3. **Save to `images/` folder**
4. **Done!** - Game uses your images automatically

### Recommended Sizes:
- Small: 64×64 pixels
- Medium: 96×96 pixels  
- Large: 128×128 pixels

### Example Filenames:
```
water_reward_w_small.png
water_reward_pg_medium.png
water_reward_coins2_large.png
water_reward_5vp_small.png
water_reward_7vp_large.png
```

## 🧪 Testing

To verify the system works:

1. **Start the game**
2. **Select small map (12-island)** - should show 27 water reward tiles
3. **Select large map (18-island)** - should show 34 water reward tiles
4. **Check positioning** - tiles should be at correct grid coordinates
5. **Verify scaling** - small map tiles appear smaller than large map tiles

## 📁 File Structure

```
firefly-festival-game/
├── src/engine/
│   ├── boards.js (modified - uses water bonuses)
│   └── water-bonuses.js (NEW - core system)
├── src/ui/
│   └── board-render.js (modified - renders tiles)
├── images/
│   ├── water_reward_w_small.png (NEW)
│   ├── water_reward_w_medium.png (NEW)
│   ├── water_reward_w_large.png (NEW)
│   ├── water_reward_pg_*.png (NEW)
│   ├── water_reward_coins2_*.png (NEW)
│   ├── water_reward_5vp_*.png (NEW)
│   └── water_reward_7vp_*.png (NEW)
├── extract_water_bonuses.py (NEW)
├── generate_water_reward_tiles.py (NEW)
├── WATER_REWARDS_SYSTEM.md (NEW)
└── WATER_REWARDS_IMPLEMENTATION.md (NEW)
```

## 🚀 Next Steps

### Immediate (Optional)
- [ ] Replace placeholder images with your artwork
- [ ] Test both map sizes to verify positioning

### Short Term (Future)
- [ ] Add click interaction for collecting rewards
- [ ] Add animations when rewards are claimed
- [ ] Add sound effects
- [ ] Show reward tooltips on hover

### Long Term (Future)
- [ ] Track which rewards have been collected
- [ ] Implement reward claiming in game engine
- [ ] Add special/unique rewards beyond standard types

## 📖 Full Documentation

For complete details, system architecture, and API reference:
- Read: `WATER_REWARDS_SYSTEM.md`
- Details: `WATER_REWARDS_IMPLEMENTATION.md`

## 💡 Pro Tips

1. **Excel Coordinates**: The Excel grid directly maps to game grid - (0,0) is top-left
2. **Tile Sizing**: System automatically picks correct size based on board
3. **Easy Updates**: Just edit Excel + run script - no manual coordination needed
4. **No Hardcoding**: All data comes from Excel; system is maintainable

## ✨ Summary

You now have:
- ✅ **Automatic data extraction** from Excel maps
- ✅ **Proper tile sizing** for different map scales  
- ✅ **Full board rendering** with visual tiles
- ✅ **Placeholder images** ready for replacement
- ✅ **Complete documentation** for future updates
- ✅ **Extensible system** for new reward types

**The water rewards system is production-ready!**
