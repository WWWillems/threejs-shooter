# ADR 0006: Players only know what they could see

- Status: accepted
- Date: 2026-12

## Context

The camera hangs high above the street and looks over every wall. Until now it
also showed every enemy behind them, so there was no hiding, no flanking and
nothing to scout: whoever looked at the screen knew where everyone was. The map
has corners, alleys and cover that did nothing.

Decisions, with the alternatives we did not take:

1. **What a player sees.** A cone in front of them, or all around. A cone needs a
   picture of its own to be understood and punishes players for where the mouse
   happens to be. Chosen: all around, as far as there is a clear line.
2. **What blocks it.** The rendered meshes, or the boxes bullets stop on. Chosen:
   the boxes, so that "I see you" and "I can shoot you" agree, plus smoke, minus
   things too thin to hide a person.
3. **Who decides.** Hiding enemies only on the client is a few lines, but every
   position still arrives and a modified client draws it. Only on the server means
   people appear a round trip late, right at the corner where it matters most.
   Chosen: both. The server leaves out who is not in view and not about to be;
   the client makes the exact cut every frame with the same `SightLines`.
4. **How to show it.** Black fog would bury the street the game is about.
   Chosen: ground out of view keeps its light at half strength and loses some
   colour, and only up to about head height, so lit windows stay lit.
5. **What the team shares.** Drawing teammates' sightings in the street would
   undo the hiding in a five-player team. Chosen: they show on a minimap.

## Decision

- `SightLines` in `shared/src/sim/sight.ts` is the one rule, mutual by
  construction. `lookAround` in `shared/src/room/sightings.ts` applies it to every
  pair of opponents once per tick.
- `GameRoom` sends each player their own snapshot. A hidden enemy is still listed
  (name, team, status, HP) but has no `position` or `pose`. `user:joined` and
  `player:respawn` leave the place out in the same way.
- An enemy is sent from the moment that both players moving 2.4 m, a quarter of a
  second at a run, could bring them into view. In simulated bot matches 0.1% of
  sightings came with less than 150 ms of notice; looking 2 m aside from where
  they stand, the first version, left 27%.
- `spotted` carries what living teammates see, `footsteps` what can be heard of
  the ones who are hidden.
- Bots kept their own, shorter sight until [ADR 0007](0007-bots-know-what-players-know.md).

## Consequences

- A snapshot can no longer be built once and broadcast; the pairs cost about
  0.4 ms per tick in a full room.
- The client can only animate, aim at and hear in detail who it is told about.
  Anything new that needs a remote player's place must cope with not having one.
- A modified client still learns a little: enemies about to appear, and the
  places in `combat:hit`, `weapon:shoot` and blasts, which go to everyone.
- Whoever adds a prop that is thin or see-through has to say so in `SightLines`,
  or it hides people.

## Out of scope

- Hiding shots and blasts from players out of earshot.
- Peeking around corners further than a shoulder, or seeing someone's shadow.
- Spectating a teammate after death.
