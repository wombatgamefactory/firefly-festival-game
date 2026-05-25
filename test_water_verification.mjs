import { chromium } from 'playwright';

async function testBoardWaterCells(playerCount) {
  console.log(`\n========================================`);
  console.log(`Testing with ${playerCount} players...`);
  console.log(`========================================`);

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });

  await page.goto('http://localhost:8080', { waitUntil: 'domcontentloaded', timeout: 10000 });
  await page.waitForTimeout(1000);

  // Select player count
  console.log(`Setting player count to ${playerCount}...`);
  const playerCountSelect = await page.locator('#playerCount');
  await playerCountSelect.selectOption(playerCount.toString());

  await page.waitForTimeout(500);

  // Click Start Game button
  console.log('Clicking Start Game button...');
  const startButton = await page.locator('#startButton');
  await startButton.click();

  await page.waitForTimeout(2000);

  // Analyze board
  const analysis = await page.evaluate(() => {
    const boardBg = document.querySelector('.ff-board-background');
    if (!boardBg) {
      return { status: 'board not found' };
    }

    // Count direct child divs that are water cells
    const allChildren = Array.from(boardBg.children);
    const waterCells = allChildren.filter(child => {
      if (child.tagName !== 'DIV') return false;
      const style = child.getAttribute('style');
      return style && style.includes('water_pattern.png');
    });

    // Get board dimensions from CSS
    const boardWidth = boardBg.style.width;
    const boardHeight = boardBg.style.height;

    return {
      status: 'success',
      waterCellCount: waterCells.length,
      expectedFor18x14: 252,
      expectedFor21x16: 336,
      boardCSSDimensions: { width: boardWidth, height: boardHeight },
      boardDisplayPixels: {
        width: boardBg.offsetWidth,
        height: boardBg.offsetHeight
      },
      boardChildren: allChildren.length
    };
  });

  console.log('\nAnalysis Results:');
  console.log(JSON.stringify(analysis, null, 2));

  // Verdict
  if (analysis.waterCellCount === 252) {
    console.log('\n✅ PASS: Small map (18x14) has all 252 water cells!');
  } else if (analysis.waterCellCount === 336) {
    console.log('\n✅ PASS: Large map (21x16) has all 336 water cells!');
  } else if (analysis.waterCellCount > 0) {
    const expected = playerCount <= 3 ? 252 : 336;
    console.log(`\n⚠️  PARTIAL: Found ${analysis.waterCellCount} water cells (expected ${expected})`);
    console.log(`Missing: ${expected - analysis.waterCellCount} cells`);
  } else {
    console.log('\n❌ FAIL: No water cell divs found!');
  }

  await browser.close();
  return analysis;
}

// Run tests for both small and large maps
try {
  const small = await testBoardWaterCells(2); // Small map: 18x14
  const large = await testBoardWaterCells(4); // Large map: 21x16

  console.log('\n' + '='.repeat(50));
  console.log('SUMMARY');
  console.log('='.repeat(50));
  console.log(`Small map (2 players): ${small.waterCellCount}/252 cells`);
  console.log(`Large map (4 players): ${large.waterCellCount}/336 cells`);

  if (small.waterCellCount === 252 && large.waterCellCount === 336) {
    console.log('\n✅ ALL TESTS PASSED');
  } else {
    console.log('\n❌ SOME TESTS FAILED');
  }
} catch (error) {
  console.error('Test failed:', error.message);
}
