import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

const errors = [];
page.on('pageerror', err => {
  console.error('[PAGE ERROR]', err.message);
  errors.push(err);
});

page.on('console', msg => {
  if (msg.text().includes('completeActionMode')) {
    console.log(msg.text());
  }
});

try {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
  
  // Setup and trigger the action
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
    if (loc) loc.click();
  });
  
  await page.waitForTimeout(2000);
  
  if (errors.length > 0) {
    console.log('\nErrors encountered:');
    errors.forEach(e => console.log('-', e.message));
  } else {
    console.log('No page errors');
  }
  
} finally {
  await browser.close();
}
