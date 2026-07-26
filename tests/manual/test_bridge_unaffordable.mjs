// The reported scenario: a player with 0 coins presses Bridge.
// Before the fix the button was lit, the island accepted the click, and the
// mode then had no exit. After it, the button is dead and says why.
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const fails = [];
const ok = m => console.log(`PASS  ${m}`);
const bad = m => { fails.push(m); console.log(`FAIL  ${m}`); };

page.on('pageerror', e => bad(`page error: ${e.message}`));
const alerts = [];
page.on('dialog', async d => { alerts.push(d.message()); await d.dismiss(); });

await page.setViewportSize({ width: 1400, height: 900 });
await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });
const p2 = await page.$('[data-player="1"][data-type="human"]');
if (p2) await p2.click();
await page.click('#startButton');
await page.waitForSelector('button[data-action="bridge"]', { timeout: 5000 });

// Broke.
await page.evaluate(() => {
  window.fireflyUI.getGameState().players.forEach(p => { p.coins = 0; });
  window.fireflyUI.refresh();
});
await page.waitForTimeout(200);

const bridge = await page.evaluate(() => {
  const el = document.querySelector('button[data-action="bridge"]');
  return { disabled: el.disabled, title: el.title };
});
if (bridge.disabled) ok(`Bridge button is dead on 0 coins`);
else bad('Bridge button is still lit on 0 coins');
if (/cheapest bridge/.test(bridge.title)) ok(`Tooltip names the price: "${bridge.title}"`);
else bad(`Tooltip does not explain the shortfall: "${bridge.title}"`);

// Turn one: every worker is still on a start island, so the shortest route off
// one is 2 cells. Pay for exactly that and the button has to come back.
await page.evaluate(() => {
  window.fireflyUI.getGameState().players[0].coins = 2;
  window.fireflyUI.refresh();
});
await page.waitForTimeout(200);
const revived = await page.evaluate(() =>
  !document.querySelector('button[data-action="bridge"]').disabled);
if (revived) ok('Bridge button comes back once a bridge is affordable');
else bad('Bridge button stayed dead with an affordable bridge available');

// A source island with no buildable route is refused up front rather than
// opening a sub-mode with nothing clickable in it. Back to broke, and into
// bridge mode the only way left — the button is (correctly) dead, so this is
// the defence behind it, for any path that opens the mode anyway.
await page.evaluate(() => {
  window.fireflyUI.getGameState().players[0].coins = 0;
  window.fireflyUI.dispatch({ type: 'bridge' });
});
await page.waitForTimeout(200);
const nowhere = await page.evaluate(() => {
  const gs = window.fireflyUI.getGameState();
  // An island the player IS standing on — the only kind bridge mode offers.
  return gs.board.islands.map(i => i.id).find(id => gs.islands[id].workers[0] > 0);
});
if (await page.locator(`#boardSvg [data-island-id="${nowhere}"].ff-island-overlay--illegal`).count()) {
  ok(`${nowhere} is marked illegal on the board, not offered as a live choice`);
} else {
  bad(`${nowhere} is still highlighted as a buildable bridge source on 0 coins`);
}
await page.click(`#boardSvg [data-island-id="${nowhere}"]`);
await page.waitForTimeout(300);
const data = await page.evaluate(() => window.fireflyUI.getActionModeData());
if (data.fromIslandId) {
  bad(`${nowhere} was accepted as a bridge source despite having no route`);
} else if (alerts.some(a => /cannot start a bridge/i.test(a))) {
  ok(`A source island with no buildable route is refused: "${alerts.at(-1).split('\n').pop()}"`);
} else {
  bad(`Island click neither selected nor explained (alerts: ${JSON.stringify(alerts)})`);
}

// ...and the mode is still escapable afterwards.
if (await page.locator('.ff-action-mode-cancel').count() === 1) {
  await page.click('.ff-action-mode-cancel');
  await page.waitForTimeout(200);
  const cleared = await page.evaluate(() => window.fireflyUI.getActionMode());
  if (!cleared) ok('Cancel still gets the player out after a refusal');
  else bad(`Cancel left the mode at ${cleared}`);
} else {
  bad('No Cancel button after a refused island');
}

await browser.close();
console.log(`\n${fails.length ? `${fails.length} FAILURES` : 'All checks passed.'}`);
process.exit(fails.length ? 1 : 0);
