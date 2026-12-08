# ADR 0005: Money Run, an objective mode next to deathmatch

- Status: accepted
- Date: 2026-09

## Context

Rounds were decided on kills alone. Kills reward the same thing every
second of the round, so nothing pulls both teams to the same place at the
same time and nothing on the map is worth more than another corner. We want a
second way to play that creates those moments, without a second codebase: one
room (ADR 0004) runs deathmatch, another runs the new mode, and the same
simulation, transports, renderers and bots serve both.

The mode: every minute a bag of money appears mid-map. A player who picks it
up carries it back to their own base to bank it; the team with the most money
banked when the clock runs out wins.

Decisions that came up, with the alternatives we did not take:

1. **Where the mode lives.** A separate `MoneyRoom` subclass, or the mode as
   a property of the one `GameRoom`. Subclassing would duplicate join, kill,
   respawn and round handling for every future mode. Chosen: `MatchRules.mode`
   plus a `MoneyRun` world the room owns when the mode asks for it, like
   `InteractiveWorld` for props.
2. **What decides the round.** Kill limit versus an objective. Chosen:
   generalise `killLimit` to `scoreLimit` over an **objective score** the mode
   provides (kills in deathmatch, banked money here), with kills as the
   tiebreak so a round of good defence is not a draw. Money Run is
   **timeboxed**: `scoreLimit` is `null`, the clock always runs out.
3. **Bags versus bag count.** Counting bags makes every bag equal; the mode is
   more interesting when the late bags matter more. Chosen: each bag has a
   rolled value (250 / 500 / 1000, weighted) and every bag spawned in the last
   two minutes is worth double; teams compare money, not bags.
4. **The bag as its own entity** rather than a pickup kind. Pickups are
   consumed on claim; a bag has a lifecycle (loose, carried, dropped, banked)
   and must follow a player. Chosen: `MoneyBag` with a `MoneyBagState`, its own
   `money:*` events, its own renderer.
5. **Pickup rule.** Instant on proximity, like pickups, over a hold-to-take
   channel. Chosen: instant, `money:claim` from the client when it is within
   `MONEY_BAG_REACH`; the server re-checks reach, life, and that the player
   carries nothing. One bag per player.
6. **Drop rules.** Death, leaving and an explicit `money:drop` intent all put
   the bag on the ground where the carrier stood; a dropped bag lives 45 s and
   then vanishes. Untouched bags wait indefinitely, and their spawn point stays
   occupied so the cadence skips it rather than stacking bags. No speed or
   weapon handicap for carriers in this cut.
7. **Where bags and banks are.** Authored in the level, derived from the map,
   or both. The default level (Riverton) is a curated, non-mirrored map and is
   still being iterated on, so hand-placed coordinates would rot. Chosen:
   `deriveMoneyRunLayout(map, nav)` by default, with an optional `moneyRun`
   block in the `LevelDocument` (validated) that overrides it when a level
   wants to author the places. Derivation puts each team's bank at the
   walkable centre of its spawn zone and drops spawns on walkable ground along
   the bank-to-bank line, reachable from both banks and at least 12 m from
   either. Re-derive by loading the level; nothing is baked into JSON.
8. **Bots.** Ship bots with the mode or let them play deathmatch in a Money
   Run room. Bots that ignore the objective make the room pointless offline.
   Chosen: three new brain states, `fetch`, `carry` and `intercept`, scored
   like the others, acting through the same intents (ADR 0003).

## Decision

- `MatchMode = "deathmatch" | "money-run"`, `MatchRules.mode`,
  `MatchRules.scoreLimit: number | null`, `MatchInput.objectiveScores`,
  `roundWinner(objectiveScores, teamScores)`. `GameRoom.objectiveScores()`
  picks kills or `money.banked` by mode. `match.mode` and
  `match.objectiveScores` travel on every match block; `RoomSummary.mode` lets
  the menu say what a room plays.
- `shared/src/sim/moneyRun.ts` is the mode's pure simulation: constants,
  `MoneyRunLayout`, `MoneyBag`, `MoneyEvent`, `deriveMoneyRunLayout`, and the
  `MoneyRun` class (`tick`, `claim`, `drop`, `reset`). `GameRoom` creates one
  when `mode === "money-run"`, ticks it after the match step, turns its events
  into `money:spawned` / `money:taken` / `money:dropped` / `money:banked` /
  `money:expired` broadcasts, drops the bag of a player who dies or leaves,
  and carries `money: { layout, bags }` in `game:state` and `money` (the
  bags) in every snapshot. Banking scores `BANK_SCORE` (250) on the banker's leaderboard row
  and `banked` on it counts their money.
- Intents: `money:claim { bagId }`, `money:drop {}`. Both refused outside an
  active round like every other combat intent.
- Client: `MoneyRunRenderer` draws loose bags and the two bank rings, claims
  on proximity, and sends `money:drop` on B. The HUD formats objective scores
  by mode (`$1,750` in Money Run), shows a carry indicator, and announces
  spawns, takes and banks. `MatchPhaseUi` shows the objective on the board
  with kills beneath.
- Bots: `BotObservation.money` exposes the layout and bag snapshots.
  `fetch` walks to the nearest loose bag within 70 m and claims it, `carry`
  walks the carried bag to the team's bank, `intercept` chases a visible
  enemy carrier within 45 m. `engage` still wins when shot at.
- The server's `ROOMS` list runs one `deathmatch` and one `money-run` room.
  Single player offers both as offline rooms in the menu and builds
  `LocalMatch` in the chosen mode.

## Consequences

- Deathmatch behaves as before: `objectiveScores` is the same object as
  `teamScores`, the score limit is still 30 kills, and no money world exists
  in the room (`GameRoom.money === null`).
- The level layout is read, not remembered. Moving Riverton's spawn pockets
  or blocking the middle changes where banks and bags land the next time the
  level loads; the Money Run room test on the default level is the guard that
  the derivation still finds reachable spawns. When the map settles, author
  the `moneyRun` block and the derivation stops mattering for that level.
- A bag's position while carried is the carrier's position, which is
  client-owned. The bag is therefore as trusted as movement is (ADR 0001):
  a carrier who teleports into their bank banks. Acceptable for now; the bank
  check runs on the server against the same position everyone else sees.
- Kills still count in Money Run, on the board and as the tiebreak, so the
  deathmatch loop is intact inside the new one.

## Out of scope

- Carrier handicaps (slower, pistol only), stealing a carried bag without a
  kill, more than one bag per player.
- Bank zones that move, neutral banks, bag return timers to the spawn.
- A dedicated bag model and carry animation; the placeholder is a gold
  icosahedron and the carrier shows nothing on their body yet.
- More modes. The `MatchMode` union and `objectiveScores()` are where the next
  one starts.
