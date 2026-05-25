#!/usr/bin/env python3
"""
Extract island positions and water bonuses from small_map.png
Uses PIL for image analysis and pytesseract for OCR
"""

from PIL import Image
import subprocess
import re

def extract_coordinates_from_image(image_path):
    """
    Extract text coordinates from map image using Tesseract OCR
    Returns a dictionary of island labels and their positions
    """

    try:
        from pytesseract import pytesseract
        import pytesseract
    except ImportError:
        print("pytesseract not installed. Attempting to install...")
        subprocess.run(["pip", "install", "pytesseract", "pillow"], check=True)
        import pytesseract

    # Try to load and analyze the image
    try:
        img = Image.open(image_path)
        print(f"Image loaded: {img.size}")

        # Run Tesseract with detailed output
        # Get bounding boxes for each detected text
        data = pytesseract.image_to_data(img, output_type=pytesseract.Output.DICT)

        # Extract island positions from the data
        islands = {}
        bonuses = []

        for i in range(len(data['text'])):
            text = data['text'][i].strip()
            if not text:
                continue

            # Get pixel coordinates
            x = data['left'][i]
            y = data['top'][i]
            conf = data['conf'][i]

            # Filter by confidence
            if conf < 50:
                continue

            # Check if it's an island label (A-P, S1, S2)
            if re.match(r'^[A-PS]1?2?$', text):
                if text not in islands:
                    islands[text] = {'x_pixels': x, 'y_pixels': y}

            # Check if it's a water bonus
            elif text in ['$2', '5VP', '7VP', 'PG', 'W']:
                bonuses.append({'type': text, 'x_pixels': x, 'y_pixels': y})

        return img, islands, bonuses

    except Exception as e:
        print(f"Error processing image: {e}")
        return None, {}, []

def convert_pixels_to_grid(img_width, img_height, islands, bonuses):
    """
    Convert pixel coordinates to grid coordinates (0-15 x 0-11 for small map)
    Assumes islands are 3x3 blocks with some spacing
    """

    # Estimate grid cell size based on image dimensions
    grid_width = 16  # 0-15
    grid_height = 12  # 0-11

    cell_width = img_width / grid_width
    cell_height = img_height / grid_height

    print(f"\nImage dimensions: {img_width} x {img_height}")
    print(f"Estimated cell size: {cell_width:.1f} x {cell_height:.1f}")

    # Convert pixel positions to grid positions (center of detected text to grid)
    grid_islands = {}
    for label, pos in islands.items():
        grid_x = int(pos['x_pixels'] / cell_width)
        grid_y = int(pos['y_pixels'] / cell_height)

        if label not in grid_islands:
            grid_islands[label] = {'grid_x': grid_x, 'grid_y': grid_y}
        else:
            # Update if smaller coordinates (find top-left corner)
            grid_islands[label]['grid_x'] = min(grid_islands[label]['grid_x'], grid_x)
            grid_islands[label]['grid_y'] = min(grid_islands[label]['grid_y'], grid_y)

    grid_bonuses = []
    for bonus in bonuses:
        grid_x = int(bonus['x_pixels'] / cell_width)
        grid_y = int(bonus['y_pixels'] / cell_height)
        grid_bonuses.append({
            'type': bonus['type'],
            'grid_x': grid_x,
            'grid_y': grid_y
        })

    return grid_islands, grid_bonuses

def main():
    image_path = r"S:\Dropbox\dev\Cardboard\github\firefly-festival-game\small_map.png"

    print("Extracting island data from small_map.png...")

    img, islands, bonuses = extract_coordinates_from_image(image_path)

    if img is None:
        print("Failed to process image. Please ensure pytesseract and tesseract-ocr are installed.")
        return

    # Convert to grid coordinates
    grid_islands, grid_bonuses = convert_pixels_to_grid(img.width, img.height, islands, bonuses)

    # Output results
    print("\n=== SMALL MAP ISLANDS ===\n")
    for label in sorted(grid_islands.keys()):
        pos = grid_islands[label]
        print(f"{label}: ({pos['grid_x']}, {pos['grid_y']})")

    print("\n=== WATER BONUSES ===\n")
    for bonus in sorted(grid_bonuses, key=lambda x: (x['grid_y'], x['grid_x'])):
        print(f"{bonus['type']} at ({bonus['grid_x']}, {bonus['grid_y']})")

if __name__ == "__main__":
    main()
