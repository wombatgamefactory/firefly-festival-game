#!/usr/bin/env python3
"""
Extract water bonus locations from Excel map layouts and generate JavaScript definitions.
This extracts the water bonuses from both small_map and large_map sheets.
"""

import openpyxl
import json

def extract_water_bonuses_from_sheet(ws, board_name):
    """
    Extract water bonus positions from Excel sheet.
    Water bonuses are any cells containing: W, PG, $2, 5VP, 7VP
    """
    water_bonuses = []
    bonus_types = ['W', 'PG', '$2', '5VP', '7VP']

    # The grid starts at column B (index 1) and row 2 (index 1 after header)
    for row_idx, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=0):
        for col_idx, cell in enumerate(row, start=0):
            if cell in bonus_types:
                # Column A is row labels, so actual grid starts at column B (col_idx 0 in our loop)
                # Row numbers are in the first column, so they're already correct
                grid_x = col_idx
                grid_y = row_idx
                water_bonuses.append({
                    'x': grid_x,
                    'y': grid_y,
                    'type': cell
                })

    return water_bonuses

def map_reward_type(bonus_type):
    """Map bonus type string to reward object"""
    reward_map = {
        'W': {'reward': 'worker'},
        'PG': {'reward': 'privateGoal'},
        '$2': {'reward': 'coins', 'amount': 2},
        '5VP': {'reward': 'vp', 'amount': 5},
        '7VP': {'reward': 'vp', 'amount': 7},
    }
    return reward_map.get(bonus_type, {'reward': 'unknown'})

def main():
    # Load the workbook
    wb = openpyxl.load_workbook('map layout v1.xlsx')

    # Extract water bonuses for each map
    small_map_bonuses = extract_water_bonuses_from_sheet(wb['small_map'], 'small_map')
    large_map_bonuses = extract_water_bonuses_from_sheet(wb['large_map'], 'large_map')

    # Add reward mapping
    for bonus in small_map_bonuses:
        bonus.update(map_reward_type(bonus['type']))

    for bonus in large_map_bonuses:
        bonus.update(map_reward_type(bonus['type']))

    # Print as JavaScript
    print("// Small Map Water Bonuses")
    print("export const SMALL_MAP_WATER_BONUSES = [")
    for bonus in sorted(small_map_bonuses, key=lambda b: (b['y'], b['x'])):
        print(f"  {{ x: {bonus['x']}, y: {bonus['y']}, type: '{bonus['type']}', reward: '{bonus.get('reward', '')}'" , end="")
        if 'amount' in bonus:
            print(f", amount: {bonus['amount']}", end="")
        print(" },")
    print("];")

    print("\n// Large Map Water Bonuses")
    print("export const LARGE_MAP_WATER_BONUSES = [")
    for bonus in sorted(large_map_bonuses, key=lambda b: (b['y'], b['x'])):
        print(f"  {{ x: {bonus['x']}, y: {bonus['y']}, type: '{bonus['type']}', reward: '{bonus.get('reward', '')}'" , end="")
        if 'amount' in bonus:
            print(f", amount: {bonus['amount']}", end="")
        print(" },")
    print("];")

if __name__ == "__main__":
    main()
