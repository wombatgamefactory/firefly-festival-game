import { chromium } from 'playwright';
const b=await chromium.launch(); const pg=await b.newPage();
const errs=[]; pg.on('pageerror',e=>errs.push(e.message));
pg.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
await pg.goto('http://localhost:8080/',{waitUntil:'networkidle'});
await pg.selectOption('#playerCount','2'); await pg.click('#startButton');
await pg.waitForTimeout(1200);

// Make the first private goal trivially true, then re-render
const info = await pg.evaluate(() => {
  const gs = window.fireflyUI?.getGameState?.() || window.gameState;
  const g = gs.players[0].privateGoals[0];
  g.condition = { metric: 'coins', op: '>=', value: 0 };
  window.fireflyUI?.refresh?.();
  return { title: g.title, vp: g.vp, coins: gs.players[0].coins, score: gs.players[0].score };
});
console.log('made met:', info);
await pg.waitForTimeout(400);
await pg.locator('[data-action="privateGoal"]').first().click();
await pg.waitForTimeout(400);
console.log('\n' + await pg.locator('#actionPanel').innerText());
console.log('\nclaim buttons:', await pg.locator('[data-panel-action="claimPrivateGoal"]').count());
console.log('buttons still carrying a reward choice:', await pg.locator('[data-panel-action="claimPrivateGoal"][data-reward]').count());

// Actually claim it and confirm VP only
await pg.locator('[data-panel-action="claimPrivateGoal"]:not(:disabled)').first().click();
await pg.waitForTimeout(600);
const after = await pg.evaluate(() => {
  const gs = window.fireflyUI?.getGameState?.() || window.gameState;
  return { coins: gs.players[0].coins, score: gs.players[0].score,
           owed: gs.turnState.pendingStartIslandRecruit, mode: !!document.querySelector('.ff-recruit-panel') };
});
console.log('\nafter claim:', after);
console.log(`score +${after.score-info.score} (expect +${info.vp}), coins +${after.coins-info.coins} (expect 0), recruits owed ${after.owed} (expect 0)`);
console.log('errors:', errs.length?errs:'NONE');
await b.close();
