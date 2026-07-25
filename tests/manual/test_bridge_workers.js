import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();

  // Capture console messages
  const consoleLogs = [];
  const page = await context.newPage();
  page.on('console', msg => {
    const text = msg.text();
    console.log(`[${msg.type()}] ${text}`);
    if (text.includes('worker') || text.includes('bridge') || text.includes('RENDERING')) {
      consoleLogs.push(text);
    }
  });

  // Navigate to game
  console.log('Opening game...');
  await page.goto('http://localhost:8080', { waitUntil: 'networkidle' });

  // Wait for setup screen and set up game
  console.log('Waiting for setup screen...');
  await page.waitForSelector('input[placeholder="Player 1"]', { timeout: 5000 });

  // Fill in player names
  await page.fill('input[placeholder="Player 1"]', 'Alice');
  await page.fill('input[placeholder="Player 2"]', 'Bob');

  // Select 2 players and start game
  console.log('Starting game...');
  await page.click('button:has-text("Start Game")');

  // Wait for game board to load
  await page.waitForSelector('[data-testid="gameboard"], svg', { timeout: 5000 });
  console.log('Game board loaded');

  // Wait a moment for initial render
  await page.waitForTimeout(500);

  // Click Bridge button
  console.log('Clicking Bridge button...');
  await page.click('button:has-text("Bridge")');
  await page.waitForTimeout(500);

  // Find an island with a worker and click it
  console.log('Looking for island to click...');
  const islands = await page.locator('[data-island-id]').all();
  console.log(`Found ${islands.length} islands`);

  if (islands.length > 0) {
    // Click first selectable island
    const firstIsland = islands[0];
    const islandId = await firstIsland.getAttribute('data-island-id');
    console.log(`Clicking island: ${islandId}`);
    await firstIsland.click();
    await page.waitForTimeout(500);
  }

  // Look for starting locations and click one
  const startingLocs = await page.locator('.ff-starting-location').all();
  console.log(`Found ${startingLocs.length} starting locations`);

  if (startingLocs.length > 0) {
    console.log('Clicking first starting location...');
    await startingLocs[0].click();
    await page.waitForTimeout(1000);
  }

  // Check if dialog appeared
  console.log('Checking for bridge movement dialog...');
  const workers = await page.locator('text=Workers').allTextContents();
  console.log(`Found worker count displays: ${workers}`);

  // Check console logs
  console.log('\n--- Key console messages ---');
  consoleLogs.forEach(log => console.log('  ' + log));

  await browser.close();
})().catch(console.error);
