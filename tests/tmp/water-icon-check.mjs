import { chromium } from 'playwright';
const b = await chromium.launch();
const pg = await b.newPage();
const errs=[]; pg.on('pageerror',e=>errs.push(e.message));
pg.on('console',m=>{ if(m.type()==='error') errs.push(m.text()); });
await pg.goto('http://localhost:8080/',{waitUntil:'networkidle'});
await pg.selectOption('#playerCount','2');
await pg.click('#startButton');
await pg.waitForTimeout(1200);

const count = () => pg.locator('[data-reward-type]').count();
const before = await count();

// Drive the engine directly through the page's own game state, then re-render,
// so we test the renderer rather than the click plumbing.
const res = await pg.evaluate(async () => {
  const eng = await import('/src/engine/game.js');
  const gs = window.fireflyUI?.getGameState?.() || window.gameState;
  if (!gs) return { err: 'no game state exposed' };
  // find a connection P0 can build that crosses a reward cell
  const acts = eng.getValidActions(gs, 0).filter(a => a.type === 'bridge');
  for (const a of acts) {
    const hit = a.cells.filter(c => gs.board.waterBonuses.some(w => w.x===c.x && w.y===c.y));
    if (hit.length) {
      eng.buildBridge(gs, a.connectionId, [], a.cells);
      return { conn: a.connectionId, rewardCells: hit.length };
    }
  }
  return { err: 'no reward-crossing bridge available at setup' };
});
console.log('build result:', res);
if (!res.err) {
  await pg.evaluate(() => window.fireflyUI?.refresh?.());
  await pg.waitForTimeout(500);
  const after = await count();
  console.log(`reward icons: ${before} -> ${after}  (expected drop of ${res.rewardCells})`);
  console.log(after === before - res.rewardCells ? 'PASS' : 'FAIL');
}
console.log('errors:', errs.length?errs:'NONE');
await b.close();
