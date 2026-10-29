# firefly-festival-game
2-6 player board game "Firefly Festival"

## Public goals: Race or Classic

The setup screen has a goal-mode switch, defaulting to **Race goals** (four single goal cards, claimed by paying a worker onto the card, 12 / 8 / 4 VP by order of claiming). **Classic** is the original four ladders and is unchanged. The engine itself defaults to classic unless `createGame(..., { goalMode: 'race' })` is passed. Work is on branch `race-goals`, not yet merged to `main`. Rules for implementers: section 15 of `Firefly Festival Rules - Dev Handoff.md`; measurement: BAL-32 in `balance-changes.md`.
