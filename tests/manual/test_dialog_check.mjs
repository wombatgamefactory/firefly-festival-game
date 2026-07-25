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
  
  await page.click('button[data-action="bridge"]');
  await page.waitForTimeout(500);
  await page.click('[data-island-id="S1"]');
  await page.waitForTimeout(500);
  
  // Click starting location
  await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    if (loc) loc.click();
  });
  await page.waitForTimeout(2000);  // Wait longer for rendering
  
  // Check the actual HTML and text content
  const pageContent = await page.evaluate(() => {
    const allText = document.body.innerText;
    const boardSvg = document.querySelector('#boardSvg');
    const boardContent = boardSvg?.innerHTML || '';
    return {
      bodyHasMovement: allText.includes('Move Workers'),
      bodyHasConfirm: allText.includes('Confirm'),
      svgHasMovement: boardContent.includes('Move Workers'),
      svgHasConfirm: boardContent.includes('Confirm'),
      svgLength: boardContent.length,
      actionModeText: document.querySelector('#actionModeInfo')?.textContent
    };
  });
  
  console.log('Page content check:', pageContent);
  
  // Try to find the confirm button
  const confirmBtn = await page.$('#bridgeMovementConfirm');
  if (confirmBtn) {
    console.log('✓ Found confirm button!');
  } else {
    console.log('✗ Confirm button not found');
    // List all buttons
    const buttons = await page.locator('button').allTextContents();
    console.log('Buttons on page:', buttons.slice(0, 10));
  }
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await browser.close();
}
