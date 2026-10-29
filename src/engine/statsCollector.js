// =========================================================================
// THE STATS COLLECTOR — one place that knows what happened, and why.
// =========================================================================
//
// WHAT PROBLEM THIS SOLVES. Harnesses used to re-derive every number from the
// outside, by watching player scores move and guessing what caused the change.
// sim.mjs's VP attribution is the clearest example, and it is worth quoting
// because it is the reason this file exists:
//
//     else rec.vp[i].water += d;   // bridge/pagoda VP can only be a water reward
//
// That comment is a deduction, not a fact. It was true when it was written. The
// day any other rule pays VP during a bridge or a pagoda, every point it pays
// lands in the "water" column and the report still looks perfectly healthy. The
// engine knows the real answer at the moment it awards the points; nothing else
// ever will.
//
// So: the engine reports what it did, and harnesses read it. No inference.
//
// WHY A WeakMap AND NOT A PROPERTY ON gameState. Both would work for the
// simulation. Neither is free in the browser:
//
//   - src/ui/main.js JSON round-trips gameState for its undo snapshots. A
//     collector stored as a normal property survives that trip as a lifeless
//     data blob — same shape, no methods — and the next emit() would throw.
//   - src/ui/bug-report-capture.js reaches for structuredClone first, which
//     throws outright on an object holding functions.
//
// A WeakMap sidesteps both: the collector is not part of the state's shape, so
// nothing serialises it and nothing trips over it. It also answers the question
// Step 9 will ask — a cloned state has no collector, which is exactly right for
// a search rollout, where you do not want speculative play polluting the record.
//
// The bot already uses this pattern (`recentLayouts`), and Step 1 verified it
// does not leak between games. Same reasoning, same guarantee.
//
// COST WHEN UNUSED. One WeakMap lookup per emit, and no emit does anything if no
// collector was attached. The UI never attaches one.
// =========================================================================

/** gameState -> collector. Never enumerable, never serialised, never cloned. */
const collectors = new WeakMap();

// ---------------------------------------------------------------------------
// Event names. Constants rather than string literals so a typo is a crash at
// import rather than a metric that silently reads zero forever.
// ---------------------------------------------------------------------------

export const EV = Object.freeze({
  VP: 'vp',            // { playerId, amount, source }
  COINS: 'coins',      // { playerId, delta, reason, total }  — Step 5.9 fills this in
  ACTION: 'action',    // { playerId, type, turn }
  FESTIVAL: 'festival',// { callerId, islandId, size, ... }
  TURN: 'turn',        // { playerId, turn, options, mainKinds }
});

/**
 * Every source of victory points in the game, named the way the engine awards
 * them. If a new rule pays VP, it gets a new name here and an emit() at the
 * award site — it does NOT get folded into an existing bucket.
 */
export const VP_SOURCES = Object.freeze([
  'festivalCaller',    // the player who called the festival: their pieces + firefly
  'festivalPassive',   // everyone else's pieces on the island
  'festivalSorinBonus',// the caller's declining timing bonus (10/8/6/... by festival number)
  'publicGoal',
  'raceGoal',          // race-mode public goal (claimRaceGoal): 12 / 8 / 4 by space
  'privateGoal',
  'water',             // a 5VP or 7VP water-space lantern
  'chain',             // end-game island-group ladder — the whole of end-game
                       // island scoring since BAL-30 deleted the 'chainLongest'
                       // +15 for the largest group of all
]);

// ---------------------------------------------------------------------------

export function createStatsCollector() {
  const vp = new Map();          // playerId -> { source -> amount }
  const actions = new Map();     // playerId -> { type -> count }
  const festivals = [];
  const turns = [];
  const coinFlow = new Map();    // playerId -> { reason -> net }
  const peak = { inPlay: 0, byPlayer: new Map() };
  const raw = [];                // every event, if the caller asks for it

  let keepRaw = false;

  const bump = (map, playerId, key, amount) => {
    if (!map.has(playerId)) map.set(playerId, {});
    const row = map.get(playerId);
    row[key] = (row[key] || 0) + amount;
  };

  return {
    /** Turn on full event capture. Off by default — it is the expensive bit. */
    captureRaw(on = true) { keepRaw = on; return this; },

    record(event, payload) {
      if (keepRaw) raw.push({ event, ...payload });

      switch (event) {
        case EV.VP:
          if (payload.amount) bump(vp, payload.playerId, payload.source, payload.amount);
          break;
        case EV.ACTION:
          bump(actions, payload.playerId, payload.type, 1);
          break;
        case EV.FESTIVAL:
          festivals.push(payload);
          break;
        case EV.TURN:
          turns.push(payload);
          break;
        case EV.COINS:
          if (payload.delta) bump(coinFlow, payload.playerId, payload.reason || 'unknown', payload.delta);
          break;
        default:
          // An unknown event is a typo at a call site, and a collector that
          // shrugs at it is how a metric quietly reads zero for a month.
          throw new Error(`statsCollector: unknown event "${event}"`);
      }
    },

    /**
     * Peak coin tracking (stats-bot.md 5.7/5.8). Kept as its own entry point
     * rather than derived from EV.COINS because a peak has to be sampled from
     * the WHOLE table at the moment of every change — a per-player delta stream
     * cannot reconstruct when two players were both rich at once.
     */
    sampleCoins(playersCoins) {
      let total = 0;
      for (const [playerId, coins] of playersCoins) {
        total += coins;
        const best = peak.byPlayer.get(playerId) || 0;
        if (coins > best) peak.byPlayer.set(playerId, coins);
      }
      if (total > peak.inPlay) peak.inPlay = total;
    },

    // --- readers ----------------------------------------------------------
    vpFor(playerId) { return vp.get(playerId) || {}; },
    actionsFor(playerId) { return actions.get(playerId) || {}; },
    coinFlowFor(playerId) { return coinFlow.get(playerId) || {}; },
    get festivals() { return festivals; },
    get turns() { return turns; },
    get raw() { return raw; },
    peakCoinsInPlay() { return peak.inPlay; },
    peakCoinsFor(playerId) { return peak.byPlayer.get(playerId) || 0; },

    /** Per-player VP table in seat order, zero-filled across every source. */
    vpTable(playerCount) {
      return Array.from({ length: playerCount }, (_, i) => {
        const row = vp.get(i) || {};
        return Object.fromEntries(VP_SOURCES.map(s => [s, row[s] || 0]));
      });
    },
  };
}

// ---------------------------------------------------------------------------
// The seam
// ---------------------------------------------------------------------------

/** Attach a collector to a game. Called by createGame() when one is supplied. */
export function attachStats(gameState, collector) {
  if (collector) collectors.set(gameState, collector);
  return gameState;
}

/** The collector for this game, or null. */
export function getStats(gameState) {
  return collectors.get(gameState) || null;
}

/**
 * Report something to the collector, if there is one.
 *
 * Every call site in the engine is one line and costs a WeakMap lookup when no
 * collector is attached, which is every game played in the browser.
 */
export function emit(gameState, event, payload) {
  const collector = collectors.get(gameState);
  if (collector) collector.record(event, payload);
}
