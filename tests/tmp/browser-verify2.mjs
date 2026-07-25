import { chromium } from 'playwright';
const b = await chromium.launch();
const pg = await b.newPage();
const errs = [];
pg.on('console', m => { if (m.type()==='error') errs.push(m.text()); });
pg.on('pageerror', e => errs.push('PAGEERROR: '+e.message));
await pg.goto('http://localhost:8080/', { waitUntil:'networkidle' });
await pg.selectOption('#playerCount','2');
await pg.click('#startButton');
await pg.waitForTimeout(1200);

// Cancel out of any panel between opens, mimicking a real user
async function openPanel(id){
  const cancel = pg.locator('button:has-text("CANCEL"), button:has-text("Cancel")');
  if (await cancel.count()) await cancel.first().click().catch(()=>{});
  await pg.waitForTimeout(200);
  await pg.locator(`[data-action="${id}"]`).first().click();
  await pg.waitForTimeout(400);
  return (await pg.locator('#actionPanel').innerText().catch(()=>'')) || '';
}
console.log('--- CROW (opened cleanly) ---');
console.log((await openPanel('crow')).split('\n').slice(0,16).join('\n'));

console.log('\n--- does the crow button switch panels directly from another panel? ---');
await pg.locator('[data-action="privateGoal"]').first().click(); await pg.waitForTimeout(300);
await pg.locator('[data-action="crow"]').first().click(); await pg.waitForTimeout(400);
const t = await pg.locator('#actionPanel').innerText();
console.log('after privateGoal -> crow, panel starts with:', JSON.stringify(t.split('\n')[0]));

console.log('\nerrors:', errs.length?errs:'NONE');
await b.close();
