// R12 UI check. A medium island's "recruit 2 workers" pagoda reward seats its
// workers on THAT island while it has room under the cap; whatever does not fit
// is prompted for on a start island. Both branches driven through the real UI.
import { chromium } from 'playwright';

const b = await chromium.launch();
const errs = [];

async function scenario(label, crowdWith) {
  const pg = await b.newPage();
  pg.on('pageerror', e => errs.push(`[${label}] ${e.message}`));
  pg.on('console', m => { if (m.type() === 'error') errs.push(`[${label}] ${m.text()}`); });

  await pg.goto('http://localhost:8080/', { waitUntil: 'networkidle' });
  await pg.selectOption('#playerCount', '2');
  await pg.click('#startButton');
  await pg.waitForTimeout(1200);

  // A medium recruit-2 island (cap 5) with P0's building worker on it, plus
  // however many opponent workers this scenario wants crowding it.
  const setup = await pg.evaluate((p1) => {
    const gs = window.fireflyUI?.getGameState?.() || window.gameState;
    const target = gs.board.islands.find(i => !i.isStarter && !gs.islands[i.id].isStarter);
    const st = gs.islands[target.id];
    st.tile = { isStarter: false, size: 'medium', vp: 3, image: 'island_medium_1.png',
                reward: { type: 'recruit', amount: 2 } };
    st.workers = { 0: 1 };
    if (p1) st.workers[1] = p1;
    window.fireflyUI?.refresh?.();
    return {
      islandId: target.id,
      starters: gs.board.islands.filter(i => gs.islands[i.id].isStarter).map(i => i.id),
      onIslandBefore: st.workers[0],
      totalBefore: Object.values(st.workers).reduce((a, c) => a + c, 0),
      supplyBefore: gs.players[0].workersInPersonalSupply,
    };
  }, crowdWith);

  console.log(`\n=== ${label} ===`);
  console.log('setup:', setup);

  await pg.locator('[data-action="pagoda"]').first().click();
  await pg.waitForTimeout(300);
  await pg.locator(`[data-island-id="${setup.islandId}"]`).first().click();
  await pg.waitForTimeout(600);

  const prompt = await pg.evaluate(() => {
    const modeInfo = document.getElementById('actionModeInfo');
    return {
      banner: modeInfo ? modeInfo.innerText.trim() : null,
      recruitData: modeInfo ? modeInfo.dataset.recruitData : null,
      panel: document.getElementById('actionPanel')?.innerText.trim() || null,
    };
  });
  console.log('prompt:', prompt.banner || '(no prompt)');
  if (prompt.recruitData && prompt.recruitData !== '{}') console.log('recruitData:', prompt.recruitData);
  if (prompt.panel) console.log('panel:\n' + prompt.panel);

  const mid = await pg.evaluate(id => {
    const gs = window.fireflyUI?.getGameState?.() || window.gameState;
    return {
      onIsland: gs.islands[id].workers[0] || 0,
      total: Object.values(gs.islands[id].workers).reduce((a, c) => a + (c || 0), 0),
      owed: gs.turnState.pendingStartIslandRecruit,
      supply: gs.players[0].workersInPersonalSupply,
    };
  }, setup.islandId);
  console.log('after the floor lands:', mid);

  // Clear any prompt by placing the overflow on the starters, alternating.
  const owedAtPrompt = JSON.parse(prompt.recruitData || '{}').count || 0;
  for (let i = 0; i < owedAtPrompt; i++) {
    await pg.locator(`[data-island-id="${setup.starters[i % 2]}"]`).first().click();
    await pg.waitForTimeout(400);
  }

  const after = await pg.evaluate(id => {
    const gs = window.fireflyUI?.getGameState?.() || window.gameState;
    return {
      onIsland: gs.islands[id].workers[0] || 0,
      islandTotal: Object.values(gs.islands[id].workers).reduce((a, c) => a + (c || 0), 0),
      starters: gs.board.islands.filter(i => gs.islands[i.id].isStarter)
        .map(i => ({ id: i.id, p0: gs.islands[i.id].workers[0] || 0 })),
      owed: gs.turnState.pendingStartIslandRecruit,
      supply: gs.players[0].workersInPersonalSupply,
      mode: document.getElementById('actionModeInfo')?.innerText.trim() || '(clear)',
    };
  }, setup.islandId);
  console.log('final:', after);
  console.log('total workers drawn from supply:', setup.supplyBefore - after.supply, '(expect 2)');
  await pg.close();
}

// Cap 5, P0 alone on it -> room for both, no prompt at all.
await scenario('room for both', 0);
// Cap 5, P0 + 3 opponents = 4 -> room for one, the other prompts.
await scenario('room for one (opponent crowding)', 3);
// Cap 5, P0 + 4 opponents = 5 -> full, both prompt.
await scenario('room for none', 4);

console.log('\nerrors:', errs.length ? errs : 'NONE');
await b.close();
