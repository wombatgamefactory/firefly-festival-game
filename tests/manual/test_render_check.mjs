import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

page.on('console', msg => {
  if (msg.text().includes('RENDERING BRIDGE') || msg.text().includes('Checking bridge movement')) {
    console.log('[LOG]', msg.text());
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
  await page.waitForTimeout(500);
  
  // Click starting location
  await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    if (loc) loc.click();
  });
  await page.waitForTimeout(2000);
  
  const actionMode = await page.textContent('#actionModeInfo');
  console.log('Action mode:', actionMode?.trim());
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await browser.close();
}
