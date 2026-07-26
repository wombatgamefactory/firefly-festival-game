import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const fails = [];
const ok = m => console.log(`PASS  ${m}`);
const bad = m => { fails.push(m); console.log(`FAIL  ${m}`); };

page.on('pageerror', e => bad(`page error: ${e.message}`));
page.on('dialog', async d => { console.log(`      [alert] ${d.message().split('\n')[0]}`); await d.dismiss(); });

await page.setViewportSize({ width: 1400, height: 900 });
await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });

const p2 = await page.$('[data-player="1"][data-type="human"]');
if (p2) await p2.click();
await page.click('#startButton');
await page.waitForSelector('button[data-action="bridge"]', { timeout: 5000 });

const mode = () => page.getAttribute('#actionModeInfo', 'data-action-mode');
const banner = () => page.textContent('#actionModeInfo');

// --- 1. Cancel button appears the moment a main action mode opens ------------
await page.click('button[data-action="bridge"]');
await page.waitForTimeout(200);
if (await mode() === 'bridge') ok('Bridge mode opens'); else bad(`Bridge mode did not open (${await mode()})`);
if (await page.locator('.ff-action-mode-cancel').count() === 1) ok('Cancel button is shown');
else bad('Cancel button missing from the bridge prompt');

// --- 2. Cancel gets you out --------------------------------------------------
await page.click('.ff-action-mode-cancel');
await page.waitForTimeout(200);
if (!(await mode())) ok('Cancel clears the mode'); else bad(`Cancel left mode = ${await mode()}`);
if (await page.locator('.ff-starting-location').count() === 0) ok('No stale bridge markers after cancel');
else bad('Starting-location markers survived the cancel');

// --- 3. Cancel works with an island already selected (the reported state) ----
await page.click('button[data-action="bridge"]');
await page.waitForTimeout(150);
const startIsland = await page.getAttribute('#boardSvg .ff-island-overlay', 'data-island-id');
await page.click(`#boardSvg [data-island-id="${startIsland}"]`);
await page.waitForTimeout(250);
const midBanner = await banner();
if (/Selected/.test(midBanner)) ok(`Island ${startIsland} selected mid-action`);
else bad(`Expected a "Selected ..." prompt, got: ${midBanner}`);
if (await page.locator('.ff-action-mode-cancel').count() === 1) ok('Cancel still offered mid-action');
else bad('Cancel disappeared once an island was picked');

// --- 4. Another action button now switches instead of being swallowed --------
// Whichever other action happens to be live in this position — on turn one that
// is usually a side action, since no worker has left a start island yet.
const other = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button[data-action]')]
    .find(b => !b.disabled && b.dataset.action !== 'bridge');
  return btn ? btn.dataset.action : null;
});
if (!other) {
  bad('No second action was enabled — cannot test switching');
} else {
  await page.click(`button[data-action="${other}"]`);
  await page.waitForTimeout(250);
  if (await mode() === other) ok(`Clicking ${other} mid-bridge switches to ${other} mode`);
  else bad(`${other} click did not switch mode (mode = ${await mode()})`);

  // Side actions open a MODAL over the action list, so leave via its own Cancel.
  const modal = await page.locator('#actionPanel .ff-panel-button').filter({ hasText: 'Cancel' });
  if (await modal.count()) await modal.first().click();
  else await page.click('.ff-action-mode-cancel');
  await page.waitForTimeout(250);
}

// --- 5. Pressing the lit button again toggles the mode off -------------------
await page.click('button[data-action="bridge"]');
await page.waitForTimeout(200);
await page.click(`#boardSvg [data-island-id="${startIsland}"]`);
await page.waitForTimeout(200);
await page.click('button[data-action="bridge"]');
await page.waitForTimeout(250);
if (!(await mode())) ok('Pressing the active action button again cancels it');
else bad(`Toggle-off failed (mode = ${await mode()})`);

// --- 6. Bridge button reflects affordability ---------------------------------
const state = await page.evaluate(() => {
  const el = document.querySelector('button[data-action="bridge"]');
  return { disabled: el.disabled, title: el.title };
});
console.log(`      bridge button: disabled=${state.disabled} title="${state.title}"`);

// --- 7. Bug report still reads the prompt cleanly ----------------------------
await page.click('button[data-action="bridge"]');
await page.waitForTimeout(150);
const captured = await page.evaluate(() => {
  const el = document.getElementById('actionModeInfo');
  const prompt = el.querySelector('.ff-action-mode-text') || el;
  return { text: prompt.textContent.trim(), whole: el.textContent.trim() };
});
if (!/Cancel$/.test(captured.text)) ok(`Report text excludes the button: "${captured.text}"`);
else bad(`Report text swallowed the button label: "${captured.text}"`);

await page.screenshot({ path: 'test-results/cancel-button.png' });
await browser.close();

console.log(`\n${fails.length ? `${fails.length} FAILURES` : 'All checks passed.'}`);
process.exit(fails.length ? 1 : 0);
