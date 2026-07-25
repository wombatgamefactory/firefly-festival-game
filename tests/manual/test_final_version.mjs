import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

try {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
  
  // Setup: Set Player 2 to Human
  await page.click('[data-player="1"][data-type="human"]');
  await page.waitForTimeout(300);
  
  // Start game
  await page.click('#startButton');
  await page.waitForTimeout(2000);
  console.log('✓ Game started');
  
  // Click Bridge
  await page.click('button[data-action="bridge"]');
  await page.waitForTimeout(500);
  
  // Click S1
  await page.click('[data-island-id="S1"]');
  await page.waitForTimeout(500);
  console.log('✓ Island S1 selected');
  
  // Wait for starting locations
  await page.waitForSelector('.ff-starting-location', { timeout: 3000 });
  console.log('✓ Starting locations visible');
  
  // Use JavaScript to trigger the click event on the location element
  const clickResult = await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    if (loc) {
      // Dispatch a real click event
      const clickEvent = new MouseEvent('click', {
        view: window,
        bubbles: true,
        cancelable: true
      });
      loc.dispatchEvent(clickEvent);
      return { success: true, locationIndex: loc.dataset.locationIndex };
    }
    return { success: false };
  });
  
  if (!clickResult.success) {
    console.log('✗ Could not find starting location element');
    process.exit(1);
  }
  
  console.log(`✓ Triggered click on starting location (index: ${clickResult.locationIndex})`);
  await page.waitForTimeout(1500);
  
  // Check for movement dialog
  const dialogExists = await page.evaluate(() => {
    return document.body.textContent.includes('Move Workers Across Bridge');
  });
  
  if (dialogExists) {
    console.log('✓✓✓ MOVEMENT DIALOG FOUND! ✓✓✓');
    
    // Take screenshot
    await page.screenshot({ path: 'screenshot_with_movement_dialog.png' });
    
    // Get dialog content for verification
    const dialogContent = await page.evaluate(() => {
      const dialog = document.querySelector('[style*="border: 2px solid"]');
      return {
        title: document.body.textContent.includes('Move Workers Across Bridge'),
        hasButtons: !!document.querySelector('.ff-movement-btn'),
        hasConfirm: !!document.querySelector('#bridgeMovementConfirm')
      };
    });
    
    console.log('Dialog components:', dialogContent);
    
    // Click movement button
    const btnClicked = await page.evaluate(() => {
      const btn = document.querySelector('.ff-movement-btn');
      if (btn) {
        btn.click();
        return true;
      }
      return false;
    });
    
    if (btnClicked) {
      console.log('✓ Clicked movement button');
      await page.waitForTimeout(500);
      
      // Click confirm
      const confirmClicked = await page.evaluate(() => {
        const btn = document.querySelector('#bridgeMovementConfirm');
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      });
      
      if (confirmClicked) {
        console.log('✓ Clicked confirm button');
        await page.waitForTimeout(1000);
        console.log('\n✓✓✓ BRIDGE MOVEMENT COMPLETE - TEST PASSED ✓✓✓');
      }
    }
  } else {
    console.log('✗ Movement dialog not found');
    const actionMode = await page.textContent('#actionModeInfo');
    console.log('Current action mode:', actionMode?.trim());
    
    // Show what text is actually on the page
    const pageText = await page.textContent('body');
    const relevantText = pageText?.substring(0, 200) || '';
    console.log('Page content sample:', relevantText);
  }
  
  await page.screenshot({ path: 'final_test_screenshot.png' });
  
} catch (e) {
  console.error('✗ Test failed:', e.message);
  await page.screenshot({ path: 'error.png' });
  process.exit(1);
} finally {
  await browser.close();
}
