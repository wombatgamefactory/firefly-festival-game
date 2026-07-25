import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

const consoleLogs = [];
page.on('console', msg => {
  if (msg.text().includes('starting location') || msg.text().includes('Starting')) {
    console.log('[LOG]', msg.text());
    consoleLogs.push(msg.text());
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
  await page.waitForTimeout(1000);  // Give more time for render
  
  // Check console logs
  console.log('\nConsole logs after S1 click:');
  consoleLogs.forEach(log => console.log(log));
  
  // Check if starting locations are visible
  const locCount = await page.locator('.ff-starting-location').count();
  console.log(`\nStarting locations found: ${locCount}`);
  
  if (locCount > 0) {
    // Dispatch click
    await page.evaluate(() => {
      const loc = document.querySelector('.ff-starting-location');
      if (loc) loc.click();
    });
    
    await page.waitForTimeout(500);
    
    console.log('\nConsole logs after location click:');
    consoleLogs.slice(consoleLogs.length - 5).forEach(log => console.log(log));
    
    // Check action mode
    const actionMode = await page.textContent('#actionModeInfo');
    console.log('\nAction mode now:', actionMode?.trim().substring(0, 60));
  }
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await browser.close();
}
