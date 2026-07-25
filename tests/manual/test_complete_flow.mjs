import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

try {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
  
  // Set Player 2 to Human
  const player2HumanBtn = await page.$('[data-player="1"][data-type="human"]');
  if (player2HumanBtn) await player2HumanBtn.click();
  
  // Start game
  const startBtn = await page.$('#startButton');
  if (startBtn) await startBtn.click();
  await page.waitForTimeout(2000);
  console.log('✓ Game started with 2 human players');
  
  // Wait for action buttons
  await page.waitForSelector('.ff-action-buttons', { timeout: 5000 });
  
  // Click Bridge
  const bridgeBtn = await page.$('button[data-action="bridge"]');
  if (bridgeBtn) {
    await bridgeBtn.click();
    await page.waitForTimeout(500);
    console.log('✓ Clicked Bridge');
  }
  
  // Click S1
  await page.click('[data-island-id="S1"]');
  await page.waitForTimeout(500);
  console.log('✓ Clicked S1');
  
  // Wait for starting locations
  const locCount = await page.locator('.ff-starting-location').count();
  console.log(`✓ Found ${locCount} starting locations`);
  
  // Click first starting location
  if (locCount > 0) {
    await page.evaluate(() => {
      const loc = document.querySelector('.ff-starting-location');
      if (loc) loc.click();
    });
    console.log('✓ Clicked starting location');
    await page.waitForTimeout(1000);
    
    // Check for movement dialog
    const hasDialog = await page.evaluate(() => {
      return document.body.textContent.includes('Move Workers Across Bridge');
    });
    
    if (hasDialog) {
      console.log('✓✓✓ MOVEMENT DIALOG FOUND! ✓✓✓');
      await page.screenshot({ path: 'final_dialog_screenshot.png' });
      
      // Check for movement buttons
      const btnCount = await page.locator('.ff-movement-btn').count();
      console.log(`Found ${btnCount} movement buttons`);
      
      if (btnCount > 0) {
        // Click movement button
        await page.evaluate(() => {
          const btn = document.querySelector('.ff-movement-btn');
          if (btn) btn.click();
        });
        console.log('✓ Clicked movement button');
        await page.waitForTimeout(500);
        
        // Click confirm
        const confirmBtn = await page.$('#bridgeMovementConfirm');
        if (confirmBtn) {
          await confirmBtn.click();
          await page.waitForTimeout(1000);
          console.log('✓ Clicked confirm button');
          console.log('\n✓✓✓ BRIDGE MOVEMENT COMPLETE ✓✓✓');
        }
      }
    } else {
      console.log('✗ Movement dialog NOT found');
      const actionMode = await page.textContent('#actionModeInfo');
      console.log('Action mode:', actionMode?.trim());
    }
  }
  
  await page.screenshot({ path: 'final_screenshot.png' });
  
} catch (e) {
  console.error('Test error:', e.message);
  await page.screenshot({ path: 'error_screenshot.png' });
} finally {
  await browser.close();
}
