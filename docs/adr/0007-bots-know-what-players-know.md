# ADR 0007: Bots know what a player would know

- Status: accepted
- Date: 2026-12

## Context

Bots read the room directly ([ADR 0003](0003-bots-as-clients.md)) through senses of
their own: a shorter sight than players have, no hearing, and in Money Run the
place of an enemy carrier through any wall. Once players only knew what they could
see ([ADR 0006](0006-line-of-sight.md)) that was unfair both ways: a bot could be
shot from where it was blind, and could chase somebody it had no way of knowing
about. In a fight they stood still three quarters of the time, often inside each
other, and they all played alike.

Decisions, with the alternatives we did not take:

1. **What a bot knows.** Give it each player's snapshot, or keep the direct seam
   and filter it. Chosen: filter in `BotSenses`, with the very same `SightLines`,
   `audible` and minimap rule. Parsing snapshots would cost more and say the same.
2. **How to make them easier.** Blunt their senses, or their hands. Chosen: hands,
   and time to react. A bot that does not notice you looks broken; one that notices
   and misses looks human.
3. **How to keep a team from being a firing squad.** Weaker aim for all, or turns.
   Chosen: turns. At most `attackers` of a team fire at one enemy at a time, the
   rest keep moving into position.
4. **How to make them differ.** Random numbers, or characters. Chosen: five styles,
   one of each per team, laid over the difficulty by `profileFor`.
5. **Finding cover.** Authored points, or looked up on the spot. Chosen: looked up
   (`findCover`), as ADR 0003 did for paths. The level can change without anybody
   placing markers.

## Decision

- `BotSenses` is the only way a brain looks at the room, and answers what a player
  in the bot's place would know. What is out of sight lives in `BotMemory` and fades.
- `BotBrain` decides; `BotBody`, `BotAim` and `BotTactics` do the rest. Bots move by
  the speeds in `sim/locomotion.ts`, which moved to `shared` for it.
- The offline menu asks for easy, normal or hard. "Normal" was tuned against the
  bots before it. A stand-in player (the old brain with an average aim) died 2.1
  times a minute in Deathmatch, as before (2.0), and 2.4 in Money Run (1.7); on
  easy about once, on hard 3.6 times.
- `NavGrid.forMap` blocks everything out of reach of the spawns. A bot retreating
  into a closed building used to search the whole map for a way in.
- At most two paths are planned per tick, over all bots.

## Consequences

- Hiding, crouching past and flanking work on bots, and a gunshot draws them.
- Anything new that players can or cannot perceive has to go into the shared rule
  (`SightLines`, `audible`), not into the bots.
- Tuning is only comparable by simulation: a change that makes bots move better also
  makes them harder to hit, so measure deaths, not hit rates.
- Bots hold fire when a teammate could be hit, so a crowd shoots less than its size.
