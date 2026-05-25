import { chromium } from 'playwright';

(async () => {
  console.log('Starting browser...');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });

  // Capture console logs
  page.on('console', msg => {
    console.log(`[BROWSER] ${msg.type().toUpperCase()}: ${msg.text()}`);
  });

  await page.goto('http://localhost:8080', { waitUntil: 'domcontentloaded', timeout: 10000 });
  await page.waitForTimeout(1000);

  // Start game with 2 players (small map)
  console.log('\n>>> Starting game with 2 players (small map 18x14)...');
  const playerCountSelect = await page.locator('#playerCount');
  await playerCountSelect.selectOption('2');
  await page.waitForTimeout(500);

  const startButton = await page.locator('#startButton');
  await startButton.click();
  await page.waitForTimeout(2000);

  // Check the rendered cells
  const boardInfo = await page.evaluate(() => {
    const boardBg = document.querySelector('.ff-board-background');
    if (!boardBg) return { error: 'No board' };

    const waterCells = Array.from(boardBg.children).filter(child => {
      const style = child.getAttribute('style');
      return style && style.includes('water_pattern.png');
    });

    return {
      waterCellCount: waterCells.length,
      expectedFor18x14: 252,
      boardDimensions: {
        width: boardBg.style.width,
        height: boardBg.style.height
      }
    };
  });

  console.log('\n>>> Board Analysis:');
  console.log(JSON.stringify(boardInfo, null, 2));

  if (boardInfo.waterCellCount === 252) {
    console.log('\n✅ SUCCESS: All 252 cells rendered!');
  } else {
    console.log(`\n❌ FAIL: Only ${boardInfo.waterCellCount} cells, expected 252`);
  }

  await browser.close();
})();
