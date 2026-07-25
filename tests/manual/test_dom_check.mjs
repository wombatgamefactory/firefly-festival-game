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
  await page.click('[data-island-id="S1"]');
  
  // Click starting location
  await page.evaluate(() => {
    const loc = document.querySelector('.ff-starting-location');
    if (loc) loc.click();
  });
  await page.waitForTimeout(2000);
  
  // Check DOM
  const domCheck = await page.evaluate(() => {
    const allDivs = document.querySelectorAll('div');
    const dialogDiv = Array.from(allDivs).find(div => 
      div.textContent?.includes('Move Workers Across Bridge')
    );
    return {
      totalDivs: allDivs.length,
      foundDialog: !!dialogDiv,
      dialogBgColor: dialogDiv?.style?.background,
      dialogText: dialogDiv?.textContent?.substring(0, 100)
    };
  });
  
  console.log('DOM check:', domCheck);
  
  if (domCheck.foundDialog) {
    console.log('\n✓✓✓ DIALOG FOUND IN DOM ✓✓✓');
  }
  
} catch (e) {
  console.error('Error:', e.message);
} finally {
  await browser.close();
}
