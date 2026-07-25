import { chromium } from 'playwright';
import fs from 'fs';

(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  // Log all console messages
  page.on('console', msg => {
    if (msg.text().includes('worker') || msg.text().includes('RENDERING') || msg.text().includes('Stored data')) {
      console.log(`[Console] ${msg.text()}`);
    }
  });

  try {
    console.log('Opening game...');
    await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });

    // Wait for setup screen
    console.log('Waiting for setup screen...');
    const player1Input = page.locator('input[placeholder="Player 1"]');
    await player1Input.waitFor({ timeout: 5000 });

    console.log('Setting player names...');
    await player1Input.fill('Alice');
    await page.locator('input[placeholder="Player 2"]').fill('Bob');

    // Click start button
    console.log('Starting game...');
    await page.click('button:has-text("Start Game")');

    // Wait for board to load
    await page.waitForTimeout(2000);

    // Click Bridge button
    console.log('Clicking Bridge button...');
    const bridgeBtn = await page.locator('button:has-text("Bridge")').first();
    if (await bridgeBtn.isVisible()) {
      await bridgeBtn.click();
      await page.waitForTimeout(500);
    }

    // Get island elements and click first one
    console.log('Clicking first island...');
    const islands = await page.locator('[data-island-id]').all();
    if (islands.length > 0) {
      const island = islands[0];
      const id = await island.getAttribute('data-island-id');
      console.log(`Clicking island: ${id}`);
      await island.click();
      await page.waitForTimeout(500);

      // Click first starting location
      const startLocs = await page.locator('.ff-starting-location').all();
      if (startLocs.length > 0) {
        console.log('Clicking starting location...');
        await startLocs[0].click();
        await page.waitForTimeout(1500);
      }
    }

    // Take screenshot
    console.log('Taking screenshot...');
    await page.screenshot({ path: 'bridge-dialog.png' });
    console.log('Screenshot saved to bridge-dialog.png');

    // Try to get the worker count text
    const workerCounts = await page.locator('text=/Workers/').allTextContents();
    console.log('Worker count text found:', workerCounts);

  } catch (error) {
    console.error('Error:', error.message);
  } finally {
    // Keep browser open for 10 seconds to see the result
    await page.waitForTimeout(10000);
    await browser.close();
  }
})();
