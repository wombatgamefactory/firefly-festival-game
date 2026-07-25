import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

page.on('console', msg => {
  if (msg.text().includes('selectStartingLocation') || msg.text().includes('[main')) {
    console.log(msg.text());
  }
});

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
  await page.waitForTimeout(1000);
  
  // Click starting location
  await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    if (loc) {
      console.log('[TEST] About to click starting location');
      loc.click();
    }
  });
  
  await page.waitForTimeout(1500);
  
  // Check result
  const actionMode = await page.textContent('#actionModeInfo');
  console.log('[TEST] Final action mode:', actionMode?.trim().substring(0, 80));
  
  const hasDialog = await page.evaluate(() => {
    return document.body.textContent.includes('Move Workers Across Bridge');
  });
  console.log('[TEST] Has movement dialog:', hasDialog);
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await browser.close();
}
