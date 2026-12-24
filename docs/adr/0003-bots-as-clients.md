# ADR 0003: Bots are clients, and the room runs anywhere

- Status: accepted
- Date: 2026-09
- What bots may know is narrowed by [ADR 0007](0007-bots-know-what-players-know.md)

## Context

We wanted a single player mode: the full game, five against five, without a
server or anyone else online. That needs two things the codebase did not have:
a way to run a match offline, and opponents and teammates who are not people.

The architecture from [ADR 0001](0001-hybrid-authority.md) draws one line:
clients own their movement, the server owns every outcome, and the two talk
only in intents and outcome events. `GameRoom` already sat behind a
`RoomTransport` port with no sockets, timers or Node in it, and the whole
simulation it uses lives in `shared/src/sim`. The question was where to put
the bots and the offline room without drawing a second line.

Options considered for the bots:

1. **Bots inside the room.** `GameRoom` grows a `stepBots()` that moves and
   shoots them directly. Cheapest to write, but the room then has two ways to
   change state, and every rule (fire rate, reload, throw cooldown, pickup
   reach) would need a bot-side copy or a bypass.
2. **Bots as clients.** Bots produce the same intents a browser does and
   receive the same outcome events; the room cannot tell them apart except by
   a flag it sets itself. Every rule stays in one place and every anti-cheat
   check the room does for people it does for bots.
3. **Bots in a separate process** talking real socket.io. Honest, but heavy
   for an offline mode and impossible in a browser tab.

Options considered for the offline room:

1. **A second, simplified simulation on the client.** Diverges immediately.
2. **The real `GameRoom` in the tab.** Requires it to be importable from
   `app`, which means moving it out of `server`.

## Decision

- **Bots are clients.** `shared/src/bots/` produces intents (`player:position`,
  `weapon:shoot`, `grenade:throw`, `pickup:claim`, `world:interact`,
  `player:respawn`) through `room.applyIntent`, stamped with the room clock,
  exactly like the `MemoryClient` used in tests. Bots own their movement and
  their `Inventory` like any client; the room owns hits, HP, kills, pickups
  and the match for them like any client. The one difference: bots read the
  room's state directly (`BotSenses`) instead of waiting for snapshots. That
  is a shortcut, not a privilege; nothing they read lets them do anything a
  snapshot reader could not.
- **The room seats bots; clients cannot.** `GameRoom.addBot(name)` is the only
  path to `bot: true`. `user:joined` always produces `bot: false`. The flag
  rides on `PlayerSnapshot` and `LeaderboardEntry` so UIs can tag bots, and
  `contract.test.ts` pins that no client payload can carry it.
- **`BotDriver` is a transport tee.** It implements `RoomTransport`, forwards
  everything to the real transport, and hands the messages meant for a bot to
  that bot's brain. The room is built on the driver; the driver is bound to the
  room. Bots are ticked before the room each step, so their intents land in
  the tick that follows, as a client's would.
- **Bot logic is pure shared sim code.** No Three.js, no sockets, no timers.
  Deterministic under a seed, so a whole bot match can be asserted in a
  Vitest run through `GameRoom` + `MemoryTransport`
  (`shared/src/bots/botMatch.test.ts`).
- **Navigation is baked, not authored.** `NavGrid` rasterizes the shared
  `MapLayout` colliders inflated by half a player; A* with string-pulling;
  crates, gates and harmful clouds are a dynamic layer the driver re-marks.
  Bot movement is client-trusted, so the grid inflation and the "never
  inside a solid box" test are what keeps bots honest.
- **The room moved to `shared/src/room`** (`GameRoom`, `outcomeResolution`,
  `transport`, `tickLoop`, `memoryTransport`, plus the new `PausableClock`
  and `LocalTransport`), exported as the subpath `@threejs-shooter/shared/room`
  so it can import the sim from `@threejs-shooter/shared` without a cycle.
  `server/` keeps only what needs Node: the socket.io adapter, the level
  loader and the Express entry. `app` never imports `server`.
- **Single player is the same client on a loopback.** `LoopbackSocket`
  implements `RawSocket` over a `LocalTransport`; `NetworkClient` switches
  backends (`useRemote` / `useLocal`) behind one stable instance, so every
  renderer, the HUD and the match UI are untouched. `LocalMatch` owns the
  room, the pausable clock, the tick loop and the bots; Escape really pauses.

## Consequences

- One rulebook. A bot cannot fire faster, reach farther or reload quicker than
  a person without also letting a person do it; a fix to a rule fixes both.
- Bots are portable. The same `BotDriver` can fill a half-empty online room
  later by wrapping the socket.io adapter; nothing in it knows about the
  browser.
- Bot bugs look like cheating clients. Because movement is client-trusted, a
  bot walking through a wall is not something the room catches. Tests guard
  the nav grid; the room does not.
- The client bundle now contains the room and the bots. That is a few dozen
  kilobytes of pure TypeScript and was already mostly there as `shared/sim`.
- Main-thread cost. Nine brains thinking at 10 Hz with cached paths and a
  per-tick occluder cache measure around 1 ms per 20 Hz tick in tests. If
  that ever hurts frame time, `LocalMatch` can move to a Web Worker: the
  loopback boundary is already message-shaped.
- Bots read a copied `GameRoom.botObservation()` snapshot, so `BotSenses` is
  coupled to the room's deliberate bot observation seam rather than its live
  maps. Widening what the room exposes to bots is a deliberate act, not a side
  effect of a snapshot change.

## Out of scope

- Server-side lobby filling with bots (a later reuse of `BotDriver`).
- More than one difficulty preset; `BotProfile` is data, so adding one is
  cheap once the default is tuned against real play. (Added in
  [ADR 0007](0007-bots-know-what-players-know.md).)
- Authored waypoints, cover points or lane scripting. The grid and the
  utility scores are meant to make the default arena play without them.
