#!/usr/bin/env python3
"""
Generate placeholder water reward tile images in different sizes.
This creates simple PNG tiles that can be replaced with actual art.
"""

from PIL import Image, ImageDraw, ImageFont
import os

# Define water reward types and their colors
REWARD_TYPES = {
    'W': {'name': 'Worker', 'color': '#8B7355', 'icon': '🔨'},
    'PG': {'name': 'Private Goal', 'color': '#9370DB', 'icon': '📜'},
    '$2': {'name': '2 Coins', 'color': '#FFD700', 'icon': '💰'},
    '5VP': {'name': '5 Victory Points', 'color': '#E74C3C', 'icon': '⭐'},
    '7VP': {'name': '7 Victory Points', 'color': '#C0392B', 'icon': '⭐'},
}

# Size definitions
SIZES = {
    'small': 64,
    'medium': 96,
    'large': 128,
}

def hex_to_rgb(hex_color):
    """Convert hex color to RGB tuple"""
    hex_color = hex_color.lstrip('#')
    return tuple(int(hex_color[i:i+2], 16) for i in (0, 2, 4))

def create_tile(reward_type, size_name, size_pixels):
    """Create a water reward tile image"""
    # Create image with water pattern background
    img = Image.new('RGBA', (size_pixels, size_pixels), (100, 150, 200, 255))
    draw = ImageDraw.Draw(img)

    # Draw border
    border_color = (50, 100, 150, 255)
    draw.rectangle([(0, 0), (size_pixels-1, size_pixels-1)], outline=border_color, width=2)

    # Draw tile info
    reward_info = REWARD_TYPES.get(reward_type, {})
    color_rgb = hex_to_rgb(reward_info.get('color', '#FFFFFF'))
    color = color_rgb + (255,)  # Add alpha channel

    # Draw colored center circle
    margin = size_pixels // 8
    draw.ellipse([(margin, margin), (size_pixels - margin, size_pixels - margin)],
                 fill=color, outline=border_color, width=2)

    # Draw text label
    text = reward_type
    try:
        # Try to use a default font, fall back to default if not available
        font_size = max(int(size_pixels / 3), 8)
        font = ImageFont.load_default()
    except:
        font = ImageFont.load_default()

    # Get text bounding box to center it
    bbox = draw.textbbox((0, 0), text, font=font)
    text_width = bbox[2] - bbox[0]
    text_height = bbox[3] - bbox[1]
    x = (size_pixels - text_width) // 2
    y = (size_pixels - text_height) // 2

    # Draw text with white color
    draw.text((x, y), text, fill=(255, 255, 255, 255), font=font)

    return img

def main():
    # Create images directory if it doesn't exist
    images_dir = 'images'
    os.makedirs(images_dir, exist_ok=True)

    # Generate tiles for each reward type and size
    for reward_type in REWARD_TYPES.keys():
        for size_name, size_pixels in SIZES.items():
            img = create_tile(reward_type, size_name, size_pixels)
            filename = f'water_reward_{reward_type.lower().replace("$", "coins").replace("vp", "vp")}_{size_name}.png'
            filepath = os.path.join(images_dir, filename)
            img.save(filepath)
            print(f'Created: {filepath} ({size_pixels}x{size_pixels}px)')

    print(f'\nGenerated {len(REWARD_TYPES) * len(SIZES)} water reward tile images.')
    print('Replace these placeholder images with actual artwork as needed.')

if __name__ == '__main__':
    main()
