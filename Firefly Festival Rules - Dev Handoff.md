# Firefly Festival — Complete Rules (Developer Handoff)

**Prepared:** 2026-07-25
**For:** the team building the JavaScript implementation
**Designer:** Dean Morris — dean.a.morris@gmail.com — www.wombatgamefactory.com

## Provenance — what this document is built from

| Source | Date | Used for |
|---|---|---|
| `Rulebook/Firefly Festival Rulebook v9.html` / `.docx` | 26 May 2026 | Main rules text (canonical prose) |
| `images/Game Board v21.png` | 26 May 2026 | Board reference panels — festival requirements/scoring, crow, fish track, end-game chain table, private-goal bonus |
| Island sticker art (`island_small_1`, `island_large_1`, `island_limit_*`) | Apr–May 2026 | Printed island values and worker caps |
| `Firefly Festival v3.xlsm` | **25 Jul 2026** | Component counts, island mix, public/private goal data, unique powers |
| `images/goal_cards.csv` | **25 Jul 2026** | Public goal ladders + which types are deprecated |
| `images/Private.csv` | **25 Jul 2026** | Private goal list (50 cards) |
| `Changes 2026-07-08.txt` | 8 Jul 2026 | Post-v9 design notes (not yet in the rulebook) |

> **Read Section 9 before you implement anything.** Rulebook v9 is the newest complete rules text, but the spreadsheet, the goal CSVs and the change notes are all *newer* than it, and in several places they disagree with it. Section 9 lists every divergence I found, with a recommendation. Anything in Sections 1–8 is verified against the printed component art and can be built now.

---

## 1. Overview

2–6 players, ~60 minutes (roughly 15 minutes per player), ages 12+.

Players build bridges between islands in an archipelago, raise shared pagodas, spread workers, and call festivals. Festivals are the main scoring engine: when you call one, every player scores for their pieces on that island, and the caller takes a large "firefly" bonus. Points also come from public and private goals, and from your longest bridge network at the end. The Crow gives income at a points cost. The game ends when the Sōrin tokens run out, a player places their last pagoda floor, or all public goals are claimed.

Terminology note: the board uses **Common Goal** for public goal and **Personal Goal** for private goal. The rulebook uses public/private. They are the same things. This document uses **public** and **private**.

---

## 2. Components

### Shared

| Component | Qty (rulebook v9) | Qty (spreadsheet, 25 Jul) | Notes |
|---|---|---|---|
| Game board | 1 | 1 | Double-sided: 2–3 player side and 4–6 player side |
| Island tiles | 18 | 18 | Placed on the board's island spaces |
| Island bonus tokens | — | 18 | Spreadsheet only — see §9.7 |
| Sōrin tokens (pagoda toppers) | 15 | 18 | Seal a scored pagoda |
| Coins | 50 | 60 | Single denomination |
| Public goal cards | 6 per type | 24 | 68 × 45 mm |
| Private goal cards | (part of 70 total) | 24 / 50 defined | 68 × 45 mm |
| Unique player power cards | 30 | 30 defined | 80 × 120 mm |
| Crow token | 1 | 1 | |
| Neutral bridges | — | 12 | Spreadsheet only — used by The Isolationist power |
| Palace used markers | — | 5 | Spreadsheet only — see §9.5 |

### Per player

| Component | Qty (rulebook v9) | Qty (spreadsheet) |
|---|---|---|
| Bridge tokens (segments) | 20 | 20 |
| Pagoda floors (stackable) | 12 | 12 |
| Worker meeples | 12 | 15 |
| Fish tokens ("Lucky Fish") | 3 | 3 |
| Score marker | 1 | 1 (+ a +100 marker) |
| Player aid cards | 2 | — |

Score track on the board runs 0–99 with a +100 marker for wrap-around.

---

## 3. Setup

1. Place the board in the centre of the table, correct side up for the player count.
2. Take island tiles by player count:

   | Island size | 2–3 players | 4+ players |
   |---|---|---|
   | Start (orange) | 2 | 2 |
   | Small (green) | 4 | 6 |
   | Medium (yellow) | 3 | 6 |
   | Large (red) | 3 | 4 |
   | **Total** | **12** | **18** |

3. First game: place the 2 start tiles on the top-left and bottom-right island spaces. Later games may shuffle the start tiles in with the rest for a variable setup.
4. Shuffle the remaining island tiles and place them randomly on the island spaces.
5. Choose 4 public goal types. For each chosen type, sort its 6 cards ascending (card 1 on top, card 6 on the bottom) and place the stack on a public goal space along the bottom of the board. Only the top card of each stack is available.
6. Shuffle the private goal deck face down on its marked board space.
7. Deal each player 2 private goals, kept secret.
8. Place the Crow token on the Crow Goal space.
9. Each player places 2 workers on **each** start island (4 workers on the board in total per player).
10. Each player takes 5 coins.
11. Each player places their 3 fish in front of them.
12. Each player places their score marker on 0.
13. Set out Sōrin tokens by player count and return the rest to the box:

    | Players | 2 | 3 | 4 | 5 | 6 |
    |---|---|---|---|---|---|
    | Sōrin | 6 | 8 | 10 | 12 | 15 |

14. Choose a first player at random. Play proceeds clockwise.

### What an island tile shows

Each island tile displays four things (see `Rulebook/assets/island_small_1.jpg`):

- **Pagoda reward** (top-left, boxed) — gained immediately when you add a floor to that island's pagoda
- **Size letter** — S / M / L
- **Minimum pagoda height for a festival** — `1+`, `3+` or `5`
- **Points "each"** — the per-piece value when a festival is scored there

### Island data

| Size | Worker capacity | Min pagoda height for festival | Points per piece | Pagoda reward |
|---|---|---|---|---|
| Small | 4 | 1 | 1 or 2 | 1 or 2 coins |
| Medium | 5 | 3 | 3 or 4 | Recruit workers, or draw a private goal |
| Large | 6 | 5 | 5 or 6 | 3 or 4 coins |
| Start | (no limit stated) | Pagodas may never be built here | — | — |

Worker capacities of 4 / 5 / 6 are confirmed from the printed capacity tokens (`island_limit_small/medium/large`, April 2026). The spreadsheet's `Islands` tab still says 2 / 4 / 6 — that row is stale, see §9.1.

Two variants of each size exist (a low and a high point value), giving the 1/2, 3/4, 5/6 spread above.

---

## 4. Turn structure

On your turn you take **exactly one Main Action**, and you *may* additionally take **one Secondary Action**, either before or after the main action. Never more than one of each per turn.

**Main actions:** Build a Bridge · Build a Pagoda · Move 3 · Hold a Festival
**Secondary actions:** Complete a Public Goal · Complete a Private Goal · Take the Crow · Use a Lucky Fish

If you hold the Crow, you collect 2 coins at the **start** of each of your turns (from the turn after you take it).

---

## 5. Main actions

### 5.1 Build a Bridge

- A bridge runs in a **straight line** between two islands, along the water spaces. No turns, no crossings.
- You must have a **worker on one of the two islands**.
- Cost: **1 coin per segment**. The whole bridge must be completed in a single action — partial bridges are illegal.
- If you cannot pay the full cost, or lack enough bridge pieces in supply, you cannot build.
- Bridges can **never** be moved or removed once built.
- Up to **3 bridges** may connect the same pair of islands (subject to the map layout). The same player may build more than one of them.

**Free movement:** immediately after building, you may move any of your workers standing on either of the two connected islands across the new bridge to the other island. (Island capacity still applies.)

**Water rewards:** some water spaces show a reward. If one of your bridge segments is placed on a reward space, you gain it immediately — **after** the bridge is paid for and built. You may not use a reward gained this way to help pay for the bridge that gained it.

| Water reward | Effect |
|---|---|
| 2 coins | Gain 2 coins |
| Worker | Recruit a new worker — place it on either start island |
| Private goal | Draw a private goal card |
| Lantern 5 | Gain 5 points |
| Lantern 7 | Gain 7 points |

Reward positions and counts must be taken from the board art (`images/Game Board v21.png`); the 7-point lantern appears on the board but is missing from the rulebook table — see §9.4.

### 5.2 Build a Pagoda

- Built on the island's designated pagoda spot. **Never** on a start island.
- You must have a **worker on that island**.
- Building is **free**.
- Place your floor on the island, or on top of whatever floors are already there. **Pagodas are shared** — floors from several players can be in one stack, and the stack's height is the total of all floors regardless of owner.
- **Maximum height 5.** A sixth floor may never be placed.
- A pagoda sealed with a Sōrin (i.e. one that has hosted a festival) may never receive another floor.
- Immediately gain the **pagoda reward printed on that island**:

| Reward | Island size |
|---|---|
| 1 coin | Small |
| 2 coins | Small |
| Recruit 2 workers (place on either start island) | Medium |
| Draw a private goal | Medium |
| 3 coins | Large |
| 4 coins | Large |

### 5.3 Move 3

- You make **3 movements**, distributed however you like: one worker three times, three workers once each, or anything between.
- Workers move **only along bridges**.
- A connected chain of bridges belonging to a **single player** counts as **1 movement**, however long it is. So a large same-colour network can be crossed in one movement.
- Your own bridges are free. Crossing a bridge owned by another player costs **1 coin per bridge, paid to that player** — per bridge, not per segment, regardless of length.
- If you cannot pay, you cannot make that movement.

**Island capacity:** Small 4, Medium 5, Large 6 workers. You may **pass through** a full island but may not **end** a movement there. The limit must be respected at the end of your turn.

*Worked example (from the rulebook):* Kenji's first movement runs along his own network of three linked bridges across four islands — all his, so that is 1 movement and costs nothing. His second movement crosses one of Mei's bridges: he pays Mei 1 coin. His third crosses another of hers: 1 more coin. Three movements, 2 coins.

### 5.4 Hold a Festival

**All four requirements must be met:**

1. **Minimum pagoda height** — the island's printed requirement: Small 1, Medium 3, Large 5. (Total stack height, all owners counted.)
2. **Enough bridges** — the number of distinct bridges touching the island must be **≥ the pagoda's height**. Count bridges, not segments; all owners count.
3. **A worker present** — you must have at least one of your own workers on the island.
4. **Majority** — you must have the most **pieces** on the island, counting your pagoda floors + bridges touching the island + workers together. **Ties are allowed** — you may call a festival while tied for the majority.

An island that has already hosted a festival (sealed with a Sōrin) can never host another.

---

## 6. Scoring a festival

Resolve in this order:

1. **Seal the pagoda.** Place a Sōrin token on top of the island's pagoda. That island can never score again and can never receive more pagoda floors.
2. **Island scoring — every player.** Each player scores the island's printed per-piece value for **every** worker, pagoda floor and bridge they have there. Bridges count per bridge, not per segment. (Small islands 1–2 points per piece, Medium 3–4, Large 5–6.)
3. **Firefly bonus — the caller only.** The caller gains **2 points per worker** standing on the festival island (any player's workers, including their own), **plus 2 points per worker** on every island **directly connected to the festival island by a bridge**. Workers on nearby but unconnected islands score nothing.
4. **Fish return.** Every player who has a worker on the festival island takes **all** of their fish back into their supply — including players who did not call it.

*Worked example (from the rulebook):* Mei calls a festival on a Medium island worth 3 per piece. The pagoda is 3 floors tall, 3 bridges reach the island, she has a worker there and holds the majority. Mei has 2 workers, 2 pagoda floors and 1 bridge = 5 pieces × 3 = **15**. Kenji has 1 worker, 1 floor and 2 bridges = 4 pieces × 3 = **12**. Firefly bonus: 3 workers on the island plus 2 more on directly connected islands = 5 × 2 = **10** for Mei. Mei 25, Kenji 12. Both had workers present, so both recover all their fish.

If this festival places the **last Sōrin**, the game-end is triggered — the festival still scores in full, and the game ends at the conclusion of the current player's turn.

---

## 7. Secondary actions

### 7.1 Complete a Public Goal

- 4 public goal stacks sit along the bottom of the board. Only the **top (revealed) card** of each stack is claimable.
- If you meet its requirement, claim it: gain the points printed on the card and keep the card in your supply.
- Claiming reveals the next card in that stack — the same goal type, harder, worth more.
- **Only 1 goal may be claimed per turn** (public *or* private), even if the newly revealed card is also already satisfied.

### 7.2 Complete a Private Goal

- You start with 2 private goals; more come only from water rewards and pagoda rewards.
- If you meet a private goal's requirement, reveal it and gain its points.
- You do **not** draw a replacement.
- Per the board, completing a private goal also gives **one bonus of your choice: recruit 1 worker, or take 2 coins**. This is on the board but not in the rulebook text — see §9.3.
- **Only 1 goal per turn**, shared with public goals.

### 7.3 Take the Crow

- You need at least **4 accumulated points** to take the Crow; taking it costs **4 points immediately**. If you have fewer than 4 points, you may not take it.
- If another player holds it, you take it from them — they lose nothing, and you still pay 4 points.
- On taking it, choose **either 3 coins or recruit 2 workers** (placed on either start island).
- While you hold it, gain **2 coins at the start of each of your turns**.
- At the end of the game, whoever holds the Crow **loses 10 points**.

### 7.4 Use a Lucky Fish

- Each player starts with 3 fish. Place one on the **next slot** of the fish area on the board. Slots are not blocking — multiple players may occupy the same slot.
- Pay the slot's price immediately: **3 coins**, then **5 coins**, then **7 coins**. If you cannot pay, you may not place the fish.
- With no fish in your supply, you cannot take this action.
- After placing the fish, immediately perform **one of the 4 main actions** (Build a Bridge, Build a Pagoda, Move 3, Hold a Festival). Note the board labels these slots "Extra Turn" — see §9.6 for which reading to implement.
- Using a fish **is** your secondary action for the turn: you cannot also claim a goal or take the Crow.
- Whenever a festival is held on an island where you have a worker — no matter who called it — you take **all** your fish back.

The price track is per player: your 1st fish costs 3, your 2nd 5, your 3rd 7, and the count resets as fish return to your supply. (See §9.5 — the July notes float a shared track instead.)

---

## 8. End of the game and final scoring

### Triggers — the game ends if **any** of these happens

- The **last Sōrin** is placed by a festival (score that festival normally).
- A player places their **last pagoda floor**.
- **All public goals** have been claimed (all 4 stacks exhausted).

The game finishes at the **end of the current player's turn**.

### Final scoring

1. Total all points accumulated during play.
2. The player holding the **Crow loses 10 points**.
3. **Island chain scoring.** Each player finds the longest chain of islands they can connect using **only their own colour bridges**, never passing through the same island twice, and scores from the board table:

   | Islands in chain | 4 | 6 | 8 | 10 | 12 | 14+ |
   |---|---|---|---|---|---|---|
   | Points | 5 | 10 | 15 | 20 | 30 | 40 |

   Chains below 4 islands score nothing. Values between thresholds score at the lower threshold (e.g. 7 islands scores 10).
4. The player with the **longest chain** of all gains a further **15 points**.
5. **Most points wins.** Tie-break: most coins. Still tied: shared victory.

---

## 9. Divergences and open questions — resolve these before coding

Every item below is a place where two current sources disagree, or where a rule exists in the data but not in the rulebook. My recommendation is given, but Dean should confirm each one.

### 9.1 Island worker capacity — **resolved, use 4 / 5 / 6**
Rulebook v9 and the printed capacity tokens (April 2026) both say Small 4, Medium 5, Large 6. The `Islands` tab of `Firefly Festival v3.xlsm` still says 2 / 4 / 6. **Use 4 / 5 / 6**; the spreadsheet row is stale. Worth deleting it so it stops causing confusion.

### 9.2 Number of public goal types — rulebook is out of date
`goal_cards.csv` (25 Jul) marks **Infrastructure** ("Build this many bridges, or more") and **Ready to Go!** ("Have this many workers on the starting islands") as **Deprecated**. That leaves **6 active types**: Architect, Diversity, Empire, Merchant, Hubs, Tower.
Rulebook v9 still says "select 4 public goal types from the 7 available" and shows *Ready to Go* in its goal gallery. **Recommendation: 4 chosen from 6 active types**, and the rulebook text/gallery needs updating.

### 9.3 Private goals give a bonus — on the board, missing from the rulebook
The board's Private Goals panel reads *"Gain VP, choose 1 bonus: +1 worker or 2 coins."* Rulebook v9 says only "gain the points shown on the card". The board is the newer artefact and the private goal card *Palace Patron* implies live board rules. **Recommendation: implement the bonus (choose 1 worker or 2 coins on completing a private goal)** and add it to the rulebook. Confirm whether the recruited worker goes to a start island like other recruits.

### 9.4 Water reward values — a 7-point lantern exists on the board
Rulebook v9's water reward table lists 2 coins / recruit worker / private goal / **5 points**. Board v21 clearly shows **both 5 and 7 point lanterns** on water spaces. **Recommendation: implement both**, and add the 7-point lantern to the rulebook table. The definitive positions and counts are in `images/Game Board v21.png`.

### 9.5 The fish area is called the "Palace", and the price track may change
Three separate open threads here:
- **Naming.** Private goal cards refer to fish being "in the **Palace**" (*Fishy*: "have all 3 fish in the Palace"; *Palace Patron*: "gain back 3 fish after a festival"), and the spreadsheet lists **5 "Palace Used Markers"**. Rulebook v9 calls it "the Fish area" and the board panel is unlabelled. **Recommendation: settle on "the Palace"** and use it consistently in the rulebook, card text and the JS UI.
- **Shared vs personal price track.** `Changes 2026-07-08.txt` proposes *"Common path for spending fish — increasing price which is shared across all people… OR, everyone just has their own track — so 1 marker instead of 3."* This is still undecided in the notes. Rulebook v9 and board v21 both describe a **per-player** escalation of 3 / 5 / 7. **Recommendation: build per-player 3/5/7 as canon**, but keep the price schedule in a config constant — if the shared track is adopted it changes the economy substantially.
- **What are the 5 Palace Used Markers for?** They are in the component list with no rule attached. Possibly the shared-track markers from the note above.

### 9.6 Fish reward: "one main action" or "an extra turn"?
Rulebook v9: after placing a fish you "may immediately perform **one of the 4 main actions**". Board v21 labels each fish slot **"Extra Turn"**. These differ — a full extra turn would also grant another secondary action, and possibly another Crow income tick. **Recommendation: implement "one main action"** (the rulebook is explicit and the board label is likely shorthand), and relabel the board panel to avoid the ambiguity.

### 9.7 Island bonus tokens vs printed island rewards
The island tile art has the pagoda reward **printed on the tile** (e.g. the Small tile shows a boxed "1 coin"). But the spreadsheet defines **18 separate "Island Bonus Tokens"** (`20mm` tab) whose distribution is: large-backed 4 coins ×4, large 3 coins ×3, small 2 coins ×3, small 1 coin ×3, medium private goal ×3, medium worker ×2.
Two readings: either the rewards are fixed per tile, or bonus tokens are dealt onto islands at setup for variability. The rulebook's setup has no step for placing bonus tokens. **Question for Dean: are rewards printed and fixed, or randomised via tokens?** This matters for the JS setup routine. Note also that the medium token art is a **single** worker icon while the rulebook says **recruit 2 workers** on medium islands.

### 9.8 Move 3 may now grant a coin
`Changes 2026-07-08.txt`: *"Move 3 — is Move 3 + gain a coin"*. Not in rulebook v9 or on board v21. **Question: is this adopted?** It is a meaningful economy change (a reliable income action). Recommendation: hold it behind a flag until playtested.

### 9.9 End-game chain: longest *path* or largest *connected group*?
Rulebook v9 and the board both describe the longest **chain** of islands connected by your bridges "without passing through the same island twice" — i.e. a simple path. `Changes 2026-07-08.txt` says *"End game scoring — largest group of connected islands"* — i.e. the size of your largest connected **component**, which is easier to score and much easier to compute, but rewards hubs rather than long routes.
**Question: which?** This is the single most important open item for the JS build — longest simple path is NP-hard in general (fine at 18 nodes with memoised DP over subsets, but worth knowing), whereas connected-component size is trivial. Recommendation: implement connected-component size **only** if Dean confirms the change; otherwise longest simple path.
Also confirm whether the chain diagram's numbers count **islands only** (my reading, and what both texts say) or islands + bridges — the board icon strip alternates island/bridge/island, which has caused confusion before.

### 9.10 Festivals and fish: "attendees get a fish"?
`Changes 2026-07-08.txt`: *"Festivals — everyone who attends gets a lucky fish."* Rulebook v9 and board v21 both say attendees take back **all** their fish. The note may be a restatement or may be a nerf to "recover one fish". **Question: unchanged (all fish), or one fish per festival?**

### 9.11 Crow or Raven?
The rulebook, board and most materials say **Crow**. Unique power #28 is called **The Raven Keeper** and its text says "your end-game **Raven** penalty". **Recommendation: pick one name** (Crow, to match the board) and fix the power card.

### 9.12 Component count mismatches
Rulebook v9 vs spreadsheet (25 Jul): Sōrin **15 vs 18**; coins **50 vs 60**; workers per player **12 vs 15**. The Sōrin number matters for game length — the setup table only ever uses up to 15 (6 players), so 18 may just be a manufacturing buffer. Worker count matters for the JS build because several recruit effects can hit the cap. **Question: what is the real per-player worker supply, 12 or 15?**

### 9.13 Misfortune / Crow goal cards — status unknown
The data defines a `beg` group with 10 copies of `goal_common_misfortune`, plus `goal_common_crow` art. Nothing in rulebook v9 references Misfortune cards. **Question: deprecated legacy, or a mechanic to be documented?**

### 9.14 Start island rules to confirm
Not stated anywhere I could find: **do start islands have a worker capacity?** Pagodas are forbidden there and no capacity token is defined for them. The private goal *Homebody* ("have 5 or more workers on a single starter island") implies at least 5 is legal, so they are probably uncapped. **Recommendation: treat start islands as uncapped**, and state it in the rulebook.

### 9.15 Unique power cards needing an editorial pass
The power text in the spreadsheet is inconsistent and a few cards are unbuildable as written — flagged individually in §12.

---

## 10. Public goal ladders (complete data)

Each type is a stack of 6 cards, revealed in order 1 → 6. Claiming the revealed card exposes the next one.

**Active types (6):**

| # | Architect — *build a bridge this length or longer* | Diversity — *workers on this many islands or more* | Empire — *a pagoda on this many islands or more* |
|---|---|---|---|
| 1 | length 2 → 3 VP | 4 islands → 3 VP | 2 islands → 3 VP |
| 2 | length 3 → 4 VP | 5 islands → 4 VP | 3 islands → 4 VP |
| 3 | length 4 → 5 VP | 6 islands → 5 VP | 4 islands → 5 VP |
| 4 | length 5 → 7 VP | 7 islands → 7 VP | 5 islands → 7 VP |
| 5 | length 6 → 9 VP | 8 islands → 9 VP | 6 islands → 9 VP |
| 6 | length 7 → 11 VP | 9 islands → 11 VP | 7 islands → 11 VP |

| # | Merchant — *have this many coins or more* | Hubs — *this many bridges from 1 island* | Tower — *a pagoda floor at this height or higher* |
|---|---|---|---|
| 1 | 8 coins → 3 VP | 2 bridges → 3 VP | height 2 → 3 VP |
| 2 | 10 coins → 4 VP | 3 bridges → 4 VP | height 3 → 4 VP |
| 3 | 12 coins → 5 VP | 4 bridges → 5 VP | height 3, on 2 islands → 5 VP |
| 4 | 14 coins → 7 VP | 3 bridges, from 2 islands → 7 VP | height 4 → 7 VP |
| 5 | 16 coins → 9 VP | 4 bridges, from 2 islands → 9 VP | height 4, on 2 islands → 9 VP |
| 6 | 18 coins → 11 VP | 5 bridges → 11 VP | height 5 → 11 VP |

Notes for implementers:
- *Architect* length = bridge **segments**.
- *Hubs* "3 x2" and *Tower* "3 x2" mean the condition must be satisfied on **two different islands simultaneously**.
- *Tower* asks for **your own** pagoda floor at that height (i.e. you own the floor sitting at that level), not merely a tall stack you contributed to. Confirm with Dean.
- *Merchant* is checked against your current coins; claiming does not spend them.

**Deprecated types (do not use — see §9.2):**

| # | Infrastructure — *build this many bridges or more* | Ready to Go! — *this many workers on the start islands* |
|---|---|---|
| 1–6 | 3 → 3, 4 → 4, 5 → 5, 6 → 7, 7 → 9, 8 → 11 VP | 6 → 3, 7 → 4, 8 → 5, 9 → 7, 10 → 9, 12 → 11 VP |

---

## 11. Private goals (complete data — 50 cards)

Points are one-off, gained when the goal is completed and revealed. Per §9.3, completion also grants a choice of 1 worker or 2 coins.

### Specific island connections

| # | Title | Requirement | VP |
|---|---|---|---|
| 1 | Corner to Corner | Build a continuous connection of your own bridges between the 2 starting islands | 10 |
| 2 | Corner Connection | Build a continuous connection of your own bridges between any two corner islands | 10 |
| 3 | Hub Master | Have 3 bridges starting from the same island | 7 |
| 4 | Right Corridor | Build bridges connecting 3 islands in a vertical line | 6 |
| 5 | Left Alliance | Build bridges connecting 3 islands in a horizontal line | 6 |
| 6 | Big Walk | Build bridges connecting 4 islands in an unbroken loop (A/B/C/D/A) | 10 |
| 7 | Small Walk | Build bridges connecting 3 islands in an unbroken loop (A/B/C/A) | 8 |
| 8 | Island Neighbours | Have pagoda pieces on 3 islands connected together by your bridges | 6 |

### Bridge achievements

| # | Title | Requirement | VP |
|---|---|---|---|
| 9 | Master Builder | Have 2 bridges connecting to the same island | 5 |
| 10 | Long Road | Build a bridge of at least 4 pieces | 8 |
| 11 | Double Bridges | Have 2 bridges connecting the same island pair | 6 |
| 12 | Toll Collector | Have bridges to at least 4 different islands | 5 |
| 13 | Bridge Baron | Have built at least 5 of your personal bridge pieces | 5 |
| 14 | Efficient Engineer | Have at least 3 bridges of length 3+ | 9 |

### Meeple placement

| # | Title | Requirement | VP |
|---|---|---|---|
| 15 | Widespread Influence | Have meeples on at least 5 different islands (starting islands count) | 8 |
| 16 | Bring a Friend | Score if you start a festival and have the fewest workers | 7 |
| 17 | Majority Rule | Have most meeples on at least 3 different islands simultaneously | 9 |
| 18 | Starter Dominance | Have most meeples on both starter islands simultaneously | 10 |
| 19 | Dancing Alone | Score if you start a festival with no other player's workers present | 10 |

### Pagoda achievements

| # | Title | Requirement | VP |
|---|---|---|---|
| 20 | Tall Tower | Have a pagoda floor on level 5 | 7 |
| 21 | Wide Empire | Have a pagoda floor on at least 4 different islands | 10 |
| 22 | Size Collector | Have a pagoda floor on at least one Small, one Medium and one Large island | 5 |
| 23 | Double Towers | Have 2 of your pagoda floors on level 4 or higher | 9 |
| 24 | Island Monopoly | Have 3 or more pagoda floors on a single island | 10 |

### Economic and mixed

| # | Title | Requirement | VP |
|---|---|---|---|
| 25 | Wealthy Merchant | Have 10 or more coins | 6 |
| 26 | Palace Patron | Gain back 3 fish after a festival | 5 |
| 27 | Festival Fortune | Score if you start a festival on an island with 3+ opponent meeples on it | 8 |
| 28 | Fishy | Have all 3 fish in the Palace | 7 |
| 29 | Size Matters | Have meeples on islands of all 3 sizes (Small / Medium / Large) | 7 |
| 30 | Come Together | Score if you start a festival that invites meeples from 2 different islands | 9 |

### Additional

| # | Title | Requirement | VP |
|---|---|---|---|
| 31 | Water Wealth | Score when you collect 2 water bonuses with 1 bridge | 8 |
| 32 | Starter | Have 3 or more bridges touching either starter island | 8 |
| 33 | Goal Achiever | Claim at least 3 public goal cards | 5 |
| 34 | Can I Come? | Apart from the start islands, be on an island with every other player | 5 |

### Bridge focused

| # | Title | Requirement | VP |
|---|---|---|---|
| 35 | Dead End | Have at least 3 bridges that connect to islands with no other bridges | 10 |
| 36 | Bridge Builder | Have built at least 8 of your bridge pieces | 7 |
| 37 | Parallel Lines | Have 2 separate bridges of length 3+ running parallel (same orientation) | 8 |
| 38 | Spider's Web | Have bridges connecting to 6 or more different islands | 10 |

### Pagoda focused

| # | Title | Requirement | VP |
|---|---|---|---|
| 39 | Ground Floor | Have pagoda floors on at least 6 different islands | 10 |
| 40 | Skyscraper | Have pagodas on 2 islands both at level 3 or higher | 7 |
| 41 | Small Wonder | Have a pagoda at level 4 or higher on a small island | 8 |
| 42 | Monopolist | Have the highest pagoda on at least 3 different islands simultaneously | 10 |

### Worker focused

| # | Title | Requirement | VP |
|---|---|---|---|
| 43 | Lone Wolf | Have exactly 1 worker on at least 4 different islands simultaneously | 7 |
| 44 | Overcrowded | Have 3 or more of your own workers on a single island | 5 |
| 45 | Homebody | Have 5 or more workers on a single starter island | 5 |
| 46 | Explorer | Have workers on at least 3 large islands simultaneously | 8 |

### Mixed (starter-level, low VP)

| # | Title | Requirement | VP |
|---|---|---|---|
| 47 | First Steps | Have bridges connecting to 3 different islands | 3 |
| 48 | Rising Sun | Have a pagoda at level 2 or higher on any island | 3 |
| 49 | Well Travelled | Have workers on 4 different islands simultaneously | 3 |
| 50 | Pocket Money | Have 8 or more coins | 3 |

**Wording that needs tightening before implementation** (ambiguous as written):
- #4/#5 *Right Corridor* / *Left Alliance* — "vertical/horizontal line" is grid-relative; the titles say right/left but the text says vertical/horizontal. Which governs?
- #16 *Bring a Friend* — "fewest workers" on the island, or fewest in total among all players?
- #26 *Palace Patron* — "gain back 3 fish" presumably means all 3 return at once, i.e. you had all 3 placed. Clarify.
- #30 *Come Together* — "invites meeples from 2 different islands" = the firefly bonus draws workers from at least 2 connected islands. Confirm.
- #31 *Water Wealth* — a single bridge covering 2 reward spaces.
- #37 *Parallel Lines* — "same orientation" = both horizontal or both vertical.
- #42 *Monopolist* — "highest pagoda" = you own the topmost floor on that island.
- Several cards say "simultaneously", implying a snapshot check at the moment of claiming; the rest should be read the same way except the "score if you start a festival" cards (#16, #19, #27, #30), which are triggered checks.

---

## 12. Unique player powers (variant, 30 cards)

**Variant rule:** once players know the game, shuffle the power deck and deal each player 2 cards. Each player secretly keeps 1 and discards the other, then all reveal and read their power aloud. Some cards change starting resources instead of granting an ongoing power.

Baseline start (no power): 5 coins, 20 bridge pieces, 12 pagoda floors, 4 workers on the board (2 per start island) + the rest in supply, 3 fish, 2 private goals.

| # | Title | Power | Starting resources |
|---|---|---|---|
| 1 | The Abbot | Each time you build a pagoda, place a worker from your supply onto that island for free. Worker cap applies. | −1 total worker |
| 2 | The Architect | You may build a bridge without needing a worker on an adjacent island. | −2 bridge pieces |
| 3 | The Ascetic | Each time you recruit a worker, gain 2 pagodas to your personal supply. Your pagodas always score double. ⚠ | 7 coins, 0 pagodas ⚠ |
| 4 | The Calligrapher | Once per turn, you may spend 3 coins to draw 1 additional goal card. | 4 coins |
| 5 | The Chronicler | When you call a festival, draw 3 goal cards. | −1 bridge piece |
| 6 | The Developer | Each time you build a bridge, recruit 1 worker to one of the starting islands. | −2 total workers |
| 7 | The Devotee | Each time you build a pagoda, draw 1 goal card. | −1 bridge piece |
| 8 | The Dreamer | No special power. | 7 coins, 6 private goals |
| 9 | The Elder | Your workers score you +1 VP during any festival. | −1 total worker |
| 10 | The Ferryman | Cross other players' bridges for free — no coin cost. | 7 coins, −2 bridge pieces |
| 11 | The Fisher | Your single fish token is permanently available and always costs 5 coins — never scales. | Default (1 fish) ⚠ |
| 12 | The Focused | Every time you complete a private goal, immediately draw a replacement. | Default |
| 13 | The Gatekeeper | Other players cross your bridges for free. Each time they do, you gain 1 coin from the bank. | 4 coins, −2 bridge pieces |
| 14 | The Hermit | After moving, gain 1 coin for every island where you are the sole worker. | Default |
| 15 | The Hermit Monk | Place your starting worker on any island. When recruiting, new workers may be placed on any empty island. | 7 coins, 1 starting worker |
| 16 | The Host | When you call a festival, recruit 1 worker for free. | Default |
| 17 | The Innkeeper | Whenever you recruit a worker, also draw 1 private goal card. | −2 total workers |
| 18 | The Isolationist | Bridge building costs are capped at 4 coins regardless of length. | 7 coins, 25 bridge pieces |
| 19 | The Lantern Maker | Every time you place a pagoda, gain 2 coins. | Default |
| 20 | The Merchant | You have an extra fish token in a neutral colour. It always costs 3 coins regardless of the track. | 4 coins, +1 neutral fish |
| 21 | The Merchant Prince | No special power. | 15 coins |
| 22 | The Moneylender | Fish always cost +1 coin extra throughout the game. | 20 coins |
| 23 | The Oracle | Complete one goal as your secondary action as normal, then complete a second goal as your main action in the same turn. | 4 coins, −1 bridge piece |
| 24 | The Patriarch | No special power. | 7 coins, 4 workers across 4 islands |
| 25 | The Patron | When you call a festival, gain coins equal to the number of pagodas on that island. | −1 pagoda |
| 26 | The Pilgrim | Your base Move action is Move 4 instead of Move 3. | 7 coins, −3 bridge pieces |
| 27 | The Pioneer | No special power. | 7 coins, 4 bridge segments pre-placed |
| 28 | The Raven Keeper | Your end-game Crow penalty is −5 VP instead of −10. Income while holding the Crow is 3 coins per turn instead of 2. | 4 coins, −1 bridge piece |
| 29 | The Surveyor | When you build a bridge, you may move any number of workers from anywhere on your connected network to the new island. | Default |
| 30 | The Temple Keeper | You may build pagodas without needing a worker on the island. | 7 coins, −2 pagodas |

⚠ **Cards that need a rewrite before they can be implemented:**
- **#3 The Ascetic** — the spreadsheet reads "gain 2 pagodas… your pagodas always score double 6VP", with setup notes "+2 coins, start with 2 pagodas" but resources "0 pagodas". Three conflicting statements. What is the actual card?
- **#11 The Fisher** — "your single fish token" implies this player has 1 fish rather than 3, but starting resources say "Default". Is it 1 fish at a flat 5 coins, or 3 fish each at a flat 5?
- **#24 The Patriarch** — "place 2 extra workers on any island" vs "4 workers across 4 islands". Does this player still start 2-per-start-island, or spread 4 singly?
- **#28** — rename Raven → Crow (§9.11).
- **#4 / #5 / #7** — "draw 1 goal card": public goals are a fixed board display, so this must mean a **private** goal. Confirm.
- **#9 The Elder** — "+1 VP during any festival": per worker of yours on the scoring island, presumably, and at any festival, not just ones you call. Confirm.
- **#20 vs #22** — The Moneylender's "+1 coin" and The Merchant's "always 3 coins" interact; state which wins if both are in play (they can't be, one power each — but The Merchant's own neutral fish vs a Moneylender opponent is fine).
- **#18 The Isolationist** — 25 bridge pieces vs "+5 neutral bridges": are the extra 5 neutral (unowned, no tolls, don't count for chain scoring) or just 5 more of their own? "Neutral" implies the former, which matters a lot for chain scoring and tolls.

---

## 13. Implementation notes and edge cases

Things the JS build will need decisions on that the rulebook does not spell out:

**Counting and ownership**
- A pagoda stack's **height** is the total of all floors, regardless of owner. Festival height requirements and Tower goals both use board height, but Tower asks about *your* floor at a given level — track floor ownership per level.
- A **bridge** is one game object made of N segments. Almost everything counts bridges (festival requirement, festival scoring, tolls, Hubs goals); only bridge cost and Architect goals count segments.
- Festival **majority** counts pagoda floors + bridges touching the island + workers as one undifferentiated pool of "pieces", per owner. Ties allowed.

**Timing**
- Water rewards resolve **after** the bridge is paid for and placed. Do not let a reward fund its own bridge.
- Pagoda rewards resolve immediately on placement.
- Crow income triggers at the **start of your turn**, so the turn you take the Crow you do not collect.
- Recruited workers go to **either start island** (player's choice), except where a power overrides it. Island capacity applies — decide whether a recruit is lost if both start islands are full (if start islands are uncapped per §9.14, this cannot happen).
- Sealing the pagoda happens **before or as part of** scoring; either way no floors can be added afterwards, and the island is permanently inert.

**Legality checks**
- Bridge: straight line, no crossing existing bridges, ≤3 bridges per island pair, worker on one end, coins ≥ segments, bridge pieces in supply ≥ segments.
- Pagoda: worker present, not a start island, stack height < 5, not sealed, pagoda floor in supply.
- Move: island capacity enforced at the end of each movement for the destination (pass-through allowed), and re-verified at end of turn; coins available for tolls; connected same-owner network collapses to 1 movement — this needs a per-colour connected-component search, not a per-bridge step count.
- Festival: all four requirements, island not already sealed.

**Scoring order in a festival** — implement exactly as §6: seal, all-players island scoring, caller's firefly bonus, fish return. Score-track wrap past 99 needs the +100 marker equivalent.

**Game end** — check all three triggers after each action, but always complete the current player's **whole turn** before final scoring.

**Final chain scoring** — see §9.9 first. If it stays "longest simple path", at 18 islands a bitmask DP over subsets per player is comfortably fast. If it becomes "largest connected group", it is a single union-find pass.

---

## 14. Quick reference (one screen)

**Turn:** 1 Main Action + optionally 1 Secondary Action (either order).

**Main:**
- **Bridge** — worker on either island; 1 coin/segment; straight line; whole bridge at once; water rewards after paying; free move across the new bridge; max 3 per island pair; never removed.
- **Pagoda** — worker on island; free; max height 5; never on start islands; take the island's pagoda reward.
- **Move 3** — 3 movements; your own connected network = 1 free movement; 1 coin per rival bridge to its owner; capacity 4/5/6, pass through but don't stop.
- **Festival** — min pagoda height 1/3/5; bridges ≥ pagoda height; your worker present; majority of pieces (ties OK).

**Secondary:**
- **Public goal** — claim the revealed card you satisfy; next card reveals.
- **Private goal** — reveal and score; no replacement; +1 worker or 2 coins (§9.3).
- **Crow** — pay 4 VP (need 4+); take 3 coins or 2 workers; then 2 coins at the start of each of your turns; −10 VP at game end.
- **Fish** — pay 3 / 5 / 7 coins, then take one main action.
- Only **1 goal per turn**. The fish **is** your secondary action.

**Festival scoring:** seal with Sōrin → every player scores island value per worker/floor/bridge → caller gains 2 VP per worker on the island and on every directly bridged island → everyone with a worker there recovers all fish.

**Game end (any):** last Sōrin placed · a player places their last pagoda floor · all public goals claimed. Finish the turn, then score.

**Final:** Crow holder −10 · longest own-colour island chain 4/6/8/10/12/14+ = 5/10/15/20/30/40 · longest chain overall +15 · most points wins, ties to most coins.
