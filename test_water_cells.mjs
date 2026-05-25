import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const viewport = { width: 1280, height: 960 };
  await page.setViewportSize(viewport);

  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });

  // Wait for setup screen
  await page.waitForSelector('button', { timeout: 5000 }).catch(() => {});

  // Select small map
  await page.selectOption('select', '12-island').catch(() => {});

  // Set player count to 2
  const playerInput = await page.$('input[type="number"]');
  if (playerInput) {
    await playerInput.fill('2');
  }

  // Click Start Game button
  await page.click('button:has-text("Start Game")').catch(async () => {
    // Try alternative selector
    const buttons = await page.$$('button');
    for (const btn of buttons) {
      const text = await btn.textContent();
      if (text && text.includes('Start')) {
        await btn.click();
        break;
      }
    }
  });

  await page.waitForTimeout(1000);

  // Analyze board structure
  const boardAnalysis = await page.evaluate(() => {
    const boardBg = document.querySelector('.ff-board-background');
    if (!boardBg) return { error: 'Board background not found' };

    // Count direct child divs that contain water pattern
    const allDivs = Array.from(boardBg.querySelectorAll(':scope > div'));
    const waterCells = allDivs.filter(d => {
      const bgImage = d.getAttribute('style');
      return bgImage && bgImage.includes('water_pattern.png');
    });

    // Get board size
    const boardWidth = boardBg.style.width;
    const boardHeight = boardBg.style.height;

    return {
      boardDimensionsCss: { width: boardWidth, height: boardHeight },
      directChildDivCount: allDivs.length,
      waterPatternDivCount: waterCells.length,
      expectedFor18x14: 252,
      expectedFor21x16: 336,
      boardDisplayPixels: {
        width: boardBg.offsetWidth,
        height: boardBg.offsetHeight
      }
    };
  });

  console.log('Board Analysis:');
  console.log(JSON.stringify(boardAnalysis, null, 2));

  // Take a screenshot
  await page.screenshot({ path: '/tmp/water-cells-test.png' });
  console.log('\nScreenshot saved to /tmp/water-cells-test.png');

  await browser.close();
})();
