/**
 * Setup screen UI for player configuration and game start
 */

import { PLAYER_COLORS, AI_DIFFICULTIES } from '../engine/rules.js';

export function renderSetupScreen(container, onGameStart) {
  const html = `
    <div class="ff-setup">
      <div class="ff-setup__title">
        <h1>Firefly Festival</h1>
        <p class="ff-setup__intro">Configure your game</p>
      </div>

      <div class="ff-setup__section">
        <label class="ff-setup__label">Number of Players</label>
        <select id="playerCount" class="ff-setup__select">
          <option value="2">2 Players</option>
          <option value="3">3 Players</option>
          <option value="4">4 Players</option>
          <option value="5">5 Players</option>
          <option value="6">6 Players</option>
        </select>
      </div>

      <div id="playerSetup" class="ff-setup__section"></div>

      <div class="ff-setup__actions">
        <button id="startButton" class="ff-setup__button">Start Game</button>
      </div>
    </div>
  `;

  container.innerHTML = html;

  const playerCountSelect = container.querySelector('#playerCount');
  const playerSetup = container.querySelector('#playerSetup');
  const startButton = container.querySelector('#startButton');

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

    // Setup color pickers
    for (let i = 0; i < count; i++) {
      const colors = PLAYER_COLORS.slice(0, count);
      const colorPicker = playerSetup.querySelector(`[data-player="${i}"].ff-setup__color-picker`);

      let colorHtml = '';
      colors.forEach((color, idx) => {
        colorHtml += `<div class="ff-setup__color-dot" style="background-color: var(--player-${color})" data-color="${color}" data-player="${i}"></div>`;
      });
      colorPicker.innerHTML = colorHtml;

      // Handle color selection
      colorPicker.querySelectorAll('.ff-setup__color-dot').forEach(dot => {
        dot.addEventListener('click', () => {
          const playerIdx = parseInt(dot.dataset.player);
          const selectedColor = dot.dataset.color;

          playerSetup.querySelectorAll(`[data-player="${playerIdx}"].ff-setup__color-dot`).forEach(el => {
            el.classList.remove('ff-setup__color-dot--selected');
          });
          dot.classList.add('ff-setup__color-dot--selected');
          colorPicker.dataset.selectedColor = selectedColor;
        });
      });

      // Pre-select first color for each player
      const firstDot = colorPicker.querySelector('.ff-setup__color-dot');
      if (firstDot) {
        firstDot.click();
      }
    }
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

    onGameStart(playerConfigs);
  });
}
