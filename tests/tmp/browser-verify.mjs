import { chromium } from 'playwright';
const b = await chromium.launch();
const pg = await b.newPage();
const errs = [];
pg.on('console', m => { if (m.type()==='error') errs.push('CONSOLE: '+m.text()); });
pg.on('pageerror', e => errs.push('PAGEERROR: '+e.message));

await pg.goto('http://localhost:8080/', { waitUntil:'networkidle' });
console.log('setup screen:', await pg.locator('#startButton').isVisible());

await pg.selectOption('#playerCount','2');
await pg.click('#startButton');
await pg.waitForTimeout(1500);

const islands = await pg.locator('[data-island-id]').count();
console.log('islands rendered:', islands);

// Open each side panel and capture what it says
for (const id of ['publicGoal','privateGoal','crow','fish']) {
  const btn = pg.locator(`[data-action="${id}"]`);
  if (await btn.count()) {
    await btn.first().click({ force:true });
    await pg.waitForTimeout(350);
    const txt = (await pg.locator('#actionPanel').innerText().catch(()=>'')) || '';
    console.log(`\n--- ${id} panel ---\n` + txt.split('\n').slice(0,14).join('\n'));
  }
}
await pg.screenshot({ path:'tests/tmp/verify-board.png', fullPage:true });
console.log('\nconsole/page errors:', errs.length ? errs : 'NONE');
await b.close();
