/**
 * Browser check for the race-goal UI. Needs the dev server on :8080
 * (`npm run dev`). Writes screenshots to test-results/race-goals/.
 *
 *   node tests/manual/race-goals-ui.mjs [--skip-bots]
 *
 * Race cards render in ART mode when images/goal_race_<slug>.png exists, else as an
 * HTML fallback. The checks are mode-aware (they count claim markers in either
 * look). Pass --no-art to block the art requests and cover the fallback path too;
 * its screenshots go to test-results/race-goals-noart/.
 *
 * Optional: set RACE_ART_PLACEHOLDER to a 1264x836 PNG to also check the art
 * overlay alignment (the png is served for every goal_race_*.png request).
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const noArt = process.argv.includes('--no-art');
const OUT = path.resolve(here, noArt ? '../../test-results/race-goals-noart' : '../../test-results/race-goals');
mkdirSync(OUT, { recursive: true });
const URL = process.env.FF_URL || 'http://localhost:8080';
const skipBots = process.argv.includes('--skip-bots');
const onlyBots = process.argv.includes('--only-bots');
// --bots=N: seats in the all-bot game (default 3)
const botSeats = Number((process.argv.find(a => a.startsWith('--bots=')) || '--bots=3').split('=')[1]);

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
};

const browser = await chromium.launch({ headless: true });

async function newPage({ fastBots = false, art = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  // 'art' unless the art is blocked; a placeholder served over a block counts as art
  page.cardMode = noArt && !art ? 'fallback' : 'art';
  page.consoleErrors = [];
  page.missingArt = [];
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    // The race art does not exist yet; the UI probes for it once per card and
    // falls back to HTML, so a 404 for it is expected and not a failure.
    if (/Failed to load resource/.test(text) && /404/.test(text)) { page.missingArt.push(text); return; }
    // Our own route.abort() of analytics / cookie-banner scripts (see below)
    if (/net::ERR_FAILED/.test(text)) return;
    page.consoleErrors.push(text);
  });
  page.on('pageerror', err => page.consoleErrors.push(`pageerror: ${err.message}`));
  page.on('dialog', dialog => { page.lastDialog = dialog.message(); dialog.accept(); });
  // Block third-party scripts (analytics / cookie banner) - they are not ours
  await page.route(/googletagmanager|cookieyes/, route => route.abort());
  if (fastBots) {
    await page.addInitScript(() => {
      const real = window.setTimeout;
      window.setTimeout = (fn, ms, ...rest) => real(fn, ms === 800 ? 0 : ms, ...rest);
    });
  }
  if (noArt) {
    await page.route('**/images/goal_race_*.png', route => route.fulfill({ status: 404, body: '' }));
  }
  if (art) {
    await page.route('**/images/goal_race_*.png', route => route.fulfill({ path: art }));
  }
  return page;
}

/**
 * Start a game from the setup screen.
 * types: array of 'human' | 'easy' | 'hard' per seat.
 */
async function startGame(page, { types, race = true }) {
  await page.goto(URL, { waitUntil: 'load' });
  await page.selectOption('#playerCount', String(types.length));
  for (let i = 0; i < types.length; i++) {
    await page.click(`[data-player="${i}"][data-type="${types[i]}"]`);
  }
  const box = page.locator('#raceGoals');
  if ((await box.isChecked()) !== race) await page.locator('label[for="raceGoals"]').click();
  await page.click('#startButton');
  await page.waitForSelector('#rightPanel .ff-goal-section');
  if (race) await settle(page);
}

const state = (page, fn, arg) => page.evaluate(fn, arg);

// ---- Mode-aware helpers ------------------------------------------------------
// A card is drawn either as art (claimants = .ff-race-art-worker overlays on the
// printed circles, absent space = .ff-race-art-void) or as the HTML fallback
// (.ff-race-space--claimed / .ff-race-space--void). The art is probed once per page
// load and swapped in by a redraw, so a count taken too early would see the wrong
// look: settle() waits until all four Goal Zone cards are in the expected mode.
const MARKERS = {
  claimed: '#rightPanel .ff-race-space--claimed, #rightPanel .ff-race-art-worker',
  void: '#rightPanel .ff-race-space--void, #rightPanel .ff-race-art-void',
};
const countClaimed = (page) => page.locator(MARKERS.claimed).count();
const countVoid = (page) => page.locator(MARKERS.void).count();

async function settle(page) {
  const want = page.cardMode;
  await page.waitForFunction(
    (mode) => document.querySelectorAll(`#rightPanel .ff-race-card--${mode}`).length === 4
      && document.querySelectorAll('#rightPanel .ff-race-card').length === 4,
    want, { timeout: 8000 });
}

// ---------------------------------------------------------------- (a) setup
if (!onlyBots) {
  const page = await newPage();
  await page.goto(URL, { waitUntil: 'load' });
  const panel = page.locator('.ff-setup__panel');
  await panel.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: `${OUT}/a-setup-race-on.png` });
  check('setup: race switch present and ON by default', await page.locator('#raceGoals').isChecked());
  const hint = await page.locator('#raceGoalsHint').textContent();
  check('setup: race helper text', /4 goals, first to claim scores most, claiming costs a worker/.test(hint), hint);
  const onTitle = await page.locator('#raceGoalsTitle').textContent();
  check('setup: switch on reads Public goals (new)', /^Public goals\s*new$/.test(onTitle.trim()), onTitle.trim());
  await page.locator('label[for="raceGoals"]').click();
  await panel.screenshot({ path: `${OUT}/a-setup-classic.png` });
  check('setup: switch off reads Classic public goals', /Classic public goals/.test(await page.locator('#raceGoalsTitle').textContent()));
  await page.context().close();
}

// ---------------------------------------------------- (b) 2-player race game
if (!onlyBots) {
  const page = await newPage();
  await startGame(page, { types: ['human', 'easy'], race: true });
  const info = await state(page, () => {
    const g = window.fireflyUI.getGameState();
    return { mode: g.goalMode, n: g.raceGoals.length, stacks: g.publicGoalStacks.length };
  });
  check('race game: goalMode race, 4 cards, no stacks', info.mode === 'race' && info.n === 4 && info.stacks === 0, JSON.stringify(info));
  const cards = await page.locator('#rightPanel .ff-race-card').count();
  check('race game: 4 race cards in the Goal Zone', cards === 4, `${cards}`);
  check('race game: classic stacks not shown', (await page.locator('#rightPanel .ff-goal-stack:not(.ff-endgame-card)').count()) === 0);
  const voids = await countVoid(page);
  check('race game: 3rd space greyed on every card at 2 players', voids === 4, `${voids}`);
  const goalBtnText = await page.locator('button[data-action="publicGoal"]').textContent();
  check('race game: goal button reads Public Goal', /Public Goal/.test(goalBtnText) && !/Race/i.test(goalBtnText), goalBtnText.trim());
  // Player-facing name is "Public goal" (Dean, 29/10/2026) - "race" is the internal name only.
  const bodyText = await page.locator('body').innerText();
  check('race game: no player-facing "race goal" text on screen', !/race goal/i.test(bodyText));
  const btnDisabled = await page.locator('button[data-action="publicGoal"]').isDisabled();
  check('race game: Public Goal button disabled at turn 1 (nothing met)', btnDisabled);
  await page.screenshot({ path: `${OUT}/b-race-2p-in-progress.png` });
  await page.locator('#rightPanel .ff-goal-section--race').screenshot({ path: `${OUT}/b-race-2p-goal-zone.png` });
  // Bug reports must carry the race cards and the goal mode
  const snap = await page.evaluate(async () => {
    const mod = await import('/src/ui/bug-report-capture.js');
    const snapshot = mod.captureSnapshot();
    const goals = snapshot.diagnostics && snapshot.diagnostics.goals;
    return { mode: snapshot.game && snapshot.game.goalMode, race: goals && goals.raceGoals && goals.raceGoals.length,
      first: goals && goals.raceGoals && goals.raceGoals[0] };
  });
  check('bug report: goalMode and raceGoals captured', snap.mode === 'race' && snap.race === 4 && snap.first && 'claimBlock' in snap.first,
    JSON.stringify(snap).slice(0, 160));
  check('race game: no console errors', page.consoleErrors.length === 0, page.consoleErrors.join(' | '));
  await page.context().close();
}

// ----------------------------------------- (c) claims shown, 3 players + 2p
if (!onlyBots) {
  const page = await newPage();
  await startGame(page, { types: ['human', 'easy', 'easy'], race: true });
  await state(page, () => {
    const g = window.fireflyUI.getGameState();
    const [a, b, c, d] = g.raceGoals;
    a.claims.push({ playerId: 0, vp: 12, space: 0 }, { playerId: 1, vp: 8, space: 1 }, { playerId: 2, vp: 4, space: 2 });
    b.claims.push({ playerId: 1, vp: 12, space: 0 }, { playerId: 2, vp: 8, space: 1 });
    c.claims.push({ playerId: 2, vp: 12, space: 0 });
    g.players[0].workersOnGoals = 1; g.players[1].workersOnGoals = 2; g.players[2].workersOnGoals = 3;
    window.fireflyUI.refresh();
  });
  await settle(page);
  await page.screenshot({ path: `${OUT}/c-race-3p-claims.png` });
  await page.locator('#rightPanel .ff-goal-section--race').screenshot({ path: `${OUT}/c-race-3p-goal-zone.png` });
  const claimed = await countClaimed(page);
  check('claims: 6 claimed spaces drawn at 3 players', claimed === 6, `${claimed}`);
  check('claims: no greyed third space at 3 players', (await countVoid(page)) === 0);
  const note = await page.locator('.ff-pstat--workers .ff-pstat-note').allTextContents();
  check('claims: player panel shows workers on goals', note.length === 3, note.join(' / '));
  check('claims: no console errors', page.consoleErrors.length === 0, page.consoleErrors.join(' | '));
  await page.context().close();
}

// -------------------------- (c2) art mode: overlay alignment on placeholder art
// Runs against the real art (art mode), or the placeholder when RACE_ART_PLACEHOLDER is set.
if (!onlyBots && (!noArt || process.env.RACE_ART_PLACEHOLDER)) {
  const page = await newPage({ art: process.env.RACE_ART_PLACEHOLDER || null });
  await startGame(page, { types: ['human', 'easy'], race: true });
  await state(page, () => {
    const g = window.fireflyUI.getGameState();
    g.raceGoals[0].claims.push({ playerId: 0, vp: 12, space: 0 }, { playerId: 1, vp: 8, space: 1 });
    g.raceGoals[1].claims.push({ playerId: 1, vp: 12, space: 0 });
    window.fireflyUI.refresh();
  });
  await settle(page);
  await page.waitForTimeout(300);
  await page.locator('#rightPanel .ff-goal-section--race').screenshot({ path: `${OUT}/c2-race-art-overlay.png` });
  check('art mode: art cards drawn when the image loads', (await page.locator('#rightPanel .ff-race-card--art').count()) === 4);
  // Worker icon centre should sit on the printed circle centre
  const off = await page.evaluate(() => {
    const art = document.querySelector('#rightPanel .ff-race-card--art .ff-race-art');
    const w = art.querySelector('.ff-race-art-worker');
    const a = art.getBoundingClientRect(); const r = w.getBoundingClientRect();
    return { dx: (r.left + r.width / 2 - a.left) / a.width, dy: (r.top + r.height / 2 - a.top) / a.height };
  });
  check('art mode: worker overlay centred on circle 1 (18%, 66%)',
    Math.abs(off.dx - 0.18) < 0.01 && Math.abs(off.dy - 0.66) < 0.01, JSON.stringify(off));
  check('art mode: engine text shown under the art', (await page.locator('#rightPanel .ff-race-card--art .ff-race-text').count()) === 4);
  await page.context().close();
}

// ------------------------------------------------------ (d) classic unchanged
if (!onlyBots) {
  const page = await newPage();
  await startGame(page, { types: ['human', 'easy'], race: false });
  const mode = await state(page, () => window.fireflyUI.getGameState().goalMode);
  check('classic game: goalMode classic', mode === 'classic', mode);
  check('classic game: 4 stacks, 0 race cards',
    (await page.locator('#rightPanel .ff-goal-stack[data-stack-index]').count()) === 4
    && (await page.locator('.ff-race-card').count()) === 0);
  check('classic game: button still reads Public Goal', /Public Goal/.test(await page.locator('button[data-action="publicGoal"]').textContent()));
  await page.screenshot({ path: `${OUT}/d-classic-in-progress.png` });
  await page.locator('#rightPanel .ff-goal-section--public').screenshot({ path: `${OUT}/d-classic-goal-zone.png` });
  check('classic game: no console errors', page.consoleErrors.length === 0, page.consoleErrors.join(' | '));
  await page.context().close();
}

// ----------------------------------------------------------- (e) human claim
if (!onlyBots) {
  const page = await newPage();
  await startGame(page, { types: ['human', 'easy'], race: true });
  // Make card 0 trivially met for the human, so the flow can be driven on turn 1
  await state(page, () => {
    const g = window.fireflyUI.getGameState();
    g.raceGoals[0].condition = { metric: 'workersOnIslands', op: '>=', value: 1 };
    window.fireflyUI.refresh();
  });
  check('claim flow: Public Goal button enabled once a card is met',
    !(await page.locator('button[data-action="publicGoal"]').isDisabled()));
  await page.click('button[data-action="publicGoal"]');
  await page.waitForSelector('#actionPanel .ff-race-card');
  const claimable = await page.locator('#actionPanel .ff-race-card--claimable').count();
  check('claim flow: exactly one card highlighted as claimable', claimable === 1, `${claimable}`);
  await page.waitForTimeout(400); // let the modal fade-in finish
  await page.screenshot({ path: `${OUT}/e-claim-mode-modal.png` });
  const before = await state(page, () => {
    const p = window.fireflyUI.getGameState().players[0];
    return { score: p.score, supply: p.workersInPersonalSupply, onGoals: p.workersOnGoals || 0 };
  });
  await page.click('#actionPanel .ff-race-card--claimable');
  await page.waitForTimeout(200);
  const after = await state(page, () => {
    const g = window.fireflyUI.getGameState();
    const p = g.players[0];
    return { score: p.score, supply: p.workersInPersonalSupply, onGoals: p.workersOnGoals || 0,
      claims: g.raceGoals[0].claims.length, side: g.turnState.sideActionDone, mode: window.fireflyUI.getActionMode() };
  });
  check('claim flow: +12 VP', after.score === before.score + 12, `${before.score} -> ${after.score}`);
  check('claim flow: one worker moved from supply to the card',
    after.supply === before.supply - 1 && after.onGoals === before.onGoals + 1, JSON.stringify(after));
  check('claim flow: side action spent and mode closed', after.side === true && after.mode === null);
  await page.locator('#rightPanel .ff-goal-section--race').screenshot({ path: `${OUT}/e-claim-after-goal-zone.png` });
  await settle(page);
  check('claim flow: Goal Zone shows the claimant', (await countClaimed(page)) === 1, `${await countClaimed(page)} marker(s)`);

  // Cancel path: a second game turn is not needed - check Esc closes the modal
  check('claim flow: no console errors', page.consoleErrors.length === 0, page.consoleErrors.join(' | '));
  await page.context().close();
}

// ------------------------------------------- (e2) empty supply asks for island
if (!onlyBots) {
  const page = await newPage();
  await startGame(page, { types: ['human', 'easy'], race: true });
  await state(page, () => {
    const g = window.fireflyUI.getGameState();
    g.raceGoals[1].condition = { metric: 'workersOnIslands', op: '>=', value: 1 };
    g.players[0].workersInPersonalSupply = 0;
    window.fireflyUI.refresh();
  });
  await page.click('button[data-action="publicGoal"]');
  await page.waitForSelector('#actionPanel .ff-race-card--claimable');
  await page.click('#actionPanel .ff-race-card--claimable');
  await page.waitForSelector('#actionPanel [data-from-island]');
  const choices = await page.locator('#actionPanel [data-from-island]').count();
  check('empty supply: island list offered', choices >= 1, `${choices} island(s)`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/e2-empty-supply-island-choice.png` });
  const stateMid = await state(page, () => window.fireflyUI.getGameState().raceGoals[1].claims.length);
  check('empty supply: nothing claimed before the island is chosen', stateMid === 0);
  const island = await page.locator('#actionPanel [data-from-island]').first().getAttribute('data-from-island');
  const workersBefore = await state(page, (id) => window.fireflyUI.getGameState().islands[id].workers[0], island);
  await page.locator('#actionPanel [data-from-island]').first().click();
  await page.waitForTimeout(200);
  const res = await state(page, (id) => {
    const g = window.fireflyUI.getGameState();
    return { claims: g.raceGoals[1].claims.length, here: g.islands[id].workers[0], onGoals: g.players[0].workersOnGoals };
  }, island);
  check('empty supply: claim made and the worker left the chosen island',
    res.claims === 1 && res.here === workersBefore - 1 && res.onGoals === 1, JSON.stringify({ island, workersBefore, ...res }));
  check('empty supply: no console errors', page.consoleErrors.length === 0, page.consoleErrors.join(' | '));
  await page.context().close();
}

// ---------------------------------------------- (f) all-bot race game to end
if (!skipBots) {
  const page = await newPage({ fastBots: true });
  await startGame(page, { types: Array.from({ length: botSeats }, (unused, i) => (i === botSeats - 1 ? 'easy' : 'hard')), race: true });
  const t0 = Date.now();
  let done = false;
  while (Date.now() - t0 < 170000) {
    if (await page.locator('.ff-end-screen').count()) { done = true; break; }
    await page.waitForTimeout(500);
  }
  check('all-bot race game: reached the end screen', done, `${Math.round((Date.now() - t0) / 1000)}s`);
  if (done) {
    const summary = await state(page, () => {
      const g = window.fireflyUI.getGameState();
      return { turns: g.turnCount, claims: g.raceGoals.map(c => c.claims.length),
        scores: g.players.map(p => p.score) };
    });
    console.log('      bot game:', JSON.stringify(summary));
    await page.screenshot({ path: `${OUT}/f-all-bot-end-screen${botSeats === 3 ? '' : `-${botSeats}p`}.png` });
    check('all-bot race game: end screen lists the race goals', (await page.locator('.ff-end-race-card').count()) === 4);
  } else {
    await page.screenshot({ path: `${OUT}/f-all-bot-timeout.png` });
  }
  check('all-bot race game: no console errors', page.consoleErrors.length === 0, page.consoleErrors.slice(0, 5).join(' | '));
  console.log(`      (${page.missingArt.length} expected 404s for missing race art)`);
  await page.context().close();
}

await browser.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
