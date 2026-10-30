/**
 * Race goals - the browser display for the 'race' goal mode.
 *
 * Race mode replaces the four classic ladder stacks with four single cards
 * (`gameState.raceGoals`). Each card has 2 or 3 payout spaces (12 / 8 / 4 VP, no
 * third space at two players); claiming costs one of the claimant's workers,
 * which sits on the card from then on, and every player may claim each card once.
 *
 * This module only RENDERS. Every rule - the condition, the free space, the
 * worker to pay - is decided by the engine (`getRaceGoalClaimBlock`,
 * `claimRaceGoal`), and the card text shown is always the engine's `card.text`:
 * the artwork is made separately and may lag behind the rules.
 *
 * Two looks for a card, same data:
 *   - ART: `images/goal_race_<slug>.png`, a full card face with the claim circles
 *     printed on it. The claimants' workers are overlaid on those circles.
 *   - FALLBACK: an HTML/CSS card. Used whenever the art is missing or has not
 *     loaded, so a card never renders as a broken image.
 */

import { getRaceGoalPayouts } from '../engine/rules.js';
import { getRaceGoalClaimBlock } from '../engine/game.js';
import { describeProgress } from '../engine/goal-conditions.js';
import { getIslandName } from '../engine/boards.js';

// ---------------------------------------------------------------------------
// Tuning constants
// ---------------------------------------------------------------------------

/**
 * WHERE the claim circles sit on the race-card artwork (1264 x 836 px, landscape).
 * The one place to tune the overlay if the final art moves them.
 *
 *   circles[i]     - CENTRE of payout space i (0 = the 12 VP space), as a
 *                    percentage of the card's WIDTH (x) and HEIGHT (y)
 *   circleDiameter - size of a printed circle, as a percentage of card WIDTH
 *   workerIcon     - size of the overlaid worker icon, as a percentage of card
 *                    WIDTH (a little smaller than the circle it sits in)
 */
export const RACE_CLAIM_OVERLAY = Object.freeze({
  circles: Object.freeze([
    Object.freeze({ x: 18, y: 66 }),
    Object.freeze({ x: 50, y: 66 }),
    Object.freeze({ x: 82, y: 66 }),
  ]),
  circleDiameter: 25,
  workerIcon: 17,
});

/** Category look. The icon and the word carry the category as well as the colour. */
const RACE_CATEGORY = {
  pagoda: { label: 'Pagoda', colour: '#b8332a', icon: 'images/icons/pagoda.png' },
  bridge: { label: 'Bridge', colour: '#2f7f7a', icon: 'images/icons/bridge.png' },
  worker: { label: 'Worker', colour: '#3d6fb0', icon: 'images/icons/worker_neutral.png' },
};

// ---------------------------------------------------------------------------
// Art availability
// ---------------------------------------------------------------------------

/**
 * slug -> 'probing' | 'ok' | 'missing'. The panel is re-rendered constantly, so
 * an <img onerror> would request a missing file on every refresh. Each card's art
 * is probed once per page load instead, the fallback is drawn in the meantime,
 * and the real art swaps in (through the refresh hook) only if it turns up.
 */
const artState = new Map();
let onArtLoaded = null;

/** Called when a probe finds art, so the board can redraw. */
export function setRaceArtLoadedHandler(fn) {
  onArtLoaded = typeof fn === 'function' ? fn : null;
}

function probeArt(card) {
  if (artState.has(card.slug) || typeof Image === 'undefined') return;
  artState.set(card.slug, 'probing');
  const probe = new Image();
  probe.onload = () => {
    artState.set(card.slug, 'ok');
    if (onArtLoaded) onArtLoaded();
  };
  probe.onerror = () => artState.set(card.slug, 'missing');
  probe.src = artUrl(card);
}

function artUrl(card) {
  return `images/${card.image || `goal_race_${card.slug}.png`}`;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value ?? '').replace(/[&<>"]/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]
  ));
}

function playerById(gameState, playerId) {
  return gameState.players.find(p => String(p.id) === String(playerId)) || null;
}

function workerIconUrl(player) {
  return `images/icons/worker_${player ? player.color : 'neutral'}.png`;
}

/** "3 / 7", or "2 / 3 islands" for the cards that count islands. */
function progressText(progress) {
  if (!progress) return '';
  if (progress.onIslands > 1) return `${progress.islandsMeeting} / ${progress.onIslands} islands`;
  return `${progress.current} / ${progress.required}`;
}

/**
 * Everything the card needs to know about itself for `viewer`, the player on turn.
 *   state: 'claimable' | 'ready' | 'unmet' | 'mine' | 'full'
 */
function describeRaceCard(gameState, card, index, viewer, claimMode) {
  const payouts = getRaceGoalPayouts(gameState.players.length);
  const block = getRaceGoalClaimBlock(gameState, viewer.id, index);
  const progress = describeProgress(gameState, viewer.id, card.condition);
  const sideActionDone = !!(gameState.turnState || {}).sideActionDone;
  const mine = card.claims.some(c => String(c.playerId) === String(viewer.id));
  const full = card.claims.length >= payouts.length;

  let state;
  if (mine) state = 'mine';
  else if (full) state = 'full';
  else if (block === null) state = 'ready';
  else state = 'unmet';

  const claimable = state === 'ready' && claimMode && viewer.isHuman && !sideActionDone;
  if (claimable) state = 'claimable';

  const nextVp = full ? null : payouts[card.claims.length];

  let why;
  if (state === 'claimable') why = `Click to claim - ${nextVp} VP, costs one worker`;
  else if (state === 'mine') why = `${viewer.name} has already claimed this`;
  else if (state === 'full') why = 'Every space is taken';
  else if (block === null) why = `Ready to claim for ${nextVp} VP`;
  else if (block.startsWith('Goal not met')) why = `Not met yet - ${progressText(progress)}`;
  else why = block;

  return { payouts, block, progress, mine, full, state, nextVp, why };
}

const BADGES = {
  claimable: ['met', 'CLAIM'],
  ready: ['met', 'READY'],
  unmet: ['unmet', 'NOT YET'],
  mine: ['spent', 'CLAIMED'],
  full: ['spent', 'FULL'],
};

// ---------------------------------------------------------------------------
// One card
// ---------------------------------------------------------------------------

/** The claim circles as printed on the ART: workers overlaid, third circle greyed at 2 players. */
function artOverlayHtml(gameState, card, payouts) {
  const { circles, circleDiameter, workerIcon } = RACE_CLAIM_OVERLAY;
  let html = '';

  circles.forEach((pos, space) => {
    const style = `left:${pos.x}%;top:${pos.y}%;`;
    if (space >= payouts.length) {
      html += `<span class="ff-race-art-void" title="No third space at two players"
        style="${style}width:${circleDiameter}%;"></span>`;
      return;
    }
    const claim = card.claims[space];
    if (!claim) return;
    const owner = playerById(gameState, claim.playerId);
    html += `<img class="ff-race-art-worker" src="${workerIconUrl(owner)}"
      alt="${esc(owner ? owner.name : 'A player')}'s worker"
      title="${esc(owner ? owner.name : 'A player')} - ${claim.vp} VP"
      style="${style}width:${workerIcon}%;" />`;
  });
  return html;
}

/** The claim spaces of the FALLBACK card: VP in the empty ones, the worker in claimed ones. */
function fallbackSpacesHtml(gameState, card, payouts) {
  return RACE_CLAIM_OVERLAY.circles.map((unused, space) => {
    if (space >= payouts.length) {
      return `<span class="ff-race-space ff-race-space--void"
        title="No third space at two players"></span>`;
    }
    const claim = card.claims[space];
    if (!claim) {
      const isNext = space === card.claims.length;
    return `<span class="ff-race-space${isNext ? ' ff-race-space--next' : ''}"
      title="${payouts[space]} VP - ${isNext ? 'next to be claimed' : 'unclaimed'}">
        <span class="ff-race-space-vp">${payouts[space]}</span></span>`;
    }
    const owner = playerById(gameState, claim.playerId);
    return `<span class="ff-race-space ff-race-space--claimed"
      title="${esc(owner ? owner.name : 'A player')} - ${claim.vp} VP"
      style="--claimant: var(--player-${owner ? owner.color : 'red'});">
        <img src="${workerIconUrl(owner)}" alt="${esc(owner ? owner.name : 'A player')}'s worker" />
        <span class="ff-race-space-vp ff-race-space-vp--tag">${claim.vp}</span>
      </span>`;
  }).join('');
}

/**
 * HTML for one race card.
 *
 * opts.claimMode - the Public Goal side action is open: claimable cards are
 *                  highlighted and carry `data-race-claim` for the click handler
 * opts.large     - the modal's bigger card, which also prints the reason a card
 *                  cannot be claimed
 */
export function renderRaceGoalCard(gameState, card, index, opts = {}) {
  const viewer = gameState.players[gameState.currentPlayerIndex];
  const info = describeRaceCard(gameState, card, index, viewer, !!opts.claimMode);
  const category = RACE_CATEGORY[card.category] || RACE_CATEGORY.pagoda;
  const [badgeKind, badgeBaseLabel] = BADGES[info.state];
  const badgeLabel = info.state === 'claimable' ? `CLAIM ${info.nextVp} VP` : badgeBaseLabel;

  probeArt(card);
  const hasArt = artState.get(card.slug) === 'ok';

  const classes = [
    'ff-race-card',
    `ff-race-card--${info.state}`,
    `ff-race-card--${card.category}`,
    hasArt ? 'ff-race-card--art' : 'ff-race-card--fallback',
    opts.large ? 'ff-race-card--large' : '',
  ].filter(Boolean).join(' ');

  const claimAttr = info.state === 'claimable' ? ` data-race-claim="${index}"` : '';
  const title = esc(`${card.name} - ${info.why}`);

  let face;
  if (hasArt) {
    face = `
      <div class="ff-race-art">
        <img class="ff-race-art-img" src="${artUrl(card)}" alt="${esc(card.name)}" draggable="false" />
        ${artOverlayHtml(gameState, card, info.payouts)}
      </div>
      <div class="ff-race-caption">
        <span class="ff-race-caption-cat" style="background:${category.colour};">
          <img src="${category.icon}" alt="" />${category.label}
        </span>
        <span class="ff-race-text">${esc(card.text)}</span>
      </div>`;
  } else {
    face = `
      <div class="ff-race-band" style="background:${category.colour};">
        <img class="ff-race-band-icon" src="${category.icon}" alt="" />
        <span class="ff-race-name">${esc(card.name)}</span>
        <span class="ff-race-cat">${category.label}</span>
      </div>
      <div class="ff-race-body">
        <span class="ff-race-text">${esc(card.text)}</span>
        <div class="ff-race-spaces">${fallbackSpacesHtml(gameState, card, info.payouts)}</div>
      </div>`;
  }

  const lostNote = card.canBeLost
    ? '<div class="ff-race-note">Workers can move away - you can lose this before you claim it.</div>'
    : '';

  const meta = `
    <div class="ff-race-meta">
      <span class="ff-race-progress" title="Progress for ${esc(viewer.name)}">
        ${info.mine || info.full ? '' : `${esc(viewer.name)}: <strong>${progressText(info.progress)}</strong>`}
      </span>
      <span class="ff-goal-badge ff-goal-badge--${badgeKind}">${badgeLabel}</span>
    </div>`;

  const reason = opts.large && info.state !== 'claimable'
    ? `<div class="ff-race-reason">${esc(info.why)}</div>`
    : '';

  return `
    <div class="${classes}" data-race-index="${index}"${claimAttr} title="${title}">
      ${hasArt ? `<div class="ff-race-art-title">${esc(card.name)}</div>` : ''}
      ${face}
      ${lostNote}
      ${meta}
      ${reason}
    </div>`;
}

// ---------------------------------------------------------------------------
// Sections / panels
// ---------------------------------------------------------------------------

/** The Goal Zone section that replaces "Public Goals" in race mode. */
export function renderRaceGoalsSection(gameState) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const claimMode = document.getElementById('actionModeInfo')?.dataset.actionMode === 'publicGoal';
  const payouts = getRaceGoalPayouts(gameState.players.length);

  const cards = (gameState.raceGoals || [])
    .map((card, index) => renderRaceGoalCard(gameState, card, index, { claimMode }))
    .join('');

  return `
    <section class="ff-goal-section ff-goal-section--public ff-goal-section--race">
      <h3 class="ff-goal-section-head">
        <img class="ff-goal-section-icon" src="images/icons/goal_public.png" alt="" />
        <span class="ff-goal-section-title">Public Goals</span>
        <span class="ff-goal-section-tag">shared</span>
      </h3>
      <div class="ff-goal-zone-note">
        First to claim scores most (${payouts.join(' / ')} VP). Claiming costs one of
        your workers. Progress shown for ${esc(player.name)}.
      </div>
      ${cards}
    </section>`;
}

/**
 * The modal opened by the Public Goal side action in race mode: the four cards,
 * large, with the claimable ones clickable. With `pickedIndex` set (the supply is
 * empty and a card has been chosen) it shows the island list instead.
 */
export function renderRaceGoalPanel(gameState, container, pickedIndex = null) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const sideActionDone = !!(gameState.turnState || {}).sideActionDone;
  const supply = player.workersInPersonalSupply || 0;

  let inner;
  if (pickedIndex !== null && gameState.raceGoals[pickedIndex]) {
    const card = gameState.raceGoals[pickedIndex];
    const islands = Object.keys(gameState.islands)
      .filter(id => (gameState.islands[id].workers[player.id] || 0) > 0);
    const rows = islands.map(id => {
      const n = gameState.islands[id].workers[player.id];
      return `
        <li class="ff-claim-row">
          <span class="ff-claim-name">${esc(getIslandName(id))}</span>
          <span class="ff-claim-detail">${n} of your worker${n === 1 ? '' : 's'} here</span>
          <button class="ff-panel-button ff-panel-button--primary"
                  data-panel-action="claimRaceGoal"
                  data-goal-index="${pickedIndex}"
                  data-from-island="${esc(id)}">Take from here</button>
        </li>`;
    }).join('');

    inner = `
      <div class="ff-action-panel-note">
        Your supply is empty. Claiming <strong>${esc(card.name)}</strong> puts one of your
        workers on the card - choose the island it leaves.
      </div>
      <ul class="ff-claim-list">${rows || '<li class="ff-move-list-empty">No workers on any island.</li>'}</ul>
      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button" data-panel-action="cancelRaceIslandChoice">Back</button>
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>`;
  } else {
    const cards = gameState.raceGoals
      .map((card, index) => renderRaceGoalCard(gameState, card, index, { claimMode: true, large: true }))
      .join('');
    inner = `
      <div class="ff-action-panel-note">
        <strong>Claim</strong> a public goal you have met: one of your workers goes onto the
        card, and you score the VP of the next free space at once. You may claim each card
        once. That is your <strong>side action</strong> - one goal per turn, public or private.
        ${supply > 0
          ? `<em>You have ${supply} worker${supply === 1 ? '' : 's'} in your supply.</em>`
          : '<em>Your supply is empty - you will choose an island to take the worker from.</em>'}
        ${sideActionDone ? '<em>Your side action is already spent this turn.</em>' : ''}
      </div>
      <div class="ff-race-grid">${cards}</div>
      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>`;
  }

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Claim a Public Goal</span>
        <span class="ff-move-coins">Side action - your main action is untouched</span>
      </div>
      ${inner}
    </div>`;
}

/** Wire the click on every claimable race card (Goal Zone and modal alike). */
export function attachRaceGoalHandlers(container, onPlayerAction) {
  if (!onPlayerAction) return;
  container.querySelectorAll('[data-race-claim]').forEach(el => {
    el.addEventListener('click', () => {
      onPlayerAction({
        type: 'chooseRaceGoal',
        goalIndex: parseInt(el.dataset.raceClaim, 10),
      });
    });
  });
}

/**
 * Why the Public Goal button is dead in race mode, or null if the player could
 * claim something. Replaces the classic `publicGoalStacks.every(...)` test, which
 * is vacuously true when the array is empty.
 */
export function getRaceGoalButtonReason(gameState, player) {
  const cards = gameState.raceGoals || [];
  if (cards.length === 0) return 'There are no public goals in this game';
  if (cards.every(card => card.claims.length >= getRaceGoalPayouts(gameState.players.length).length)) {
    return 'Every public goal is fully claimed';
  }
  const blocks = cards.map((card, i) => getRaceGoalClaimBlock(gameState, player.id, i));
  if (blocks.every(b => b !== null)) {
    if (blocks.every(b => b && b.startsWith('You have already claimed'))) {
      return 'You have already claimed every public goal';
    }
    if (blocks.some(b => b === 'No worker to place on the goal')) {
      return 'No worker to place on a goal - you have none in supply or on an island';
    }
    return 'No public goal is met yet - see the Goal Zone for how close you are';
  }
  return null;
}
