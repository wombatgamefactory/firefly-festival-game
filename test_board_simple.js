const chromium = require('playwright').chromium;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });

  // Check if we can count water cells
  const result = await page.evaluate(() => {
    const boardBg = document.querySelector('.ff-board-background');
    if (!boardBg) return { error: 'Board not found' };

    // Count immediate div children (our water cells)
    const divs = Array.from(boardBg.querySelectorAll(':scope > div'))
      .filter(d => d.style.backgroundImage && d.style.backgroundImage.includes('water'));

    return {
      waterCellsFound: divs.length,
      expectedFor18x14: 252,
      boardChildren: boardBg.children.length,
      boardHTML: boardBg.outerHTML.substring(0, 500)
    };
  });

  console.log(JSON.stringify(result, null, 2));
  await browser.close();
})();
