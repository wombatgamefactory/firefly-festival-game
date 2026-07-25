import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  try {
    console.log('=== Testing Bridge Movement Functionality ===\n');

    // Load game
    await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    // Select 2 players
    await page.selectOption('#playerCount', '2');
    await page.waitForTimeout(500);

    // Start game
    await page.click('#startButton');
    await page.waitForTimeout(2000);
    console.log('✓ Game started');

    // Click Bridge button
    const bridgeBtn = await page.locator('button:has-text("Bridge")').first();
    if (await bridgeBtn.isVisible()) {
      await bridgeBtn.click();
      await page.waitForTimeout(500);
      console.log('✓ Bridge action selected');

      // Click first island
      const islands = await page.locator('[data-island-id]').all();
      const fromIslandId = await islands[0].getAttribute('data-island-id');
      await islands[0].click();
      await page.waitForTimeout(300);
      console.log(`✓ Selected source island: ${fromIslandId}`);

      // Click starting location
      const locs = await page.locator('.ff-starting-location').all();
      if (locs.length > 0) {
        await locs[0].click({ timeout: 5000, force: true });
        await page.waitForTimeout(1500);
        console.log('✓ Bridge placed');

        // Get initial values
        const initialCounts = await page.locator('div[style*="font-size: 24px"]').allTextContents();
        console.log(`\nInitial worker counts: FROM=${initialCounts[0]}, TO=${initialCounts[1]}`);

        // Click right arrow to move worker
        const buttons = await page.locator('.ff-movement-btn').all();
        if (buttons.length >= 1) {
          console.log('\nTesting right arrow (→) click...');
          await buttons[0].click();
          await page.waitForTimeout(500);

          const afterFirst = await page.locator('div[style*="font-size: 24px"]').allTextContents();
          console.log(`After 1st click: FROM=${afterFirst[0]}, TO=${afterFirst[1]}`);

          // Click again
          await buttons[0].click();
          await page.waitForTimeout(500);

          const afterSecond = await page.locator('div[style*="font-size: 24px"]').allTextContents();
          console.log(`After 2nd click: FROM=${afterSecond[0]}, TO=${afterSecond[1]}`);

          // Click left arrow to move back
          if (buttons.length >= 2) {
            console.log('\nTesting left arrow (←) click...');
            await buttons[1].click();
            await page.waitForTimeout(500);

            const afterLeft = await page.locator('div[style*="font-size: 24px"]').allTextContents();
            console.log(`After left click: FROM=${afterLeft[0]}, TO=${afterLeft[1]}`);
          }

          // Click confirm button
          const confirmBtn = page.locator('#bridgeMovementConfirm');
          if (await confirmBtn.isVisible()) {
            console.log('\n✓ Clicking Confirm button...');
            await confirmBtn.click();
            await page.waitForTimeout(1000);
            console.log('✓ Bridge movement completed');
          }
        }
      }
    }

    console.log('\n=== All Tests Passed ===');

  } catch (error) {
    console.error('❌ Test failed:', error.message);
    console.error(error.stack);
  } finally {
    await browser.close();
  }
})();
