import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  const logs = [];
  page.on('console', msg => {
    if (msg.text().includes('bridgeMovement') || msg.text().includes('bridge')) {
      console.log(`[LOG] ${msg.text()}`);
    }
  });

  try {
    console.log('Loading page...');
    await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    // Select 2 players
    await page.selectOption('#playerCount', '2');
    await page.waitForTimeout(500);

    // Click start
    console.log('Starting game...');
    await page.click('#startButton');
    await page.waitForTimeout(2000);

    // Click Bridge button
    console.log('Clicking Bridge button...');
    const bridgeBtn = await page.locator('button:has-text("Bridge")').first();
    if (await bridgeBtn.isVisible()) {
      await bridgeBtn.click();
      await page.waitForTimeout(500);

      // Click first island (should be S1 with workers)
      const islands = await page.locator('[data-island-id]').all();
      if (islands.length > 0) {
        const firstIslandId = await islands[0].getAttribute('data-island-id');
        console.log(`Clicking island: ${firstIslandId}`);
        await islands[0].click();
        await page.waitForTimeout(300);

        // Click first starting location
        const locs = await page.locator('.ff-starting-location').all();
        if (locs.length > 0) {
          console.log('Clicking starting location...');
          await locs[0].click({ timeout: 5000, force: true });
          await page.waitForTimeout(1500);

          // Check if movement buttons are visible
          const buttons = await page.locator('.ff-movement-btn').all();
          console.log(`Found ${buttons.length} movement buttons`);

          if (buttons.length >= 2) {
            // Get initial worker counts
            const workers = await page.locator('div[style*="font-size: 24px"]').allTextContents();
            console.log(`Initial worker counts: ${workers}`);

            // Click right arrow (→)
            console.log('Clicking right arrow button...');
            await buttons[0].click({ timeout: 5000 });
            await page.waitForTimeout(500);

            // Check updated counts
            const updated = await page.locator('div[style*="font-size: 24px"]').allTextContents();
            console.log(`After arrow click: ${updated}`);
          }
        }
      }
    }

  } catch (error) {
    console.error('Test error:', error.message);
  } finally {
    await browser.close();
  }
})();
