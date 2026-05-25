import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });

  // Select small map (12-island)
  const mapSelect = await page.$('select');
  if (mapSelect) {
    await mapSelect.selectOption('12-island');
  }

  // Start game with 2 players
  const playerCountSelect = await page.$('input[type="number"]');
  if (playerCountSelect) {
    await playerCountSelect.fill('2');
  }

  // Click Start button
  const startBtn = await page.locator('button:has-text("Start Game")').first();
  if (startBtn) {
    await startBtn.click();
    await page.waitForTimeout(1000);
  }

  // Count water cell divs in the board background
  const waterCells = await page.evaluate(() => {
    const boardBg = document.querySelector('.ff-board-background');
    if (!boardBg) return null;

    // Count divs with water pattern styling
    const waterDivs = boardBg.querySelectorAll('div[style*="water_pattern"]');

    // Also get grid dimensions if available
    const gridWidth = 18; // small map
    const gridHeight = 14;
    const expectedCells = gridWidth * gridHeight;

    return {
      waterDivsFound: waterDivs.length,
      expectedCells,
      gridWidth,
      gridHeight,
      boardBgExists: !!boardBg,
      boardBgChildCount: boardBg.children.length
    };
  });

  console.log('Water Cell Test Results:');
  console.log(JSON.stringify(waterCells, null, 2));

  // Take screenshot
  await page.screenshot({ path: '/tmp/board-small-map.png', fullPage: false });
  console.log('Screenshot saved to /tmp/board-small-map.png');

  await browser.close();
})();
