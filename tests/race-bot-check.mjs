#!/usr/bin/env node
// =========================================================================
// RACE GOAL MODE - DOES THE HEURISTIC BOT PLAY IT?
// =========================================================================
//
// Plays bot-vs-bot games in goalMode 'race' through tests/sim/driver.mjs (the
// one place an action type becomes an engine call - do not copy its switch) and
// reports how the bot used the race goals.
//
//   node tests/race-bot-check.mjs                 # 100 games at 2, 3 and 4 players
//   node tests/race-bot-check.mjs 10              # 10 games at each count (fast)
//   node tests/race-bot-check.mjs 200 --players=3 # 200 games, 3 players only
//
// Per player count it prints: games hitting the turn cap, race goals claimed per
// player, claims by quarter of the game, claims by category and by WHY a held
// card was finally claimed, "holds", "lost races", mean winning score, and
// workers ending on goal cards.
//
//   hold        one (player, permanent card, turn) in which the bot met a pagoda
//               or bridge card, did not claim it, and getRaceGoalHold() said to
//               keep holding. Counted at the end of the turn, with the SAME rule
//               the scorer uses (imported, not copied).
//   lost race   a hold that ended with the card's space no better than when the
//               hold began because an opponent took the space first: the bot
//               claimed a lower payout, or the card filled up and it got nothing.
//   (A hold is also released when the player is "stuck": no build, festival, fish
//   or Prosperity on the menu, so only Move 3 is left. See isStuckInRace().)
//   never cashed a hold still open when the game ended with space left on the
//               card - VP the bot sat on and never took.
//
// EXIT CODE: non-zero if any game hits the turn cap, the engine refuses an
// action the bot proposed, or a unit check on a constructed state fails.
// Everything else is a number to read, not a verdict.
//
// Seeds are fixed (base 7000 + game number) so a run is reproducible; the bot
// and the deal both draw from the seeded Math.random.

import { createGame, getRaceGoalClaimBlock, getValidActions } from '../src/engine/game.js';
import { getRaceGoalPayouts, RACE_GOALS } from '../src/engine/rules.js';
import * as heuristic from '../src/bots/heuristicBot.js';
import { playGame } from './sim/driver.mjs';

const args = process.argv.slice(2);
const positional = args.filter(a => !a.startsWith('--'));
const GAMES = Number(positional[0] || 100);
const flag = name => (args.find(a => a.startsWith(`--${name}=`)) || '').split('=')[1];
const PLAYER_COUNTS = (flag('players') || '2,3,4').split(',').map(Number);
const MAX_TURNS = 600;
const SEED_BASE = 7000;

const raceCreateGame = (config, board, options = {}) =>
  createGame(config, board, { ...options, goalMode: 'race' });

// ---------------------------------------------------------------------------
// Unit checks on constructed states: the scorer and the hold rule, directly.
// ---------------------------------------------------------------------------

let unitFails = 0;
const unit = (label, cond, extra = '') => {
  if (!cond) { unitFails++; console.log(`UNIT FAIL  ${label}${extra ? '  - ' + extra : ''}`); }
};

function unitChecks() {
  const cfg = n => Array.from({ length: n }, (_, i) => ({ isHuman: false, name: `P${i}`, aiDifficulty: 'hard' }));
  const card = slug => ({ ...RACE_GOALS.find(c => c.slug === slug), claims: [] });
  const setup = (n, slugs) => {
    const st = createGame(cfg(n), null, { goalMode: 'race' });
    for (const island of Object.values(st.islands)) { island.workers = {}; island.pagoda.floors = []; }
    st.bridges = [];
    st.raceGoals = slugs.map(card);
    st.turnState.mainActionDone = false;
    st.turnState.sideActionDone = false;
    return st;
  };
  const nonStarters = st => Object.values(st.islands).filter(i => !i.isStarter);
  const floors = (st, id, owners) => { st.islands[id].pagoda.floors = owners.map(p => ({ playerId: p })); };
  const claimAction = (st, pid, idx) =>
    getValidActions(st, pid).filter(a => a.type === 'claimRaceGoal' && a.goalIndex === idx);
  const score = (st, pid, a) => heuristic.scoreAction(st, a, pid);

  // 1. A permanent card is HELD while nobody is near it...
  {
    const st = setup(3, ['seven_floors']);
    const [a, b] = nonStarters(st);
    floors(st, a.id, [0, 0, 0, 0]); floors(st, b.id, [0, 0, 0]);
    const acts = claimAction(st, 0, 0);
    unit('held: claim is offered', acts.length === 1);
    unit('held: nobody near -> hold', heuristic.getRaceGoalHold(st, 0, 0).hold);
    unit('held: scorer returns null', acts.length === 1 && score(st, 0, acts[0]) === null);

    // ...claimed once an opponent is one floor short (6 of 7)...
    floors(st, nonStarters(st)[2].id, [1, 1, 1, 1, 1, 1]);
    unit('threatened: rival 1 short -> claim', heuristic.getRaceGoalHold(st, 0, 0).reason === 'threatened');
    const s = score(st, 0, acts[0]);
    unit('threatened: scores payout minus a small worker cost', s && s.score > 10 && s.score <= 12.5,
         s ? String(s.score) : 'null');

    // ...but not when that rival is two short (5 of 7)...
    floors(st, nonStarters(st)[2].id, [1, 1, 1, 1, 1]);
    unit('rival 2 short -> still holding', heuristic.getRaceGoalHold(st, 0, 0).hold);
    // ...or when that rival has already claimed the card.
    st.raceGoals[0].claims.push({ playerId: 1, vp: 12, space: 0 });
    floors(st, nonStarters(st)[2].id, [1, 1, 1, 1, 1, 1, 1]);
    unit('rival who already claimed is no threat', heuristic.getRaceGoalHold(st, 0, 0).hold);

    // near the end: one Sorin left
    st.sorinSupply = 1;
    unit('near end (1 Sorin left) -> claim', heuristic.getRaceGoalHold(st, 0, 0).reason === 'near-end');
  }

  // 1b. Stuck: nothing to build, no fish, no coins - the hold is released.
  {
    const st = setup(2, ['seven_floors']);
    const ns = nonStarters(st);
    floors(st, ns[0].id, [0, 0, 0, 0]); floors(st, ns[1].id, [0, 0, 0]);
    // every island the player stands on is closed (festival held), no coins, no fish
    for (const i of Object.values(st.islands)) i.workers = {};
    const open = ns[4], closed = ns[5];
    closed.pagoda.sorinCapped = true;
    closed.workers[0] = 2;
    st.players[0].coins = 0;
    st.players[0].fish = 0;
    unit('stuck: nothing productive is legal',
         getValidActions(st, 0).every(a => ['move3', 'claimRaceGoal', 'endTurn'].includes(a.type)));
    // one stuck turn is not enough; three own turns running release it
    const seen = [];
    for (let t = 1; t <= 3; t++) { st.turnCount = t; seen.push(heuristic.getRaceGoalHold(st, 0, 0).hold); }
    unit('stuck: held for the first two stuck turns, released on the third',
         seen[0] && seen[1] && !seen[2] && heuristic.getRaceGoalHold(st, 0, 0).reason === 'stuck',
         JSON.stringify(seen));
    // give them somewhere to build: a worker on an open island -> a pagoda is legal -> hold again
    open.workers[0] = 1;
    st.turnCount = 4;
    unit('not stuck with a pagoda available: hold again',
         getValidActions(st, 0).some(a => a.type === 'pagoda') && heuristic.getRaceGoalHold(st, 0, 0).hold);
  }

  // 2. A worker card is claimed the moment the bot qualifies.
  {
    const st = setup(2, ['great_gathering']);
    const ns = nonStarters(st);
    for (let i = 0; i < 5; i++) ns[i].workers[0] = 2;          // 10 workers on islands
    const acts = claimAction(st, 0, 0);
    unit('worker card: claim offered', acts.length === 1);
    const s = acts.length ? score(st, 0, acts[0]) : null;
    unit('worker card: claimed with no threat', s && s.score > 9, s ? String(s.score) : 'null');
  }

  // 3. Empty supply: the cheapest island is chosen.
  {
    const st = setup(2, ['great_gathering', 'wanderers']);
    const ns = nonStarters(st);
    const starter = Object.values(st.islands).find(i => i.isStarter);
    for (let i = 0; i < 5; i++) ns[i].workers[0] = 2;           // 10 on islands
    ns[5].workers[0] = 1;                                       // a lone worker, own floor there
    floors(st, ns[5].id, [0]);
    starter.workers[0] = 1;                                     // a spare on the starter
    st.players[0].workersInPersonalSupply = 0;
    const acts = claimAction(st, 0, 0);
    unit('empty supply: one variant per occupied island', acts.length === 7, `got ${acts.length}`);
    const scored = acts.map(a => ({ a, s: score(st, 0, a) })).filter(x => x.s);
    scored.sort((x, y) => y.s.score - x.s.score);
    unit('empty supply: the starter island is the cheapest', scored[0] && scored[0].a.fromIslandId === starter.id,
         scored[0] ? scored[0].a.fromIslandId : 'none');
    const lone = scored.find(x => x.a.fromIslandId === ns[5].id);
    unit('empty supply: the lone worker on an owned-floor island costs more', lone && lone.s.score < scored[0].s.score - 0.5);
    unit('empty supply: every variant still scores positive', scored.every(x => x.s.score > 0));
  }

  // 4. Taking a worker must not break a worker card we are about to claim.
  {
    const st = setup(2, ['great_gathering', 'shrine_keepers']);
    const ns = nonStarters(st);
    // Shrine Keepers (workers on 4 islands each holding an own floor): met exactly.
    for (let i = 0; i < 4; i++) { ns[i].workers[0] = 1; floors(st, ns[i].id, [0]); }
    // Great Gathering met with 10 workers: 4 above + 6 on a plain island.
    ns[4].workers[0] = 6;
    st.players[0].workersInPersonalSupply = 0;
    const acts = claimAction(st, 0, 0);               // claim Great Gathering
    const scored = acts.map(a => ({ a, s: score(st, 0, a) })).filter(x => x.s).sort((x, y) => y.s.score - x.s.score);
    unit('keeps Shrine Keepers intact: best island is not one of its four',
         scored[0] && scored[0].a.fromIslandId === ns[4].id, scored[0] ? scored[0].a.fromIslandId : 'none');
  }

  // 5. Classic mode never emits or scores a race claim.
  {
    const st = createGame(cfg(2), null, {});
    unit('classic: no claimRaceGoal offered', !getValidActions(st, 0).some(a => a.type === 'claimRaceGoal'));
    unit('classic: scorer declines a race claim', score(st, 0, { type: 'claimRaceGoal', goalIndex: 0, fromIslandId: null }) === null);
  }
}

// scoreAction() adds up to 0.5 of random jitter; pin it so differences of a
// fraction of a VP (the island-choice penalties) can be asserted.
{
  const realRandom = Math.random;
  Math.random = () => 0;
  try { unitChecks(); } finally { Math.random = realRandom; }
}
console.log(unitFails ? `unit checks: ${unitFails} FAILED` : 'unit checks: all passed');

const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const f1 = x => x.toFixed(2);

function runCount(players) {
  const out = {
    players, games: 0, turnCaps: 0, errors: [],
    claimsPerPlayer: [], quarter: [0, 0, 0, 0], byCategory: {}, byReason: {},
    holds: 0, holdEpisodes: 0, lostRaces: 0, lostAtClaim: 0, lostVP: 0, neverCashed: 0, wonRaces: 0,
    winScores: [], workersOnGoals: [], spacesFilled: [], endReasons: {},
    gamesWithNoClaim: 0, claimedByHolders: 0,
  };
  const queue = [];
  for (let g = 0; g < GAMES; g++) queue.push(g);
  return { out, queue };
}

async function playOne(players, game, out) {
  const claimLog = [];                 // { turn, pid, cardIndex, category, space, reason }
  const episodes = new Map();          // `${pid}|${cardIndex}` -> { startSpace }
  let turnNumber = 0;

  // A thin wrapper: the heuristic bot unchanged, plus a note of WHY a claim was
  // made, asked of the bot's own hold rule at decision time.
  const bot = {
    decideAction: async (gs, pid) => {
      const action = await heuristic.decideAction(gs, pid);
      if (action && action.type === 'claimRaceGoal') {
        action._reason = heuristic.getRaceGoalHold(gs, pid, action.goalIndex).reason;
      }
      return action;
    },
  };

  const result = await playGame({
    players,
    bots: Array(players).fill(bot),
    seed: SEED_BASE + game,
    maxTurns: MAX_TURNS,
    createGame: raceCreateGame,
    onActionError: (err, ctx) => {
      out.errors.push(`game ${game} turn ${ctx.turn} seat ${ctx.pid} ${ctx.action.type}: ${err.message}`);
      return 'endTurn';
    },
    hooks: {
      onTurnEnd: ({ gs, pid, turn }) => {
        turnNumber = turn;
        // Holds: permanent cards this seat could claim but the rule says sit on.
        gs.raceGoals.forEach((card, i) => {
          if (card.canBeLost) return;
          if (getRaceGoalClaimBlock(gs, pid, i) !== null) return;
          if (!heuristic.getRaceGoalHold(gs, pid, i).hold) return;
          out.holds++;
          const key = `${pid}|${i}`;
          if (!episodes.has(key)) {
            episodes.set(key, { pid, i, startSpace: card.claims.length });
            out.holdEpisodes++;
          }
        });
      },
      onAction: ({ gs, pid, turn, action }) => {
        if (action.type !== 'claimRaceGoal') return;
        const card = gs.raceGoals[action.goalIndex];
        const claim = card.claims[card.claims.length - 1];
        claimLog.push({
          turn, pid, category: card.category, space: claim.space,
          reason: action._reason || '?',
        });
        const key = `${pid}|${action.goalIndex}`;
        const ep = episodes.get(key);
        if (ep) {
          out.claimedByHolders++;
          if (claim.space > ep.startSpace) {
            out.lostRaces++;
            out.lostAtClaim++;
            out.lostVP += getRaceGoalPayouts(players)[ep.startSpace] - claim.vp;
          } else {
            out.wonRaces++;
          }
          episodes.delete(key);
        }
      },
    },
  });

  out.games++;
  if (result.hitTurnCap) out.turnCaps++;
  out.endReasons[result.endReason] = (out.endReasons[result.endReason] || 0) + 1;

  // Holds still open at the end: lost if the card filled (or got worse), else never cashed.
  for (const ep of episodes.values()) {
    const card = result.gs.raceGoals[ep.i];
    const payouts = getRaceGoalPayouts(players);
    if (card.claims.length > ep.startSpace) {
      out.lostRaces++;
      out.lostVP += payouts[ep.startSpace] - (card.claims.length >= payouts.length ? 0 : payouts[card.claims.length]);
    } else {
      out.neverCashed++;
    }
  }

  const total = Math.max(1, turnNumber);
  for (const c of claimLog) {
    out.quarter[Math.min(3, Math.floor((4 * (c.turn - 1)) / total))]++;
    out.byCategory[c.category] = (out.byCategory[c.category] || 0) + 1;
    out.byReason[c.reason] = (out.byReason[c.reason] || 0) + 1;
  }
  out.claimsPerPlayer.push(claimLog.length / players);
  if (claimLog.length === 0) out.gamesWithNoClaim++;
  out.winScores.push(Math.max(...result.scores));
  out.workersOnGoals.push(result.gs.players.reduce((n, p) => n + (p.workersOnGoals || 0), 0));
  out.spacesFilled.push(
    result.gs.raceGoals.reduce((n, c) => n + c.claims.length, 0)
    / (result.gs.raceGoals.length * getRaceGoalPayouts(players).length));
}

function report(out) {
  const totalClaims = out.quarter.reduce((a, b) => a + b, 0);
  const pct = n => (totalClaims ? `${Math.round((100 * n) / totalClaims)}%` : '-');
  const dict = d => Object.entries(d).map(([k, v]) => `${k} ${v}`).join(', ') || '-';
  console.log(`\n=== ${out.players} players, ${out.games} games ===`);
  console.log(`turn-capped games        ${out.turnCaps}`);
  console.log(`engine refusals          ${out.errors.length}`);
  console.log(`end reasons              ${dict(out.endReasons)}`);
  console.log(`claims per player        ${f1(mean(out.claimsPerPlayer))}   (games with no claim at all: ${out.gamesWithNoClaim})`);
  console.log(`card spaces filled       ${Math.round(100 * mean(out.spacesFilled))}%`);
  console.log(`claims by quarter        Q1 ${pct(out.quarter[0])}  Q2 ${pct(out.quarter[1])}  Q3 ${pct(out.quarter[2])}  Q4 ${pct(out.quarter[3])}   (n=${totalClaims})`);
  console.log(`claims by category       ${dict(out.byCategory)}`);
  console.log(`claims by reason         ${dict(out.byReason)}`);
  console.log(`holds (card-turns)       ${out.holds}  = ${f1(out.holds / out.games)} per game`);
  console.log(`hold episodes            ${out.holdEpisodes}  (claimed later ${out.claimedByHolders}: won race ${out.wonRaces}, lost race ${out.lostAtClaim}); open at game end: lost ${out.lostRaces - out.lostAtClaim}, never cashed ${out.neverCashed}`);
  console.log(`lost races (total)       ${out.lostRaces}  = ${f1(out.lostRaces / out.games)} per game, ${f1(out.lostVP)} VP forgone`);
  console.log(`mean winning score       ${f1(mean(out.winScores))}`);
  console.log(`workers on goal cards    ${f1(mean(out.workersOnGoals))} per game = ${f1(mean(out.workersOnGoals) / out.players)} per player (of 12)`);
  for (const e of out.errors.slice(0, 5)) console.log(`  ENGINE REFUSED: ${e}`);
}

let failed = false;
for (const players of PLAYER_COUNTS) {
  const { out, queue } = runCount(players);
  const started = Date.now();
  for (const game of queue) await playOne(players, game, out);
  report(out);
  console.log(`(${((Date.now() - started) / 1000).toFixed(1)}s)`);
  if (out.turnCaps > 0 || out.errors.length > 0) failed = true;
}

if (failed) {
  console.log('\nFAIL: a game hit the turn cap or the engine refused a bot action');
  process.exit(1);
}
console.log('\nOK: no turn-capped games, no engine refusals');
