import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  const logs = [];
  page.on('console', msg => {
    const text = msg.text();
    logs.push(text);
    if (text.includes('createGame') || text.includes('buildBridge') || text.includes('workers') || text.includes('island')) {
      console.log(`[LOG] ${text}`);
    }
  });

  try {
    console.log('Loading page...');
    await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);

    console.log('Looking for player count selector...');
    const selectExists = await page.locator('#playerCount').isVisible({ timeout: 5000 });

    if (selectExists) {
      console.log('Found player count selector, selecting 2 players...');
      await page.selectOption('#playerCount', '2');
      await page.waitForTimeout(500);

      console.log('Clicking start button...');
      const startBtn = await page.locator('#startButton');
      if (await startBtn.isVisible()) {
        await startBtn.click();
        await page.waitForTimeout(2000);
      }

      console.log('Clicking Bridge button...');
      const bridgeBtn = await page.locator('button:has-text("Bridge")').first();
      if (await bridgeBtn.isVisible()) {
        await bridgeBtn.click();
        await page.waitForTimeout(500);

        // Click first island
        const islands = await page.locator('[data-island-id]').all();
        if (islands.length > 0) {
          await islands[0].click();
          await page.waitForTimeout(500);

          // Click first starting location
          const locs = await page.locator('.ff-starting-location').all();
          if (locs.length > 0) {
            await locs[0].click();
            await page.waitForTimeout(1000);
          }
        }
      }
    }

    console.log('\n=== Console logs containing "createGame", "buildBridge", or "workers" ===\n');
    logs.forEach(log => {
      if (log.includes('createGame') || log.includes('buildBridge') || log.includes('workers') || log.includes('island')) {
        console.log(log);
      }
    });

  } catch (error) {
    console.error('Test error:', error.message);
  } finally {
    await browser.close();
  }
})();
