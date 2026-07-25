import { chromium } from 'playwright';
const b=await chromium.launch(); const pg=await b.newPage();
const errs=[]; pg.on('pageerror',e=>errs.push(e.message));
pg.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
await pg.goto('http://localhost:8080/',{waitUntil:'networkidle'});
await pg.selectOption('#playerCount','2'); await pg.click('#startButton');
await pg.waitForTimeout(1200);
await pg.locator('[data-action="privateGoal"]').first().click();
await pg.waitForTimeout(400);
console.log(await pg.locator('#actionPanel').innerText());
console.log('\nclaim buttons per goal:', await pg.locator('[data-panel-action="claimPrivateGoal"]').count(), '(2 goals in hand => expect 2)');
console.log('any button still offering coins/recruit:',
  await pg.locator('[data-panel-action="claimPrivateGoal"][data-reward]').count());
console.log('errors:', errs.length?errs:'NONE');
await b.close();
