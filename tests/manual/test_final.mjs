import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

const logs = [];
page.on('console', msg => {
  logs.push(msg.text());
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
  
  // Check results
  const hasDialog = await page.evaluate(() => {
    return document.body.textContent.includes('Move Workers Across Bridge');
  });
  
  console.log('Has movement dialog:', hasDialog);
  
  // Check the logs
  const storedLogs = logs.filter(l => l.includes('storeBridge') || l.includes('RENDERING BRIDGE'));
  console.log('\nRelevant logs:');
  storedLogs.forEach(l => console.log('-', l));
  
  if (hasDialog) {
    console.log('\n✓✓✓ SUCCESS - MOVEMENT DIALOG FOUND ✓✓✓');
  }
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await browser.close();
}
