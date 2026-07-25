import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

try {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
  
  // Setup
  await page.click('[data-player="1"][data-type="human"]');
  await page.click('#startButton');
  await page.waitForTimeout(2000);
  console.log('✓ Game started');
  
  // Click Bridge
  await page.click('button[data-action="bridge"]');
  await page.waitForTimeout(500);
  console.log('✓ Clicked Bridge');
  
  // Click S1
  await page.click('[data-island-id="S1"]');
  await page.waitForTimeout(500);
  console.log('✓ Selected S1');
  
  // Wait for starting locations
  await page.waitForSelector('.ff-starting-location');
  const locCount = await page.locator('.ff-starting-location').count();
  console.log(`✓ Found ${locCount} starting locations`);
  
  // Click starting location
  await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    if (loc) loc.click();
  });
  console.log('✓ Clicked starting location');
  await page.waitForTimeout(1500);
  
  // Check for movement dialog
  const hasDialog = await page.evaluate(() => {
    return document.body.textContent.includes('Move Workers Across Bridge');
  });
  
  if (hasDialog) {
    console.log('✓✓✓ MOVEMENT DIALOG FOUND! ✓✓✓');
    
    // Test movement buttons
    const btnCount = await page.locator('.ff-movement-btn').count();
    console.log(`✓ Found ${btnCount} movement buttons`);
    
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
        console.log('\n✓✓✓ BRIDGE MOVEMENT TEST PASSED ✓✓✓');
      }
    }
  } else {
    console.log('✗ Movement dialog not found');
    const actionMode = await page.textContent('#actionModeInfo');
    console.log('Action mode:', actionMode?.trim());
  }
  
  await page.screenshot({ path: 'final_bridge_test.png' });
  
} catch (e) {
  console.error('✗ Error:', e.message);
} finally {
  await browser.close();
}
