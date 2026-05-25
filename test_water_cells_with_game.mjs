import { chromium } from 'playwright';

(async () => {
  console.log('Starting browser...');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });

  console.log('Navigating to http://localhost:8080...');
  await page.goto('http://localhost:8080', { waitUntil: 'domcontentloaded', timeout: 10000 });
  await page.waitForTimeout(1000);

  console.log('Interacting with setup screen...');

  // Get all selects on the page
  const selects = await page.locator('select').all();
  console.log(`Found ${selects.length} select elements`);

  if (selects.length > 0) {
    // Select small map (first select is map size)
    console.log('Selecting small map...');
    await selects[0].selectOption('12-island').catch(() => console.log('Failed to select map'));
  }

  // Find and click Start Game button
  const buttons = await page.locator('button').all();
  console.log(`Found ${buttons.length} buttons`);

  for (const btn of buttons) {
    const text = await btn.textContent();
    if (text && text.toLowerCase().includes('start')) {
      console.log('Clicking Start Game button...');
      await btn.click();
      break;
    }
  }

  await page.waitForTimeout(2000);

  // Now analyze the board
  console.log('\nAnalyzing game board...');
  const analysis = await page.evaluate(() => {
    const boardBg = document.querySelector('.ff-board-background');
    if (!boardBg) {
      return { status: 'board not found yet' };
    }

    // Count direct child divs that are water cells
    const allChildren = Array.from(boardBg.children);
    const waterCells = allChildren.filter(child => {
      if (child.tagName !== 'DIV') return false;
      const style = child.getAttribute('style');
      return style && style.includes('water_pattern.png');
    });

    // Also count images (island overlays)
    const images = allChildren.filter(child => child.tagName === 'IMG');

    // Count SVG elements (bridges)
    const svgElements = allChildren.filter(child => child.tagName === 'SVG');

    return {
      status: 'success',
      waterCellDivCount: waterCells.length,
      expectedFor18x14: 252,
      expectedFor21x16: 336,
      otherChildren: {
        images: images.length,
        svgs: svgElements.length,
        totalChildren: allChildren.length
      },
      boardPixelSize: {
        width: boardBg.offsetWidth + 'px',
        height: boardBg.offsetHeight + 'px',
        cssWidth: boardBg.style.width,
        cssHeight: boardBg.style.height
      }
    };
  });

  console.log('\nBoard Analysis:');
  console.log(JSON.stringify(analysis, null, 2));

  if (analysis.waterCellDivCount === 252) {
    console.log('\n✅ SUCCESS: All 252 water cells (18x14) are rendered!');
  } else if (analysis.waterCellDivCount === 336) {
    console.log('\n✅ SUCCESS: All 336 water cells (21x16) are rendered!');
  } else if (analysis.waterCellDivCount > 0) {
    console.log(`\n⚠️  PARTIAL: Found ${analysis.waterCellDivCount} water cells (expected 252 or 336)`);
  } else {
    console.log('\n❌ FAIL: No water cell divs found!');
  }

  // Save screenshot
  await page.screenshot({ path: '/tmp/game-board.png' });
  console.log('\nScreenshot saved to /tmp/game-board.png');

  await browser.close();
})();
