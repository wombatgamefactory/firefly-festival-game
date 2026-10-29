/**
 * Bug report capture — the evidence bundle behind the "Report a bug" button.
 *
 * WHY THIS EXISTS
 * ---------------
 * The two complaints that keep coming back are "I felt I should be able to call
 * a festival but the option wasn't offered" and "I couldn't build a bridge".
 * Both are questions about the RULES as the engine read them at that instant,
 * and both are unanswerable from a screenshot: the three festival requirements of
 * §5.4 and the five bridge requirements of §5.1 are all invisible on the board.
 * So the report does not just dump state — it runs every one of those checks for
 * the reporting player and writes the answer down in plain English, per island
 * and per connection. A report should settle the argument without anyone having
 * to reconstruct the game.
 *
 * THREE HARD PROMISES
 * -------------------
 * 1. It never throws. A bug report about a crash is produced when the state is
 *    already half-broken, so every section sits in its own try/catch and a
 *    failed section becomes `{ error: '...' }` rather than taking the report
 *    down with it. Losing one section is a nuisance; losing the report is the
 *    whole feature.
 * 2. It never mutates the game state. Everything is computed against a
 *    JSON round-trip clone — the same round-trip the undo stack uses, so the
 *    state is already known to survive it — and the live object is never passed
 *    to an engine helper.
 * 3. Its output is JSON.stringify-safe. No functions, no DOM nodes, no circular
 *    references. The whole snapshot is round-tripped once at the end, which
 *    proves it rather than assuming it.
 */

import {
  getValidActions,
  getBridgeCells,
  getBridgeLanes,
  countBridgesOnIsland,
  getIslandPieceCounts,
  getRaceGoalClaimBlock,
} from '../engine/game.js';
import {
  ISLAND_SIZES,
  MAIN_ACTIONS,
  PROSPERITY,
  LUCKY_FISH_COSTS,
  MAX_BRIDGES_PER_CONNECTION,
} from '../engine/rules.js';
import { getIslandName, getWaterBonus } from '../engine/boards.js';
import { describeProgress } from '../engine/goal-conditions.js';
import { getFestivalBlockReason, getPagodaBlockReason } from './board-render.js';

/**
 * `getActionUnavailableReason` is being made public by a parallel change to
 * board-render.js, so it is read off the MODULE NAMESPACE rather than imported
 * by name. A named import of an export that is not there yet is a link-time
 * error in ES modules — it would not degrade this one diagnostic section, it
 * would refuse to load main.js and take the whole game down with it. Reading it
 * from the namespace at call time turns that rollout skew into a single missing
 * field. The two block-reason helpers above are already exported, so they are
 * imported normally.
 */
import * as boardRender from './board-render.js';

/** Bump this whenever the report shape changes, so old reports stay readable. */
export const REPORT_SCHEMA_VERSION = 1;

/**
 * Ring buffers are bounded at 60 entries each. A long game can run to hundreds
 * of actions and the finished report is expected to fit in localStorage next to
 * the undo stack, so the logs keep the recent past — which is where the bug is —
 * rather than the whole game.
 */
const LOG_LIMIT = 60;

/** Depth and size caps for the sanitiser, so one fat object cannot bloat a report. */
const MAX_DEPTH = 5;
const MAX_ARRAY = 50;
const MAX_STRING = 2000;

/** The four MAIN-action buttons, in the order they are drawn. */
const MAIN_ACTION_IDS = [
  MAIN_ACTIONS.BUILD_BRIDGE,
  MAIN_ACTIONS.BUILD_PAGODA,
  MAIN_ACTIONS.MOVE_3,
  MAIN_ACTIONS.HOLD_FESTIVAL,
];

/**
 * The side-action BUTTON ids, which are deliberately not rules.js's
 * SIDE_ACTIONS. That constant is the rulebook's coarser view — one 'goal' entry
 * covering both goal cards. The UI splits them into three buttons, and it is the
 * BUTTONS the player is complaining about, so the button ids are what
 * getActionUnavailableReason() is keyed on and what is listed here.
 */
// BAL-29 added 'prosperity' — the Lucky Fish's second destination, spending the
// same one side action as the rest.
const SIDE_ACTION_IDS = ['privateGoal', 'publicGoal', 'fish', 'prosperity'];

const ACTION_BUTTON_IDS = [...MAIN_ACTION_IDS, ...SIDE_ACTION_IDS];

// ---------------------------------------------------------------------------
// Module state: the state provider, the two ring buffers, the capture guard
// ---------------------------------------------------------------------------

let stateProvider = null;
let actionLog = [];
let eventLog = [];
let errorCaptureInstalled = false;

/**
 * main.js calls this once at start-up with a closure over its module-level UI
 * state. A closure rather than a snapshot object because the UI state changes on
 * every click and the report has to see it as it is AT CAPTURE TIME, not as it
 * was when the button was wired up.
 */
export function registerStateProvider(fn) {
  stateProvider = typeof fn === 'function' ? fn : null;
}

/**
 * Record one player action. Called from main.js on every action, so it must be
 * cheap and must never throw — a logging failure that killed a turn would be a
 * far worse bug than the one being reported.
 *
 * entry: { type, playerId, playerName, turnCount, detail }
 */
export function recordAction(entry) {
  try {
    const row = entry && typeof entry === 'object' ? entry : { type: String(entry) };
    pushBounded(actionLog, {
      at: nowIso(),
      type: row.type != null ? String(row.type) : 'unknown',
      playerId: row.playerId ?? null,
      playerName: row.playerName != null ? String(row.playerName) : null,
      turnCount: typeof row.turnCount === 'number' ? row.turnCount : null,
      detail: safeValue(row.detail),
    });
  } catch (e) {
    // Deliberately silent: see above.
  }
}

/**
 * Record a generic log line. `kind` is 'error' | 'warn' | 'info' | 'ui'.
 * Anything else is kept verbatim rather than rejected — an unexpected kind is
 * still evidence.
 */
export function recordEvent(kind, message, detail) {
  try {
    pushBounded(eventLog, {
      at: nowIso(),
      kind: kind != null ? String(kind) : 'info',
      message: truncate(stringifyMessage(message)),
      detail: safeValue(detail),
    });
  } catch (e) {
    // Deliberately silent: see recordAction().
  }
}

export function getActionLog() {
  return actionLog.slice();
}

export function getEventLog() {
  return eventLog.slice();
}

/**
 * Start listening for the failures the player will not think to describe.
 *
 * Both console methods still CALL THROUGH to the original. Swallowing them would
 * make the devtools console lie, and the console is the first place anyone looks
 * when a report says "it just stopped".
 *
 * Idempotent, because main.js may reasonably call it from both start-up and a
 * later re-init; double-wrapping console.error would log every line twice and
 * double-count it in the ring buffer.
 */
export function installErrorCapture() {
  if (errorCaptureInstalled) return;
  errorCaptureInstalled = true;

  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('error', (event) => {
        recordEvent('error', event && event.message ? event.message : 'window error', {
          source: event && event.filename ? event.filename : null,
          line: event && typeof event.lineno === 'number' ? event.lineno : null,
          column: event && typeof event.colno === 'number' ? event.colno : null,
          stack: event && event.error && event.error.stack ? String(event.error.stack) : null,
        });
      });

      window.addEventListener('unhandledrejection', (event) => {
        const reason = event ? event.reason : null;
        recordEvent('error', `Unhandled promise rejection: ${stringifyMessage(reason)}`, {
          stack: reason && reason.stack ? String(reason.stack) : null,
        });
      });
    }
  } catch (e) {
    // A host that refuses listeners still gets console capture below.
  }

  try {
    if (typeof console !== 'undefined') {
      wrapConsole('error');
      wrapConsole('warn');
    }
  } catch (e) {
    // Nothing more to do — capture is best-effort by design.
  }
}

/** Wrap one console method so it logs to the ring buffer AND still prints. */
function wrapConsole(method) {
  const original = console[method];
  if (typeof original !== 'function') return;

  console[method] = function (...args) {
    try {
      recordEvent(method === 'error' ? 'error' : 'warn', args.map(stringifyMessage).join(' '), {
        args: args.map(safeValue),
      });
    } catch (e) {
      // never let logging break logging
    }
    return original.apply(console, args);
  };
}

// ---------------------------------------------------------------------------
// THE MAIN ENTRY
// ---------------------------------------------------------------------------

/**
 * Take a full diagnostic snapshot of the game and the UI right now.
 * Returns a plain, JSON.stringify-safe object. Never throws.
 */
export function captureSnapshot() {
  const snapshot = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    id: makeReportId(),
    createdAt: nowIso(),
    app: section(() => captureApp(), 'app'),
    // The player's own words are merged in later by buildBugReport(); the keys
    // exist from the start so the shape of a report never depends on whether the
    // form was filled in.
    report: { title: '', category: '', description: '', expected: '', actual: '' },
    game: null,
    ui: section(() => captureUi(), 'ui'),
    diagnostics: null,
    actionLog: getActionLog(),
    eventLog: getEventLog(),
    // buildBugReport() fills this from the live #boardSvg when the reporter asks
    // for it. Kept out of the snapshot by default: the markup is large and most
    // reports are answered by `diagnostics` alone.
    boardSvg: null,
  };

  let live = null;
  try {
    live = stateProvider ? stateProvider() : null;
  } catch (e) {
    snapshot.ui = { error: String(e) };
  }

  const liveState = live && live.gameState ? live.gameState : null;

  if (!liveState) {
    // The setup screen is a legitimate place to report a bug from, so this is a
    // valid report and not an error state.
    snapshot.game = null;
    snapshot.diagnostics = { unavailable: 'No game in progress' };
    return toJsonSafeResult(snapshot);
  }

  // TWO clones, taken before anything else touches the state. `reportState` is
  // what gets written into the report; `workState` is what the engine helpers
  // below are pointed at. Splitting them means that even if some helper were to
  // mutate its argument one day, the state we REPORT is still exactly what the
  // game had — the report can never quietly rewrite the evidence.
  let reportState = null;
  let workState = null;
  try {
    reportState = deepClone(liveState);
    workState = deepClone(liveState);
  } catch (e) {
    snapshot.game = { error: `Could not clone game state: ${String(e)}` };
    snapshot.diagnostics = { error: `Could not clone game state: ${String(e)}` };
    return toJsonSafeResult(snapshot);
  }

  snapshot.game = section(() => captureGame(reportState), 'game');
  snapshot.ui = section(() => ({ ...captureUi(), ...captureUiFromProvider(live) }), 'ui');
  snapshot.diagnostics = section(() => captureDiagnostics(workState), 'diagnostics');

  return toJsonSafeResult(snapshot);
}

/**
 * Merge the reporter's typed fields into a snapshot taken earlier.
 *
 * Separate from captureSnapshot() on purpose: the snapshot is taken the INSTANT
 * the player hits "Report a bug", before the modal opens, so the state recorded
 * is the state they were looking at and not the state after they spent two
 * minutes typing (and, in an AI game, after two more turns went by).
 *
 * Pure with respect to its arguments — it copies rather than edits. The one
 * outside thing it touches is the DOM, and only to read the board markup when
 * `includeBoardSvg` is set.
 */
export function buildBugReport(snapshot, userInput) {
  const base = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const input = userInput && typeof userInput === 'object' ? userInput : {};

  const merged = {
    ...base,
    report: {
      title: asText(input.title),
      category: asText(input.category),
      description: asText(input.description),
      expected: asText(input.expected),
      actual: asText(input.actual),
    },
    boardSvg: base.boardSvg ?? null,
  };

  if (input.includeBoardSvg) {
    merged.boardSvg = section(() => captureBoardSvg(), 'boardSvg');
  }

  return toJsonSafeResult(merged);
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

/** Browser and viewport facts. A layout bug is usually a viewport bug. */
function captureApp() {
  const hasWindow = typeof window !== 'undefined';
  const nav = hasWindow && window.navigator ? window.navigator : null;
  const scr = hasWindow && window.screen ? window.screen : null;

  return {
    url: hasWindow && window.location ? String(window.location.href) : null,
    userAgent: nav && nav.userAgent ? String(nav.userAgent) : null,
    language: nav && nav.language ? String(nav.language) : null,
    // `platform` is deprecated but still the quickest read on Windows vs Mac vs
    // iPad, which is exactly the split the responsive board layout cares about.
    platform: nav && nav.platform ? String(nav.platform) : null,
    viewport: {
      w: hasWindow ? window.innerWidth ?? null : null,
      h: hasWindow ? window.innerHeight ?? null : null,
      dpr: hasWindow ? window.devicePixelRatio ?? null : null,
    },
    screen: {
      w: scr ? scr.width ?? null : null,
      h: scr ? scr.height ?? null : null,
    },
  };
}

/** The half of the UI state that lives in the DOM rather than in main.js. */
function captureUi() {
  return { actionModeInfo: captureActionModeInfo() };
}

/**
 * The banner above the action list is the game telling the player what it is
 * waiting for. When a player says "I clicked Bridge and nothing happened", this
 * field usually says the game was still in `move3` and swallowed the click.
 */
function captureActionModeInfo() {
  if (typeof document === 'undefined') return { mode: null, text: null };

  const el = document.getElementById('actionModeInfo');
  if (!el) return { mode: null, text: null };

  // The banner carries a Cancel button for the modes that can be abandoned, so
  // read the prompt's own span when it is there — otherwise every report of a
  // cancellable mode would have "Cancel" glued to the end of the prompt.
  const prompt = el.querySelector('.ff-action-mode-text') || el;

  return {
    mode: (el.dataset && el.dataset.actionMode) || null,
    text: prompt.textContent != null ? truncate(String(prompt.textContent)).trim() : null,
    // Whether the player had a way out of this mode when they filed the report.
    // "I was stuck" is only a bug if this is false.
    cancellable: !!el.querySelector('.ff-action-mode-cancel'),
  };
}

/** The half of the UI state main.js holds in module-level variables. */
function captureUiFromProvider(live) {
  return {
    currentActionMode: live.currentActionMode ?? null,
    actionModeData: safeValue(live.actionModeData),
    bridgeMovementMode: safeValue(live.bridgeMovementMode),
    move3Mode: safeValue(live.move3Mode),
    recruitMode: safeValue(live.recruitMode),
    isProcessing: !!live.isProcessing,
    undoStackDepth: typeof live.undoStackDepth === 'number' ? live.undoStackDepth : null,
  };
}

/** The headline game facts, plus the complete state for anyone who wants to replay it. */
function captureGame(state) {
  const current = state.players[state.currentPlayerIndex] || null;

  return {
    boardName: state.board ? state.board.name : null,
    goalMode: state.goalMode || 'classic',
    playerCount: state.players.length,
    turnCount: state.turnCount,
    gamePhase: state.gamePhase,
    currentPlayerIndex: state.currentPlayerIndex,
    currentPlayer: current
      ? {
          id: current.id,
          name: current.name,
          isHuman: !!current.isHuman,
          color: current.color,
          aiDifficulty: current.aiDifficulty ?? null,
        }
      : null,
    gameOver: !!state.gameOver,
    gameOverReason: state.gameOverReason ?? null,
    endGameTriggered: !!state.endGameTriggered,
    // BAL-27: table turns still owed in the final round. "The game ended too
    // early / too late" is now a question about this number, and it is not
    // reconstructable from turnCount alone.
    finalTurnsRemaining: state.finalTurnsRemaining ?? null,
    sorinSupply: state.sorinSupply,
    // BAL-27: seals taken from the unlimited reserve after the supply emptied.
    sorinFromReserve: state.sorinFromReserve ?? 0,
    // Position on the Sōrin Bonus ladder. Not derivable from sorinSupply once
    // the supply bottoms out, so it has to be captured in its own right for a
    // "why did my festival only pay N?" report to be answerable.
    festivalsHeld: state.festivalsHeld ?? 0,
    // How many fish each player owns (BAL-17: always 3 now, but private goals #26
    // and #28 are written against it).
    fishOwned: (state.players || []).map(p => (p ? (p.fishMax ?? null) : null)),
    // turnState carries `mainActionDone`, which is the gate on BAL-19's Take
    // Coins (§5.5) and the first thing to check when that button was refused.
    turnState: deepClone(state.turnState || {}),
    // Already a clone (see captureSnapshot), so this is the whole state and it
    // is nobody else's object.
    state,
  };
}

/**
 * THE HEART OF THE REPORT.
 *
 * Everything below runs against `state`, which is a clone. Each subsection is
 * independently guarded, so a board-data oddity in one island cannot cost us the
 * connection analysis that actually explains the bug.
 */
function captureDiagnostics(state) {
  const { forPlayerId, note } = chooseReportingPlayer(state);

  const diagnostics = { forPlayerId, note };

  diagnostics.resources = section(() => captureResources(state, forPlayerId), 'resources');
  diagnostics.actionButtons = section(() => captureActionButtons(state), 'actionButtons');

  let validActions = [];
  diagnostics.validActions = section(() => {
    validActions = getValidActions(state, forPlayerId) || [];
    return deepClone(validActions);
  }, 'validActions');
  diagnostics.validActionSummary = section(
    () => summariseValidActions(validActions),
    'validActionSummary'
  );

  diagnostics.islands = section(() => captureIslands(state, forPlayerId), 'islands');
  diagnostics.connections = section(() => captureConnections(state, forPlayerId), 'connections');
  diagnostics.goals = section(() => captureGoals(state, forPlayerId), 'goals');

  return diagnostics;
}

/**
 * Whose point of view is this report written from?
 *
 * Normally the player on turn. But a bug is often noticed WHILE the AI is
 * thinking — the player clicks, nothing happens, they report it — and answering
 * "why can't I call a festival?" for the AI would be answering the wrong
 * question. So when the current player is a bot the diagnostics are computed for
 * the first human instead, and `note` says so, because a reader who does not
 * know that would read the whole section as inconsistent with `game`.
 */
function chooseReportingPlayer(state) {
  const players = state.players || [];
  const current = players[state.currentPlayerIndex];

  if (current && current.isHuman) {
    return { forPlayerId: current.id, note: null };
  }

  const human = players.find(p => p && p.isHuman);
  if (human) {
    return {
      forPlayerId: human.id,
      note: 'Current player is an AI; diagnostics computed for the reporting human.',
    };
  }

  return {
    forPlayerId: state.currentPlayerIndex,
    note: 'No human player in this game; diagnostics computed for the player on turn.',
  };
}

function captureResources(state, playerId) {
  const player = state.players[playerId];
  if (!player) return { error: `No player with id ${playerId}` };

  const fishPlaced = player.fishPlaced || 0;

  return {
    coins: player.coins,
    fish: player.fish,
    fishPlaced,
    score: player.score,
    bridgeTokensRemaining: player.bridgeTokensRemaining,
    pagodaFloorsRemaining: player.pagodaFloorsRemaining,
    workersInPersonalSupply: player.workersInPersonalSupply,
    // How many fish this player OWNS. `fish` above is only what is in the supply
    // right now.
    fishOwned: player.fishMax ?? null,
    // How many private goals are in hand — half the answer to "why can I not
    // claim one?", the other half being whether any of them are met.
    privateGoalsInHand: (player.privateGoals || []).length,
    // BAL-29 (§5.5): Prosperity is a SIDE action taken by placing a fish, so
    // both the slot and the fish gate it. Reported alongside the counts, because
    // "why was Prosperity greyed out?" now has two possible answers.
    prosperityAvailable: !(state.turnState || {}).sideActionDone
      && (player.fish || 0) >= PROSPERITY.fishCost,
    fishInHand: player.fish || 0,
    // BAL-29: fish on the Prosperity area, which are NOT in the Palace and do
    // not move the price track below.
    fishOnProsperity: player.fishProsperity || 0,
    // R1: the Lucky Fish track is PER PLAYER — 3 / 4 / 5 indexed by this
    // player's own fishPlaced. null once all of their fish are in the
    // Palace, which is a different thing from "cannot afford one".
    nextLuckyFishCost: LUCKY_FISH_COSTS[fishPlaced] ?? null,
  };
}

/**
 * One row per action button, with the exact tooltip the player would have seen
 * had they hovered it. This is the single most direct answer to "the option
 * wasn't offered": the button's own reason, verbatim.
 */
function captureActionButtons(state) {
  const reasonFor = boardRender.getActionUnavailableReason;

  return ACTION_BUTTON_IDS.map(id => {
    if (typeof reasonFor !== 'function') {
      return {
        id,
        available: null,
        reason: null,
        error: 'board-render.js does not export getActionUnavailableReason',
      };
    }
    try {
      const reason = reasonFor(state, id) || null;
      return { id, available: !reason, reason };
    } catch (e) {
      return { id, available: null, reason: null, error: String(e) };
    }
  });
}

/** getValidActions() output, folded into the three shapes anyone actually reads. */
function summariseValidActions(actions) {
  const summary = { festival: [], bridge: [], pagoda: [], other: [] };

  for (const action of actions || []) {
    if (!action || !action.type) continue;
    if (action.type === 'festival') summary.festival.push(action.islandId);
    else if (action.type === 'bridge') summary.bridge.push(action.connectionId);
    else if (action.type === 'pagoda') summary.pagoda.push(action.islandId);
    else summary.other.push(deepClone(action));
  }

  return summary;
}

/**
 * Per island: everything §5.2 and §5.4 turn on, and then the verdict.
 *
 * `festivalBlockReason` and `pagodaBlockReason` are the payload — null means the
 * action IS legal on that island right now. If a report shows a null festival
 * reason on an island the player says was not offered, the bug is in the UI's
 * offering, not in the rules; if it shows a reason, the reason is the answer.
 */
function captureIslands(state, playerId) {
  const definitions = (state.board && state.board.islands) || [];

  return definitions.map(def => {
    const id = def.id;
    return section(() => {
      const island = state.islands[id];
      const tile = island.tile || {};
      const size = tile.size || null;
      const sizeInfo = size ? ISLAND_SIZES[size] : null;

      return {
        id,
        name: getIslandName(id),
        isStarter: !!island.isStarter,
        size,
        vp: tile.vp ?? null,
        // R8: the pagoda reward is printed on the tile, so it travels with it.
        reward: tile.reward ? deepClone(tile.reward) : null,

        pagodaHeight: island.pagoda ? island.pagoda.floors.length : 0,
        pagodaFloors: island.pagoda ? island.pagoda.floors.map(f => f.playerId) : [],
        // "Has a festival been held here?" — Q12 seals the island against both
        // further festivals AND further pagoda floors, whether or not a physical
        // Sorin was left in the supply.
        sorinCapped: !!(island.pagoda && island.pagoda.sorinCapped),

        // §5.4 req. 1 (R9) — the minimum printed on the tile art. Starters have
        // no size and can never host a festival, so null rather than 0.
        minFestivalHeight: sizeInfo ? sizeInfo.minFestivalHeight : null,
        workerCap: sizeInfo ? sizeInfo.workerCap : null,

        // §5.4 req. 2 (B2) counts BRIDGE PIECES touching the island, any owner,
        // any length: a second or third bridge stacked on a pair this island
        // already reaches counts again. This is the number that has to reach the
        // pagoda height. `bridgesTouching` below lists the same bridges one by
        // one, so its length is this number.
        bridgeCount: section(() => countBridgesOnIsland(state, id), 'bridgeCount'),
        bridgesTouching: bridgesTouchingIsland(state, id),

        workers: { ...island.workers },
        // Pieces per player — workers + pagoda floors + bridges touching. Since
        // BAL-18 this decides only what a festival PAYS each player, not who is
        // allowed to call one; the old `majority` field went with that rule,
        // because a diagnostic that answers a question the engine no longer asks
        // sends the reader looking in the wrong place.
        //
        // These three are guarded INDIVIDUALLY rather than relying on the row's
        // own try/catch. They are the calls that reach into engine and render
        // helpers written against a well-formed state — getIslandPieceCounts()
        // reads `islandState.pagoda.floors` with no guard, for instance — and a
        // report filed about a crash is exactly when the state will not be
        // well-formed. Losing one field is fine; losing the whole island row, on
        // the island the player is complaining about, is not.
        festivalPieces: section(() => getIslandPieceCounts(state, id), 'festivalPieces'),

        festivalBlockReason: section(() => getFestivalBlockReason(state, id, playerId), 'festivalBlockReason'),
        pagodaBlockReason: section(() => getPagodaBlockReason(state, id, playerId), 'pagodaBlockReason'),
      };
    }, `island:${id}`);
  });
}

/** Every bridge touching an island, as { connectionId, ownerId }. */
function bridgesTouchingIsland(state, islandId) {
  const touching = [];
  for (const bridge of state.bridges || []) {
    const conn = findConnection(state, bridge.connectionId);
    if (!conn) continue;
    if (conn.from === islandId || conn.to === islandId) {
      touching.push({ connectionId: bridge.connectionId, ownerId: bridge.ownerId });
    }
  }
  return touching;
}

/**
 * Per connection: the geometry, the price, and why this player cannot build here.
 *
 * The lane matters as much as the verdict. A bridge's cost is 1 token AND 1 coin
 * per water cell it crosses (§5.1), so "not enough coins" on a five-cell lane and
 * "not enough coins" on a two-cell lane are different bugs, and a connection with
 * NO lane at all is a board-data defect rather than anything the player did.
 */
function captureConnections(state, playerId) {
  const connections = (state.board && state.board.connections) || [];

  return connections.map(conn => section(() => {
    const player = state.players[playerId];
    const bridgesBuilt = (state.bridges || []).filter(b => b.connectionId === conn.id).length;

    // The lane a bridge built RIGHT NOW would take: the first straight,
    // island-free route no existing bridge is sitting in. null means either every
    // route is occupied or there is no straight route at all.
    const lane = getBridgeCells(state, conn.id);
    const allLanes = getBridgeLanes(state, conn.id) || [];

    // Price the build off the free lane when there is one, and off the first
    // geometric lane otherwise, so a blocked connection still reports what it
    // WOULD have cost rather than a misleading zero.
    const cellCount = lane ? lane.length : (allLanes[0] ? allLanes[0].length : 0);

    const fromWorkers = (state.islands[conn.from]?.workers || {})[playerId] || 0;
    const toWorkers = (state.islands[conn.to]?.workers || {})[playerId] || 0;
    const playerHasWorkerOnEither = fromWorkers > 0 || toWorkers > 0;

    return {
      id: conn.id,
      from: conn.from,
      to: conn.to,
      fromName: getIslandName(conn.from),
      toName: getIslandName(conn.to),
      bridgesBuilt,
      maxBridges: MAX_BRIDGES_PER_CONNECTION,
      lane: lane ? deepClone(lane) : null,
      cellCount,
      // §5.1: 1 coin AND 1 bridge token per water cell. Kept as two fields
      // because the player has two separate supplies and can run out of either.
      coinCost: cellCount,
      tokenCost: cellCount,
      // The water rewards this lane would collect, which is often WHY the player
      // wanted this particular connection and is worth having in the report.
      laneWaterBonuses: lane ? laneWaterBonuses(state, lane) : [],
      playerHasWorkerOnEither,
      buildBlockReason: bridgeBuildBlockReason(state, conn, playerId, {
        player,
        bridgesBuilt,
        lane,
        allLanes,
        cellCount,
        playerHasWorkerOnEither,
      }),
    };
  }, `connection:${conn.id}`));
}

/** Which water reward tiles a lane's cells sit on, if any. */
function laneWaterBonuses(state, lane) {
  const found = [];
  for (const cell of lane) {
    const bonus = getWaterBonus(state.board, cell.x, cell.y);
    if (bonus) found.push({ x: cell.x, y: cell.y, type: bonus.type, reward: bonus.reward ?? null, amount: bonus.amount ?? null });
  }
  return found;
}

/**
 * Why this player cannot build a bridge on this connection right now — or null
 * if they can.
 *
 * Mirrors the bridge loop in getValidActions() check for check, and reports the
 * FIRST failure in that order, so the sentence names the thing the player has to
 * fix first rather than the last thing that happened to fail. The "main action
 * already taken" test is deliberately LAST: it is true for most of a turn and
 * would mask every structural reason if it came first, which is precisely the
 * information the report exists to carry.
 */
function bridgeBuildBlockReason(state, conn, playerId, ctx) {
  const fromName = getIslandName(conn.from);
  const toName = getIslandName(conn.to);

  // §5.1 — a bridge must start or end where you already stand.
  if (!ctx.playerHasWorkerOnEither) {
    return `You have no worker on ${fromName} or ${toName} - a bridge must start or end on an island where you have a worker.`;
  }

  // B10 (§5.1) — at most three bridges may share one island pair.
  if (ctx.bridgesBuilt >= MAX_BRIDGES_PER_CONNECTION) {
    return `${fromName} and ${toName} already carry the maximum of ${MAX_BRIDGES_PER_CONNECTION} bridges between them.`;
  }

  // No route. Two genuinely different faults, so they get two different
  // sentences: an occupied lane is something the player can plan around, whereas
  // a pair with no straight line at all is board data they can do nothing about.
  if (!ctx.lane) {
    if (!ctx.allLanes || ctx.allLanes.length === 0) {
      return `${fromName} and ${toName} do not share a clear straight line - bridges are orthogonal only, so no bridge can ever be built between them.`;
    }
    return `Every straight route between ${fromName} and ${toName} is already occupied by a bridge.`;
  }

  const player = ctx.player;
  if (!player) return `No player with id ${playerId}.`;

  // §5.1 — 1 token per cell, then 1 coin per cell. Tokens first, matching both
  // buildBridge() and getValidActions().
  if (player.bridgeTokensRemaining < ctx.cellCount) {
    return `Not enough bridge tokens: this bridge crosses ${ctx.cellCount} space${ctx.cellCount === 1 ? '' : 's'} and needs ${ctx.cellCount}, and you have ${player.bridgeTokensRemaining}.`;
  }
  if (player.coins < ctx.cellCount) {
    return `Not enough coins: this bridge crosses ${ctx.cellCount} space${ctx.cellCount === 1 ? '' : 's'} and costs ${ctx.cellCount} coin${ctx.cellCount === 1 ? '' : 's'}, and you have ${player.coins}.`;
  }

  // §7 — one main action a turn, and the ONLY hole in that is a Lucky Fish that
  // was bought specifically for a bridge (B8). Same test canTakeMainAction()
  // makes in the engine, including the "only gate the player on turn" part, so a
  // report taken during an opponent's turn still explains the structure.
  if (!canTakeBridgeNow(state, playerId)) {
    return 'You have already taken your main action this turn.';
  }

  return null;
}

/** Mirrors canTakeMainAction(gameState, playerId, 'bridge'), which is private to game.js. */
function canTakeBridgeNow(state, playerId) {
  if (playerId !== state.currentPlayerIndex) return true;
  const turnState = state.turnState || {};
  if (!turnState.mainActionDone) return true;
  return turnState.pendingLuckyFishAction === MAIN_ACTIONS.BUILD_BRIDGE;
}

/**
 * Goals, public and private, with how close the player is to each.
 *
 * `met` is the same test the claim buttons use, so a report where `met` is true
 * and the button was dead is an immediate UI bug; `progressText` is the same
 * readout the Goal Zone shows, so the reporter's screenshot and this field can
 * be compared line for line.
 */
function captureGoals(state, playerId) {
  const player = state.players[playerId] || {};

  const publicStacks = (state.publicGoalStacks || []).map((stack, index) =>
    section(() => {
      const card = stack.cards[0] || null;
      if (!card) {
        return {
          index,
          type: stack.type,
          topCard: null,
          remaining: 0,
          met: false,
          progressText: 'All cards claimed',
        };
      }
      const progress = describeProgress(state, playerId, card.condition);
      return {
        index,
        type: stack.type,
        topCard: deepClone(card),
        remaining: stack.cards.length,
        met: !!progress.met,
        progressText: describeGoalProgressText(progress, card.condition),
      };
    }, `publicStack:${index}`)
  );

  const privateGoals = (player.privateGoals || []).map((goal, index) =>
    section(() => {
      const progress = describeProgress(state, playerId, goal.condition);
      return {
        index,
        id: goal.id ?? null,
        name: goal.title ?? null,
        text: goal.text ?? null,
        vp: goal.vp ?? null,
        condition: deepClone(goal.condition ?? null),
        met: !!progress.met,
        progressText: describeGoalProgressText(progress, goal.condition),
      };
    }, `privateGoal:${index}`)
  );

  // Race mode (goalMode 'race'): publicGoalStacks is [] and the four cards live
  // in raceGoals, each with its claims, so a report from a race game is unreadable
  // without them. `claimable` is the engine's own verdict for this player,
  // ignoring whose turn it is.
  const raceGoals = (state.raceGoals || []).map((card, index) =>
    section(() => {
      const progress = describeProgress(state, playerId, card.condition);
      return {
        index,
        id: card.id,
        name: card.name,
        category: card.category,
        text: card.text,
        canBeLost: !!card.canBeLost,
        claims: deepClone(card.claims || []),
        met: !!progress.met,
        progressText: describeGoalProgressText(progress, card.condition),
        claimBlock: getRaceGoalClaimBlock(state, playerId, index),
      };
    }, `raceGoal:${index}`)
  );

  return {
    goalMode: state.goalMode || 'classic',
    publicStacks,
    raceGoals,
    privateGoals,
    privateGoalsCompleted: deepClone(player.privateGoalsCompleted || []),
  };
}

/** What each goal metric is actually counting, for the progress readout. */
const METRIC_UNITS = {
  longestBridge: 'bridge cells',
  workerIslands: 'islands with workers',
  pagodaIslands: 'islands with a pagoda',
  coins: 'coins',
  bridgesFromIsland: 'bridges from one island',
  pagodaHeight: 'floors high',
};

/**
 * "3 / 4 islands with workers", or for the `N x2` cards
 * "1 / 2 islands at 3+ (best island: 4)".
 *
 * Deliberately word-for-word the same as describeGoalProgress() in
 * board-render.js — that one is private, and a report that phrased progress
 * differently from the panel the player is looking at would send every reader
 * hunting for a discrepancy that is not there.
 */
function describeGoalProgressText(progress, condition) {
  if (!progress) return '';
  if (progress.onIslands > 1) {
    return `${progress.islandsMeeting} / ${progress.onIslands} islands at ${progress.required}+ `
      + `(best island: ${progress.current})`;
  }
  const unit = (condition && METRIC_UNITS[condition.metric]) || '';
  return `${progress.current} / ${progress.required} ${unit}`.trim();
}

/** The rendered board, straight out of the DOM, when the reporter asks for it. */
function captureBoardSvg() {
  if (typeof document === 'undefined') return null;
  const host = document.getElementById('boardSvg');
  if (!host) return null;
  return host.innerHTML || null;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/**
 * Run one diagnostic section, and turn a failure into evidence instead of a
 * crash. This is the mechanism behind promise 1 at the top of the file: the only
 * cost of a broken section is that section.
 */
function section(fn, label) {
  try {
    return fn();
  } catch (e) {
    return { error: String(e && e.message ? e.message : e), section: label || null };
  }
}

/**
 * Deep clone via JSON round-trip. structuredClone is tried first where the host
 * has it, but the JSON path is the one that matters: the undo stack already
 * round-trips this exact state on every action, so anything that would not
 * survive it is a state bug we would want to know about anyway.
 */
function deepClone(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (e) {
    if (typeof structuredClone === 'function') {
      return structuredClone(value);
    }
    throw e;
  }
}

/** Keep a ring buffer at LOG_LIMIT entries, oldest out first. */
function pushBounded(buffer, entry) {
  buffer.push(entry);
  while (buffer.length > LOG_LIMIT) {
    buffer.shift();
  }
}

/**
 * Reduce an arbitrary value to something JSON.stringify can definitely handle.
 * Console arguments and UI mode objects are the hostile inputs here: they carry
 * Errors, DOM nodes, and — in the case of an action-mode object holding a
 * reference back to the board — cycles.
 */
function safeValue(value, depth = 0, seen = null) {
  if (value === null || value === undefined) return null;

  const type = typeof value;
  if (type === 'boolean') return value;
  if (type === 'number') return Number.isFinite(value) ? value : String(value);
  if (type === 'string') return truncate(value);
  if (type === 'bigint') return String(value);
  if (type === 'function') return `[function ${value.name || 'anonymous'}]`;
  if (type === 'symbol') return String(value);

  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: truncate(String(value.stack || '')) };
  }
  if (typeof Node !== 'undefined' && value instanceof Node) {
    return `[DOM ${value.nodeName}]`;
  }
  if (value instanceof Date) return value.toISOString();

  if (depth >= MAX_DEPTH) return '[too deep]';

  const tracker = seen || new WeakSet();
  if (tracker.has(value)) return '[circular]';
  tracker.add(value);

  if (Array.isArray(value)) {
    const out = value.slice(0, MAX_ARRAY).map(item => safeValue(item, depth + 1, tracker));
    if (value.length > MAX_ARRAY) out.push(`[... ${value.length - MAX_ARRAY} more]`);
    return out;
  }

  if (value instanceof Set) return safeValue([...value], depth, tracker);
  if (value instanceof Map) return safeValue(Object.fromEntries(value), depth, tracker);

  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = safeValue(value[key], depth + 1, tracker);
  }
  return out;
}

/** Anything at all, as a one-line string suitable for a log message. */
function stringifyMessage(value) {
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(safeValue(value));
  } catch (e) {
    return String(value);
  }
}

function truncate(text) {
  const str = String(text);
  return str.length > MAX_STRING ? `${str.slice(0, MAX_STRING)}… [truncated]` : str;
}

function asText(value) {
  if (value === null || value === undefined) return '';
  return truncate(String(value));
}

/** Look up a connection by id. getConnection() is private to game.js. */
function findConnection(state, connectionId) {
  if (!state || !state.board || !state.board.connections) return null;
  return state.board.connections.find(c => c.id === connectionId) || null;
}

function nowIso() {
  try {
    return new Date().toISOString();
  } catch (e) {
    return null;
  }
}

/**
 * 'ffbug-20260726-143012-a7f3'. Sortable by eye, unique enough that two reports
 * filed in the same second do not collide, and short enough to read out.
 */
function makeReportId() {
  try {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const stamp =
      `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
      `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const random = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
    return `ffbug-${stamp}-${random}`;
  } catch (e) {
    return `ffbug-unknown-${Math.random().toString(36).slice(2, 6)}`;
  }
}

/**
 * Promise 3, enforced rather than assumed: round-trip the finished object so the
 * caller is handed something JSON.stringify has already accepted. If it somehow
 * will not serialise, fall back to a minimal report that still identifies the
 * game and says what went wrong — an incomplete report is worth far more than a
 * thrown exception at the moment a player is trying to tell us something.
 */
function toJsonSafeResult(snapshot) {
  try {
    return JSON.parse(JSON.stringify(snapshot));
  } catch (e) {
    return {
      schemaVersion: REPORT_SCHEMA_VERSION,
      id: snapshot && snapshot.id ? snapshot.id : makeReportId(),
      createdAt: snapshot && snapshot.createdAt ? snapshot.createdAt : nowIso(),
      report: (snapshot && snapshot.report) || {
        title: '', category: '', description: '', expected: '', actual: '',
      },
      game: null,
      diagnostics: { error: `Report could not be serialised: ${String(e)}` },
      actionLog: [],
      eventLog: [],
      boardSvg: null,
    };
  }
}
