// Does the player display read 8 workers in supply at game start?
import { chromium } from 'playwright';
const b = await chromium.launch();
const pg = await b.newPage();
const errs = [];
pg.on('pageerror', e => errs.push(e.message));
pg.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

await pg.goto('http://localhost:8080/', { waitUntil: 'networkidle' });
await pg.selectOption('#playerCount', '2');
await pg.click('#startButton');
await pg.waitForTimeout(1200);

const state = await pg.evaluate(() => {
  const gs = window.fireflyUI?.getGameState?.() || window.gameState;
  return gs.players.map(p => ({
    name: p.name,
    supply: p.workersInPersonalSupply,
    onBoard: Object.values(gs.islands).reduce((s, i) => s + (i.workers[p.id] || 0), 0),
    total: p.workersInPersonalSupply
      + Object.values(gs.islands).reduce((s, i) => s + (i.workers[p.id] || 0), 0),
  }));
});
console.log('engine state:', state);

// The "Workers" stat tile in the player panel (board-render.js ~2862)
const tiles = await pg.locator('[class*="stat"], [class*="resource"], [class*="player"]').allInnerTexts();
const workerText = tiles.filter(t => /worker/i.test(t));
console.log('\nrendered panels mentioning workers:\n' + (workerText.slice(0, 2).join('\n---\n') || '(none found)'));

console.log('\nerrors:', errs.length ? errs : 'NONE');
await b.close();
