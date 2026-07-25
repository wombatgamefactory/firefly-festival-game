import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: false });  // headless: false to see what's happening
const page = await browser.newPage();

const logs = [];
page.on('console', msg => {
  logs.push(msg.text());
  if (msg.text().includes('selectStartingLocation') || msg.text().includes('completeActionMode')) {
    console.log('[APP]', msg.text());
  }
});

try {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
  
  // Setup
  const player2HumanBtn = await page.$('[data-player="1"][data-type="human"]');
  if (player2HumanBtn) await player2HumanBtn.click();
  
  const startBtn = await page.$('#startButton');
  if (startBtn) await startBtn.click();
  await page.waitForTimeout(2000);
  
  await page.waitForSelector('.ff-action-buttons');
  
  // Click Bridge
  const bridgeBtn = await page.$('button[data-action="bridge"]');
  if (bridgeBtn) await bridgeBtn.click();
  await page.waitForTimeout(500);
  
  // Click S1
  await page.click('[data-island-id="S1"]');
  await page.waitForTimeout(500);
  
  // Wait for starting locations
  await page.waitForSelector('.ff-starting-location');
  
  console.log('Starting locations visible, attempting click...');
  
  // Get the location element and log its properties
  const locInfo = await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    return {
      exists: !!loc,
      visible: loc?.offsetHeight > 0,
      locationIndex: loc?.dataset.locationIndex,
      classes: loc?.className,
      clickHandler: !!loc?.onclick,
      hasEventListeners: !!loc?._clickListeners
    };
  });
  
  console.log('Location element info:', locInfo);
  
  // Try clicking with a longer timeout to ensure stability
  const locElement = await page.$('.ff-starting-location');
  if (locElement) {
    console.log('Found location element, scrolling into view...');
    await locElement.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    
    console.log('Clicking location element...');
    try {
      await locElement.click({ timeout: 10000 });
      console.log('Click completed (no timeout)');
    } catch (e) {
      console.log('Click timeout:', e.message);
      // Try JavaScript click as fallback
      await page.evaluate(() => {
        const loc = document.querySelector('.ff-starting-location');
        if (loc) loc.click();
      });
      console.log('Used JavaScript click instead');
    }
  }
  
  await page.waitForTimeout(2000);
  
  // Check action mode after click
  const actionMode = await page.textContent('#actionModeInfo');
  console.log('Action mode after click:', actionMode?.trim().substring(0, 50));
  
  // Check for movement dialog
  const hasDialog = await page.evaluate(() => {
    return !!document.body.textContent.includes('Move Workers Across Bridge');
  });
  
  console.log('Has movement dialog:', hasDialog);
  
  if (hasDialog) {
    console.log('SUCCESS!');
  }
  
  await page.screenshot({ path: 'debug_screenshot.png' });
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await page.waitForTimeout(2000);
  await browser.close();
}
