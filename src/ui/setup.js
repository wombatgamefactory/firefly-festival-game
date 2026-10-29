/**
 * Setup screen UI for player configuration and game start
 */

import { PLAYER_COLORS, AI_DIFFICULTIES, RULEBOOK_URL } from '../engine/rules.js';

export function renderSetupScreen(container, onGameStart) {
  // Drifting firefly motes. Pure CSS animation; the inline custom properties
  // stagger each one so they don't pulse in lockstep.
  const fireflies = Array.from({ length: 18 }, (_, i) => {
    const left = (i * 5.7 + (i % 4) * 3) % 100;
    const delay = (i * 0.7) % 9;
    const drift = 6 + (i % 5) * 2.5;
    const size = 3 + (i % 3);
    return `<span class="ff-firefly" style="--x:${left}%;--delay:${delay}s;--dur:${drift}s;--size:${size}px"></span>`;
  }).join('');

  const html = `
    <div class="ff-setup">
      <div class="ff-setup__sky" aria-hidden="true"></div>
      <div class="ff-setup__motes" aria-hidden="true">${fireflies}</div>

      <div class="ff-setup__stage">
        <h1 class="ff-visually-hidden">Firefly Festival</h1>

        <figure class="ff-setup__hero">
          <img src="images/splash_hero.jpg" alt="Firefly Festival - lantern-lit islands joined by wooden bridges at sunset" />
        </figure>

        <p class="ff-setup__hook">A route-building game with a third dimension</p>

        <ul class="ff-setup__facts">
          <li><strong>2&ndash;6</strong><span>Players</span></li>
          <li><strong>45&ndash;60</strong><span>Minutes</span></li>
          <li><strong>2.5</strong><span>Weight</span></li>
          <li><strong>10+</strong><span>Age</span></li>
        </ul>

        <div class="ff-setup__panel">
          <div class="ff-setup__section">
            <label class="ff-setup__label" for="playerCount">Number of Players</label>
            <select id="playerCount" class="ff-setup__select">
              <option value="2">2 Players</option>
              <option value="3">3 Players</option>
              <option value="4">4 Players</option>
              <option value="5">5 Players</option>
              <option value="6">6 Players</option>
            </select>
          </div>

          <div id="playerSetup" class="ff-setup__section"></div>

          <div class="ff-setup__section">
            <label class="ff-setup__switch" for="randomiseWaterRewards">
              <input type="checkbox" id="randomiseWaterRewards" class="ff-setup__switch-input" checked />
              <span class="ff-setup__switch-track" aria-hidden="true"><span class="ff-setup__switch-thumb"></span></span>
              <span class="ff-setup__switch-text">
                <strong>Randomise water rewards</strong>
                <small>Same rewards, same spots - shuffled between them.</small>
              </span>
            </label>
          </div>

          <div class="ff-setup__section">
            <label class="ff-setup__switch" for="raceGoals">
              <input type="checkbox" id="raceGoals" class="ff-setup__switch-input" checked />
              <span class="ff-setup__switch-track" aria-hidden="true"><span class="ff-setup__switch-thumb"></span></span>
              <span class="ff-setup__switch-text">
                <strong id="raceGoalsTitle">Race goals <em class="ff-setup__new-tag">new</em></strong>
                <small id="raceGoalsHint"></small>
              </span>
            </label>
          </div>

          <div class="ff-setup__actions">
            <button id="startButton" class="ff-setup__button">Start Game</button>
            <p class="ff-setup__hint">Set every player to a bot to watch a demo game.</p>
            <a class="ff-setup__rules-link" href="${RULEBOOK_URL}" target="_blank" rel="noopener">
              <span aria-hidden="true">📖</span> Read the rulebook (PDF)
            </a>
          </div>
        </div>

        <section class="ff-setup__about">
          <h2 class="ff-setup__h2">About the Game</h2>
          <p>
            Every tower is a promise your bridges must keep. Bridges spread your network
            outward, pagodas push your skyline upward - and neither can grow
            without the other.
          </p>
          <p>
            Festivals reward foresight. Read your rivals, anticipate where scoring will
            erupt, and arrive before the fireworks do.
          </p>
          <p class="ff-setup__pitch">
            Born from the classic Japanese bridge puzzle - like
            <em>Ticket to Ride</em> meets <em>Through the Desert</em>.
          </p>
        </section>

        <section class="ff-setup__actions-guide">
          <h2 class="ff-setup__h2">Each Turn, Choose One</h2>
          <ul class="ff-setup__action-grid">
            <li>
              <img src="images/action_bridge.png" alt="" />
              <h3>Build a Bridge</h3>
              <p>Networks are shared: rivals&rsquo; bridges extend your reach, and yours extend theirs.</p>
            </li>
            <li>
              <img src="images/action_build_pagoda.png" alt="" />
              <h3>Build a Pagoda</h3>
              <p>Raise towers to develop your islands. Taller pagodas demand more bridges.</p>
            </li>
            <li>
              <img src="images/action_move_3.png" alt="" />
              <h3>Move Workers</h3>
              <p>Spread across the archipelago; be there when the fireworks go up. Timing is key.</p>
            </li>
            <li>
              <img src="images/action_festival.png" alt="" />
              <h3>Call a Festival</h3>
              <p>Score for pieces on the island - then again for every neighbour your fireworks reach.</p>
            </li>
          </ul>
        </section>

        <ul class="ff-setup__features">
          <li><strong>Strong table presence.</strong> Pagodas and bridges grow the board into a three-dimensional archipelago.</li>
          <li><strong>One action per turn.</strong> Lightning-fast turns with little downtime.</li>
          <li><strong>Friendly rivalry.</strong> You compete through position and timing - no attacks, no take-that.</li>
          <li><strong>Different every game.</strong> Variable goals and a randomised archipelago reshape the puzzle each time.</li>
        </ul>

        <p class="ff-setup__credit">A game by Dean Morris &middot; Wombat Game Factory</p>
      </div>
    </div>
  `;

  container.innerHTML = html;

  const playerCountSelect = container.querySelector('#playerCount');
  const playerSetup = container.querySelector('#playerSetup');
  const startButton = container.querySelector('#startButton');
  const randomiseWaterToggle = container.querySelector('#randomiseWaterRewards');
  const raceGoalsToggle = container.querySelector('#raceGoals');
  const raceGoalsTitle = container.querySelector('#raceGoalsTitle');
  const raceGoalsHint = container.querySelector('#raceGoalsHint');

  // The one control, two readings: the title and the helper text always say which
  // mode is selected, so the switch never has to be decoded from its position.
  function updateGoalModeText() {
    const race = raceGoalsToggle.checked;
    raceGoalsTitle.innerHTML = race
      ? 'Race goals <em class="ff-setup__new-tag">new</em>'
      : 'Classic goals';
    raceGoalsHint.textContent = race
      ? 'Race: 4 goals, first to claim scores most, claiming costs a worker.'
      : 'Classic: 4 stacks of 6 goals, climbing in difficulty; claiming is free.';
  }
  raceGoalsToggle.addEventListener('change', updateGoalModeText);
  updateGoalModeText();

  function getSelectedColors() {
    const selected = {};
    for (let i = 0; i < parseInt(playerCountSelect.value); i++) {
      const colorPicker = playerSetup.querySelector(`[data-player="${i}"].ff-setup__color-picker`);
      if (colorPicker?.dataset.selectedColor) {
        selected[colorPicker.dataset.selectedColor] = i;
      }
    }
    return selected;
  }

  function updateColorAvailability() {
    const count = parseInt(playerCountSelect.value);
    const selectedColors = getSelectedColors();

    for (let i = 0; i < count; i++) {
      const colorPicker = playerSetup.querySelector(`[data-player="${i}"].ff-setup__color-picker`);
      if (!colorPicker) continue;

      colorPicker.querySelectorAll('.ff-setup__color-dot').forEach(dot => {
        const color = dot.dataset.color;
        const isSelected = colorPicker.dataset.selectedColor === color;
        const isTakenByOther = selectedColors[color] !== undefined && selectedColors[color] !== i;

        if (isTakenByOther) {
          dot.classList.add('ff-setup__color-dot--disabled');
          dot.style.pointerEvents = 'none';
        } else {
          dot.classList.remove('ff-setup__color-dot--disabled');
          dot.style.pointerEvents = 'auto';
        }

        if (isSelected) {
          dot.classList.add('ff-setup__color-dot--selected');
        }
      });
    }
  }

  function updatePlayerSetup() {
    const count = parseInt(playerCountSelect.value);
    let html = '';

    for (let i = 0; i < count; i++) {
      const isPlayer1 = i === 0;
      html += `
        <div class="ff-setup__player-row">
          <span class="ff-setup__player-label">Player ${i + 1}</span>
          <div class="ff-setup__toggle-group">
            <button class="ff-setup__toggle-btn ${isPlayer1 ? 'active' : ''}" data-player="${i}" data-type="human">Human</button>
            <button class="ff-setup__toggle-btn ${isPlayer1 ? '' : 'active'}" data-player="${i}" data-type="easy">Easy Bot</button>
            <button class="ff-setup__toggle-btn" data-player="${i}" data-type="hard">Hard Bot</button>
          </div>
          <div class="ff-setup__color-picker" data-player="${i}"></div>
        </div>
      `;
    }

    playerSetup.innerHTML = html;

    // Setup toggle buttons for player type
    for (let i = 0; i < count; i++) {
      const toggleBtns = playerSetup.querySelectorAll(`[data-player="${i}"][data-type]`);
      toggleBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          toggleBtns.forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });
    }

    // Pre-assign unique colors to each player
    const colors = PLAYER_COLORS.slice(0, count);
    for (let i = 0; i < count; i++) {
      const colorPicker = playerSetup.querySelector(`[data-player="${i}"].ff-setup__color-picker`);
      colorPicker.dataset.selectedColor = colors[i];
    }

    // Setup color pickers
    for (let i = 0; i < count; i++) {
      const colors = PLAYER_COLORS.slice(0, count);
      const colorPicker = playerSetup.querySelector(`[data-player="${i}"].ff-setup__color-picker`);

      let colorHtml = '';
      colors.forEach((color, idx) => {
        const isSelected = colorPicker.dataset.selectedColor === color;
        colorHtml += `<div class="ff-setup__color-dot ${isSelected ? 'ff-setup__color-dot--selected' : ''}" style="background-color: var(--player-${color})" data-color="${color}" data-player="${i}"></div>`;
      });
      colorPicker.innerHTML = colorHtml;

      // Handle color selection
      colorPicker.querySelectorAll('.ff-setup__color-dot').forEach(dot => {
        dot.addEventListener('click', () => {
          if (dot.classList.contains('ff-setup__color-dot--disabled')) {
            return; // Don't allow selecting disabled colors
          }

          const playerIdx = parseInt(dot.dataset.player);
          const selectedColor = dot.dataset.color;

          playerSetup.querySelectorAll(`[data-player="${playerIdx}"].ff-setup__color-dot`).forEach(el => {
            el.classList.remove('ff-setup__color-dot--selected');
          });
          dot.classList.add('ff-setup__color-dot--selected');
          colorPicker.dataset.selectedColor = selectedColor;

          // Update availability for all color pickers
          updateColorAvailability();
        });
      });
    }

    // Initial update of color availability
    updateColorAvailability();
  }

  playerCountSelect.addEventListener('change', updatePlayerSetup);
  updatePlayerSetup();

  startButton.addEventListener('click', () => {
    const count = parseInt(playerCountSelect.value);
    const playerConfigs = [];

    for (let i = 0; i < count; i++) {
      const toggleBtns = playerSetup.querySelectorAll(`[data-player="${i}"][data-type]`);
      const colorPicker = playerSetup.querySelector(`[data-player="${i}"].ff-setup__color-picker`);

      const activeType = Array.from(toggleBtns).find(b => b.classList.contains('active'));
      const playerType = activeType?.dataset.type || 'human';
      const isHuman = playerType === 'human';
      const aiDifficulty = isHuman ? null : (playerType === 'easy' ? AI_DIFFICULTIES.EASY : AI_DIFFICULTIES.HARD);

      playerConfigs.push({
        name: `Player ${i + 1}`,
        isHuman,
        aiDifficulty,
        color: colorPicker.dataset.selectedColor || PLAYER_COLORS[i],
      });
    }

    // Second argument is the game OPTIONS bag, not a board — the toggle is on by
    // default; unchecking leaves rewards exactly where the board prints them.
    onGameStart(playerConfigs, {
      randomiseWaterRewards: !!randomiseWaterToggle?.checked,
      goalMode: raceGoalsToggle?.checked ? 'race' : 'classic',
    });
  });
}
