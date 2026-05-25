import { chromium } from 'playwright';

(async () => {
  console.log('Starting browser...');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  console.log('Navigating to http://localhost:8080...');
  await page.goto('http://localhost:8080', { waitUntil: 'domcontentloaded', timeout: 10000 });

  // Wait a bit for JS to initialize
  await page.waitForTimeout(2000);

  // Analyze current board state (may be setup screen or game board)
  const analysis = await page.evaluate(() => {
    const boardBg = document.querySelector('.ff-board-background');
    if (!boardBg) {
      return { status: 'no board found', setupVisible: !!document.querySelector('.ff-setup') };
    }

    // Count direct child divs
    const allChildren = Array.from(boardBg.children);

    // Filter for water cells (divs with water_pattern.png background)
    const waterCells = allChildren.filter(child => {
      if (child.tagName !== 'DIV') return false;
      const style = child.getAttribute('style');
      return style && style.includes('water_pattern.png');
    });

    return {
      status: 'board found',
      boardChildCount: allChildren.length,
      waterCellDivCount: waterCells.length,
      expectedFor18x14: 252,
      expectedFor21x16: 336,
      boardPixelSize: {
        width: boardBg.offsetWidth,
        height: boardBg.offsetHeight
      }
    };
  });

  console.log('\nAnalysis Result:');
  console.log(JSON.stringify(analysis, null, 2));

  // Save screenshot
  await page.screenshot({ path: '/tmp/board-analysis.png', fullPage: false });
  console.log('\nScreenshot saved to /tmp/board-analysis.png');

  await browser.close();
  console.log('Browser closed');
})();
