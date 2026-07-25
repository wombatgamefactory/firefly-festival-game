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
  
  // Bridge flow
  await page.click('button[data-action="bridge"]');
  await page.waitForTimeout(500);
  await page.click('[data-island-id="S1"]');
  await page.waitForTimeout(500);
  
  // Click starting location
  await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    if (loc) loc.click();
  });
  await page.waitForTimeout(1500);
  
  // Take screenshot of movement dialog
  await page.screenshot({ path: 'bridge_movement_dialog.png' });
  console.log('✓ Screenshot saved: bridge_movement_dialog.png');
  
  // Click movement button and confirm
  await page.evaluate(() => {
    const btn = document.querySelector('.ff-movement-btn');
    if (btn) btn.click();
  });
  await page.waitForTimeout(500);
  
  const confirmBtn = await page.$('#bridgeMovementConfirm');
  if (confirmBtn) {
    await confirmBtn.click();
    console.log('✓ Confirm button clicked');
  }
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await browser.close();
}
