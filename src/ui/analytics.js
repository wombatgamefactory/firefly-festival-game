/**
 * Google Analytics events - who is actually playing, not just who opened the page.
 *
 * The gtag snippet in index.html only records page views. These three events say
 * whether a visitor started a game, finished it, or walked away part-way:
 *
 *   game_start      - player count, board, humans vs bots, goal mode
 *   game_end        - turns, minutes, end trigger, winning score, winner human/bot
 *   game_abandoned  - the tab closed or navigated away with a game still running
 *
 * Nothing personal is sent: no player names, no colours, no free text.
 *
 * Every call is a no-op when gtag is missing (blocked by an ad blocker, refused
 * through the cookie banner, or running under the tests), and a failure here must
 * never reach the game - analytics is the one thing allowed to fail silently.
 */

let session = null; // { startedAt, ended, base } for the game in progress

function track(name, params) {
  try {
    if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
    window.gtag('event', name, params);
  } catch {
    // Deliberately silent - see the note above.
  }
}

function countSeats(gameState) {
  const players = gameState.players || [];
  const humans = players.filter(p => p.isHuman).length;
  return { humans, bots: players.length - humans };
}

/** Call once, straight after createGame(). */
export function trackGameStart(gameState) {
  try {
    const { humans, bots } = countSeats(gameState);
    const base = {
      player_count: gameState.players.length,
      human_players: humans,
      bot_players: bots,
      board: gameState.board ? gameState.board.name : 'unknown',
      goal_mode: gameState.goalMode || 'classic',
    };
    session = { startedAt: Date.now(), ended: false, base };
    track('game_start', base);
  } catch {
    // Deliberately silent.
  }
}

/** Call from the end screen. `winners` is getWinners(gameState). */
export function trackGameEnd(gameState, winners) {
  try {
    if (!session || session.ended) return;
    session.ended = true;
    const top = (winners && winners[0]) || null;
    track('game_end', {
      ...session.base,
      turns: gameState.turnCount ?? null,
      duration_minutes: Math.round((Date.now() - session.startedAt) / 60000),
      end_reason: gameState.gameOverReason || 'unknown',
      winning_score: top ? top.score : null,
      winner: !top ? 'none' : winners.length > 1 ? 'shared' : top.isHuman ? 'human' : 'bot',
    });
  } catch {
    // Deliberately silent.
  }
}

/**
 * Report a game left unfinished when the page is closed or navigated away.
 * `getState` is read at the moment the page goes, not when this is installed.
 * pagehide (not beforeunload) because it also fires on mobile and in the
 * back/forward cache; the beacon transport lets the hit survive the unload.
 */
export function installAbandonTracking(getState) {
  try {
    window.addEventListener('pagehide', () => {
      if (!session || session.ended) return;
      const gameState = getState();
      if (!gameState || gameState.gameOver) return;
      session.ended = true;
      track('game_abandoned', {
        ...session.base,
        turns: gameState.turnCount ?? null,
        duration_minutes: Math.round((Date.now() - session.startedAt) / 60000),
        transport_type: 'beacon',
      });
    });
  } catch {
    // Deliberately silent.
  }
}
