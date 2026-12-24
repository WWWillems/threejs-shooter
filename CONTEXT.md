# Context: the language of this codebase

Terms that carry a precise meaning here. Use them in code, comments, commits and
conversation; when a term stops fitting, change this file in the same change.

## Authority

**Hybrid authority.** Clients own their own movement; the server owns every
_outcome_. Rationale and rejected alternatives in
[ADR 0001](docs/adr/0001-hybrid-authority.md).

**Intent.** A client-to-server message asking for something that affects other
players or the world: `user:joined`, `user:leave`, `weapon:shoot`,
`grenade:throw`, `pickup:claim`, `money:claim`, `money:drop`,
`player:respawn`. The server may drop an
intent (fire-rate violation, throw cooldown, out of reach, already dead, room
full). Nothing changes in the world until the server says so.

**Outcome event.** A discrete server-to-client message stating that something
happened: `game:state`, `user:join-rejected`, `combat:hit`, `combat:kill`,
`player:respawn`, `crate:damaged`, `crate:destroyed`, `pickup:spawned`,
`pickup:taken`, `pickup:expired`, `grenade:exploded`, `money:spawned`,
`money:taken`, `money:dropped`, `money:banked`, `money:expired`,
`match:phase`. Clients
apply outcomes without question, including to the local player (HP, death,
team, spawn position).

**Full sync.** `game:state { selfId, players, crates, pickups, match, money }`: the
authoritative state of the whole world, sent to one player. A joiner gets one
as the answer to `user:joined`; every player gets one on each round reset.
Client renderers treat it as "whatever the server lists is what exists": missing
crates are removed, listed crates come back, pickups are rebuilt, the local
player stands where its own entry says.

**Cosmetic.** Anything a client draws that has no bearing on game state. Client
bullets are cosmetic: they fly, stop at the first thing they touch and leave an
impact mark, but never deal damage. The server's rebroadcast of `weapon:shoot`
is also cosmetic; it exists so other clients can draw the same bullet.

## Teams

Two fixed sides, **blue** and **red**, `MAX_TEAM_SIZE` (5) players each.
Rationale and rejected alternatives in [ADR 0002](docs/adr/0002-teams.md).

**Team.** `shared/src/sim/teams.ts`. Assigned by the server on join to the side
with fewer players (blue on a tie), never chosen or switched by the player.
Travels on every `PlayerSnapshot` and `LeaderboardEntry`. A player who leaves
and re-joins is a new player: fresh balanced assignment, kills reset.

**Leaving.** Two ways out, one code path. The connection drops, or the player
quits to the lobby from the pause menu and the client sends `user:leave` while
the socket stays open. Both reach `GameRoom.leave`, so both free a team slot
and tell everyone else the same `user:disconnected`. `NetworkClient` stops
re-joining on reconnect once you have left, as it does after a rejection.

**Join rejection.** `user:joined` is an intent. When both teams are full the
room answers `user:join-rejected { reason: "room-full" }` and registers
nothing; when the named room does not exist the adapter answers
`{ reason: "no-such-room" }` itself. The client's menu stays open and says
so. `NetworkClient` stops re-joining on reconnect after a rejection.

## Rooms

**Room.** One `GameRoom`: one set of players, one round loop, one mode. A
server runs several at once ([ADR 0004](docs/adr/0004-rooms.md)), each with a
unique readable **room id** (`GameRoom.id`: `deathmatch`, `money-run`) and a
**room name** for menus. Rooms never share players, chat or boards. The
single player room's id is `local`.

**Room registry.** `RoomRegistry` (`shared/src/room/RoomRegistry.ts`): the
server's rooms keyed by id. The socket.io adapter routes each `user:joined`
by its `roomId`; `GET /rooms` serves `registry.list()`, a `RoomSummary`
(`{ id, name, mode, players, teamSize, phase }`) per room, and
`GET /leaderboard/:roomId` one room's board. Discovery is HTTP only; no room
knows about the others.

**Room membership (socket).** A socket is in at most one room, the one its
last accepted `user:joined` named. Its other intents go there, or nowhere.
Joining another room leaves the current one first, as `user:leave` would.
`SocketIOTransport(io, roomId)` broadcasts to the socket.io room of that id,
which the adapter keeps in step with the game room's players.

**Server-picked spawn.** The join payload carries only a name. The server
picks the initial spawn, like every respawn, from the player's own **spawn
zone** and the joiner learns where it stands from its own entry in
`game:state`. The local player is not in the world until that arrives.

**Spawn zone.** The spawn points that belong to one team: `SpawnPoint.team` in
the level schema and `MapLayout`. Blue owns the south spawn street, red the
north one. `spawnPointsFor(team, points)` filters; `pickSpawnPoint` never
crosses zones. A level must give every team at least one point (validator
error) and should give each exactly `MAX_TEAM_SIZE` (warning).

**Team score.** `GameRoom.teamScores: { blue, red }`, kills per team this
round. An independent counter, not a sum of the leaderboard rows, so a
leaver's kills stay on the board until the reset. Carried on every
`combat:kill`, in the `match` block of every snapshot, and in the
`/leaderboard` response as `teams`, next to the per-player `players`.

**Team kill.** Friendly fire is on. Killing a teammate costs the kill it would
have earned: killer `kills -= 1`, `score -= 100`, team score `-= 1`; the
victim's death still counts. Totals may go negative. `combat:kill.teamKill` is
`true` so the HUD can say so. Suicides and world hazards (cars) credit nobody
and are not team kills.

## Match pacing

One room, one **round** at a time, forever. `shared/src/sim/match.ts` owns
the rules and the state machine; `GameRoom` steps it once per tick and
carries out its transitions.

**Mode.** `MatchMode = "deathmatch" | "money-run"`, `MatchRules.mode`: what
a room's rounds are decided on, fixed for the life of the room
(`GameRoomOptions.mode`, `matchRulesFor(mode)`). Every mode keeps the kill
totals; the mode says which score wins. On every `match` block as
`match.mode`, and on `RoomSummary.mode`.

**Objective score.** `MatchInput.objectiveScores`, `match.objectiveScores`,
`RoundResult.objectiveScores`: the per-team number the round is decided on.
Kills in deathmatch (the same object as `teamScores`), banked money in Money
Run. `GameRoom.objectiveScores()` picks it by mode; `stepMatch` only compares
numbers.

**Score limit.** `MatchRules.scoreLimit`: the objective score that ends the
round early (30 kills in deathmatch), or `null` for a **timeboxed** mode
that always plays out the clock (Money Run).

**Round winner.** `roundWinner(objectiveScores, teamScores)`: the team ahead
on the objective; on a tie the team ahead on kills (the **tiebreak**); else a
draw. In deathmatch the two are the same, so it is just "more kills".

**Phase.** Where the round loop stands, one of four:

- **warmup**: free play with no clock, while a team has nobody on it. Kills
  count on the board but decide nothing.
- **countdown**: `COUNTDOWN_MS` (5 s) frozen at spawn. Position intents are
  ignored, combat is off. Entered from warmup the moment both teams have a
  player, and from round end.
- **active**: the round proper, `roundMs` (8 min) or until a team reaches the
  mode's score limit. A team emptying mid-round does not stop it.
- **round end**: `ROUND_END_MS` (8 s) of results. Combat is off (no shooting,
  throwing, claiming, damage, or pickup spawns) and so is movement: players
  hold their spot, though they may turn, crouch and respawn. Then
  countdown again, or warmup if a team is gone.

**Reset.** What happens on the way into countdown (and from round end into
warmup): team scores and every leaderboard row go to zero, projectiles,
grenades and pickups are cleared, every crate is rebuilt from the map, every
player stands alive with full HP on their spawn street, and each player gets a
full sync. Teams are kept; a player's team changes only by leaving and
re-joining.

**Round result.** `{ winner: "blue" | "red" | "draw", teamScores,
objectiveScores }`, decided when the round ends: the team at the score
limit, otherwise `roundWinner` at the buzzer. Travels on `match:phase` when
entering round end, with the round's leaderboard rows, and in
`game:state.match.result` so a late joiner sees the board.

**Match block.** `match: { mode, phase, phaseEndsAt, teamScores,
objectiveScores }` on every snapshot, in `game:state` and in
`/leaderboard/:roomId`. `phaseEndsAt` is server time
(`null` in warmup); the client's **round clock** is `phaseEndsAt - serverTime`,
never a local timer. `match:phase` marks each transition for the UI moments
(countdown numerals, GO, the board); a client that missed it heals from the
next snapshot.

## Money Run

The objective mode ([ADR 0005](docs/adr/0005-money-run.md)): bags of money
appear mid-map on a cadence, a carrier walks one home to bank it, the team
with the most money banked at the buzzer wins. `shared/src/sim/moneyRun.ts`
owns the rules; `GameRoom.money` (a `MoneyRun`, `null` in deathmatch) runs
them once per tick and broadcasts what happened. Kills still count and break
ties.

**Money bag.** `MoneyBag { id, value, state }`, server-owned. Worth 250, 500
or 1000 (`MONEY_BAG_VALUES`, weighted), doubled when spawned in the
**late round** (last `MONEY_LATE_ROUND_MS`, 2 min). One bag per player.

**Bag state.** `loose { position, expiresAt }` or `carried { carrierId }`.
A carried bag has no position of its own: it is wherever its carrier is,
which is why `PlayerSnapshot` never mentions it and the HUD looks it up by
`carrierId`. A bag exists until it is banked or expires; `money` on every
snapshot and `money.bags` in `game:state` list the ones that do.

**Money spawn.** `MoneySpawn { id, position }`, a place a bag can appear.
Every `MONEY_SPAWN_INTERVAL` (60 s) of active round one free spawn gets a
bag (`money:spawned`). A spawn is not free while its last bag lies there
**untouched**; when every spawn is occupied the beat is skipped, so bags never
pile up. Untouched bags wait forever; only dropped bags expire.

**Bank zone.** `BankZone { team, position, radius }`, one per team. A living
carrier whose position is within `radius` (XZ, `BANK_ZONE_RADIUS` 3 m) of
their own team's zone banks on the next tick: the bag is gone, its value goes
on `money.banked[team]` (the mode's objective score), the banker earns
`BANK_SCORE` (250) on the board and `LeaderboardEntry.banked` grows by the
value. The enemy's zone does nothing for you.

**Money Run layout.** `MoneyRunLayout { spawns, bankZones }`: the mode's
places on a map. `MapLayout.moneyRun` when the level authors them (the
optional `moneyRun` block in `LevelDocument`, validated: at least one spawn,
exactly one zone per team); otherwise `deriveMoneyRunLayout(map, nav)`: each
team's bank at the walkable centre of its spawn zone, spawns on walkable
ground along the bank-to-bank line, reachable from both banks, at least 12 m
from either and 5 m apart. Derived on load, never baked, so a level that is
still moving (Riverton) keeps a sensible layout without maintenance.

**Claim.** `money:claim { bagId }`, an intent the client sends when it stands
within `MONEY_BAG_REACH` (the pickup reach) of a loose bag. Granted when the
bag is loose and in reach, the player is alive, carries nothing and the round
is active; either team may take any bag. Answered with `money:taken` to
everyone.

**Drop.** The carrier's bag falls where they stand and starts its
`MONEY_BAG_LIFETIME` (45 s). Three reasons, one code path (`GameRoom.dropMoney`):
`death` (the kill resolver), `leave` (`GameRoom.leave`), and `drop`, the
`money:drop` intent (B on the client). `money:dropped { reason }` tells
everyone where it lies; `money:expired` when nobody picks it up in time.

**Objective score in Money Run.** `money.banked`, dollars per team; the
HUD's team chip, the board and `/leaderboard/:roomId` format it as money
(`formatObjectiveScore`). The score limit is `null`: the round always plays
out the clock.

**Money Run bot states.** `fetch`: walk to the nearest loose bag within
`FETCH_RANGE` (70 m) and claim it on arrival; only the two nearest teammates
with their hands free go, and they fall back to patrol if it is gone or taken.
`carry`: run the carried bag to the team's own bank, over everything else;
still shoots at who gets close. `escort`: walk either side of a teammate who
carries, a person included. `intercept`: get between an enemy carrier and their
bank, going by where one of the team last saw them (`BotMemory`), never through
walls. All read `BotObservation.money` and act only through `money:claim` and
movement.

## Time

**Tick.** One step of the server simulation. `TICK_RATE` is 20 Hz
(`shared/src/types.ts`). All server physics (projectiles, grenades, car
contact) advance per tick with a fixed `dt`, independent of wall-clock jitter.

**Snapshot.** `world:snapshot { tick, serverTime, players, grenades, clouds, match, money?, spotted?, footsteps? }`,
sent to every player once per tick. Carries continuous state only; discrete
happenings go through outcome events. Snapshots are not delta-compressed, but
each player gets their own: everyone is listed in `players`, and enemies out of
sight without `position` and `pose` (see **Sight**).

**Replication.** The client module (`app/src/net/Replication.ts`) that buffers
snapshots and answers "where was everything at server time _t_?". Grenades are
interpolated between the two surrounding snapshots. Players are interpolated
between their _reports_: each `PlayerSnapshot` carries `positionAt`, the server
time at which the owning client _sampled_ its last `player:position` (the
client's `timestamp` mapped onto the server clock through a smoothed per-player
offset, so arrival jitter does not become uneven spacing), and a snapshot that
merely repeats the previous report adds nothing. Clients report from the render
loop faster than the tick rate so every snapshot carries a fresh report.
Rendering runs ~100 ms behind the newest snapshot (`interpolationDelayMs`) to
hide network jitter. Past a player's newest report the renderer extrapolates
along their last velocity for at most one tick (`maxExtrapolationMs`), then
holds; never across a teleport, a respawn or a stale track. Grenades never
extrapolate.

## Sight

Who knows where whom is. Rationale in [ADR 0006](docs/adr/0006-line-of-sight.md).

**Line of sight.** `SightLines.between` (`shared/src/sim/sight.ts`): whether two
players can see each other, eye to eye or one to the other's shoulder, up to
`SIGHT_RANGE` (45 m). All around, no cone. Blocked by whatever stops a bullet
and by smoke; chain-link lets it through, and lamp posts, tree trunks and signs
are too thin to matter. It is mutual, and the only definition: server and client
all use it, the bots included, so nobody is shot by a bot they could not have
seen.

**Hidden.** An enemy out of a player's sight. The server leaves their `position`
and `pose` out of that player's snapshots, `user:joined` and `player:respawn`;
the client draws no body, gun, muzzle flash or nameplate, and the crosshair does
not catch on them. Teammates are never hidden. Shots, blasts and hits still reach
everyone: a gunshot gives you away.

**About to appear.** An enemy who could come into view if both of you moved
`ABOUT_TO_APPEAR` (2.4 m). The server sends them already, so that they are there
in time; `PlayerSight` on the client settles the exact moment, frame by frame.

**Spotted.** An enemy a living teammate can see right now. `spotted` in the
snapshot lists them with x and z, for the minimap only: they are not drawn in the
street unless you see them yourself.

**Heard footstep.** `footsteps` in the snapshot: steps of hidden enemies within
earshot (25 m running, less walking, hardly any crouched), rounded to a metre and
without a name.

**Horizon.** `SightHorizon` (`app/src/core/sightHorizon.ts`): how far the local
player sees in every direction, for the ground. `GradedOutputPass` dims what lies
past it, up to head height and a bit, because the camera looks over walls the
player cannot; the minimap lights up what lies within it.

**Minimap.** `Minimap.ts`, top right: the player in the middle, up is up on the
screen. Teammates are dots with a nose, pinned to the rim when far; enemies are
diamonds, solid while you or a teammate see them, then hollow and fading where
they were last seen. In Money Run also the bags, the banks and who carries.

## Modules

**Contract.** `shared/src/events.ts` + `types.ts` + `contract.ts`.
`ClientToServerEvents` and `ServerToClientEvents` bind every event name to its
payload type; both socket.io ends are generic over them. `GAME_EVENTS` is
derived from the maps so a name lives exactly once. Adding an event means
adding it here and nowhere else.

**Simulation (shared).** `shared/src/sim/`: pure, deterministic TypeScript with
no Three.js and no sockets. `vec3`, `aabb` (box + swept segment), `projectile`,
`grenade`, `weapons` (the stat table), `pickups`, `mapLayout` (the deterministic
map both ends build from a seed), `spawnPoints`, `teams`, `match` (the round
loop), `moneyRun` (the bags), `sight`, `inventory`, `navGrid`, `rng`. The room runs it for real; the client
runs parts of it for cosmetics and for building the same map.

**GameRoom.** `shared/src/room/GameRoom.ts`: the whole game state (players,
teams, projectiles, grenades, crates, pickups, leaderboard, team scores, match
phase, the money world in Money Run) plus `join`, `leave`, `applyIntent`,
`addBot`, `tick`. Pure TypeScript;
talks outward only through a `RoomTransport` port. It lives in `shared` so the
same class runs on the server (one instance) and inside the browser for single
player. Imported as `@threejs-shooter/shared/room`, a subpath, so it can
depend on the sim without a cycle. `app` never depends on `server`.

**Transport / adapter.** `RoomTransport` (`shared/src/room/transport.ts`) is
GameRoom's outbound port: `send(playerId, …)` and `broadcast(…)`.
`server/src/adapters/socketio.ts` is the production adapter, one transport
per room and one `attachSocketIO(io, registry)` routing sockets to rooms;
`shared/src/room/memoryTransport.ts` is the test adapter with fake clients
that record what they receive; `shared/src/room/localTransport.ts` delivers to
listeners in the same tab. GameRoom tests run entirely through the memory
adapter.

**Tick loop / pausable clock.** `startTickLoop(tickable, hz, { now })` in
`shared/src/room/tickLoop.ts` drives `tick(dt, now)` on an accumulator and
returns a handle with `stop()` / `start()`. `PausableClock` is a clock whose
`now()` stands still while paused. The server ticks on `Date.now`; single
player ticks on a `PausableClock`, so Escape really halts the room.

**NetworkClient.** `app/src/net/NetworkClient.ts`: the client's single socket
wrapper. Typed `send`/`on`, `join(name, roomId)` with automatic re-join of the
same room after reconnect, `getLeaderboard` for that room, `fetchRemoteRooms`
for the menu. Everything on the client that talks to the server goes
through it; nothing imports `socket.io-client` directly. Its backend is
switchable: `useRemote()` points it at socket.io, `useLocal(room, …)` at a
room in this tab, without re-creating the listeners downstream.

## Single player

**Single player.** A match that runs without a server: the same `GameRoom`
lives in the browser tab (`app/src/singlePlayer/LocalMatch.ts`), ticked on a
`PausableClock`, filled to five against five with bots, and played through the
same renderers as online. The room is authoritative there too; the local
player is still a client of it. Chosen from the main menu; the pause menu
really pauses.

**Loopback.** `app/src/net/LoopbackSocket.ts` + `shared/src/room/localTransport.ts`.
A `RawSocket` whose `emit` is `room.applyIntent(LOCAL_PLAYER_ID, …)` and whose
listeners receive what the room's `LocalTransport` sends to that id, one
microtask later so ordering matches a network. `NetworkClient` cannot tell
the difference, so nothing above it changes.

**Bot.** A player driven by code instead of a person, `shared/src/bots/`. A
bot is a client in every way but the socket: it reads a copied
**bot observation** from `GameRoom.botObservation()` through `BotSenses`,
decides (`BotBrain`), and acts only through `applyIntent`, stamped with the
room clock, exactly like `MemoryClient`. It knows what a player in its place
would know, and no more ([ADR 0007](docs/adr/0007-bots-know-what-players-know.md)). Bots own their own movement and
inventory like any client and the room owns every outcome for them like any
client. Seated only by the room (`GameRoom.addBot`), never by a client intent,
so the `bot: true` on their `PlayerSnapshot` and `LeaderboardEntry` can be
trusted; UIs tag them with it.

**Bot observation.** The read-only snapshot seam between `GameRoom` and bot
logic. It copies the players, pickups, crates, clouds, interactive props,
spawn points, footsteps, match phase and (in Money Run) the money layout and
bags a bot may inspect for one tick. Bot actions still
enter the room through `applyIntent`; the observation grants no authority.

**Bot senses.** `BotSenses`: the only way a brain looks at the observation. Sees
by `SightLines` like everybody, is told the enemies teammates see (what a person
reads off the minimap), and hears footsteps by the same `audible` rule. Gunshots
within 40 m and hits come from the room's events; where they came from is
guessed, less exactly from further away. An enemy far off or behind the bot takes
longer to be noticed.

**Bot memory.** `BotMemory`: the **contacts** a bot cannot see right now: where
an enemy was last `seen`, from where one `hurt` us, where a teammate sees one
(`told`), where something was `heard`. Each kind fades at its own pace.

**Bot driver.** `BotDriver`: owns the bots of one room. Sits between the room
and its real transport as a tee (every outbound message still reaches the real
transport; the ones for a bot reach its brain too), seats bots with
`addBot`/`fill`, ticks every brain before the room each step, and re-marks the
nav grid as crates die, gates move and gas or fire spreads. Hands every bot of a
team a different style, and holds the **bot squad**: the senses, nav grid and
path budget all bots share, plus where teammates are patrolling and whom they
are shooting at, so that they spread out and take turns.

**Bot brain.** A utility-scored state machine: `wait`, `patrol`, `investigate`,
`engage`, `cover`, `retreat`, `loot`, `dead`, and in Money Run `fetch`, `carry`,
`escort`, `intercept` (see Money Run). Every state gets a score each think; the
current one keeps its place unless a rival beats it by a margin (hysteresis).
Thinks at `thinkHz`, respects the between-rounds freeze (`movementAllowed`) and
`combatAllowed`. Uses the full toolkit: range-based weapon choice including loot,
reloads from `Inventory`, all grenade kinds by situation and pickups. Some patrols are
an **errand**: to a stash worth having, or to an alarm of its own that was switched over.
Flankers rather raid the enemy's, by the gate furthest from the middle.

**Bot hands.** `BotHands`: what a bot does with the things it walks past. Pulls smoke in
a fight or on the run, switches alarms over, shuts gates behind it (always when chased,
never on a teammate) and, if patient enough (`stealth`), creeps past an alarm.

**Bot body, aim and tactics.** `BotBody` walks a path at a player's speeds
(`targetSpeed` in `sim/locomotion.ts`), turns at `turnRate`, crouches, opens gates
and keeps elbow room from teammates. `BotAim` holds the gun: wild at first,
settling, thrown off by hits and running, automatic weapons in bursts.
`BotTactics` answers where to stand: `sidestep` in a firefight, `findCover`, a
`sideRoute` round an enemy, and whether a shot endangers a teammate.

**Bot profile.** `BotProfile`: the data a bot plays by (aim, reaction, ranges,
how often it sidesteps, takes cover or flanks, …), made by `profileFor` from a
**difficulty** (`easy`, `normal`, `hard`, picked in the menu) and a **style**
(`steady`, `rusher`, `marksman`, `careful`, `flanker`; every bot of a team has a
different one). The brain never hard codes a number that belongs here.

**Nav grid.** `shared/src/sim/navGrid.ts`: a 0.5 m walkability grid baked
from the same `MapLayout` boxes movement collides against (solids,
movement-only obstacles, crates, interactive props), each inflated by half a
player so a path along cell centres never clips a corner. A* over 8
neighbours with string-pulling; a dynamic layer keyed by id for things that
change. Places nobody can walk to from a spawn (inside closed buildings) count as
blocked. No authored waypoints.

**Solid geometry.** The static world both ends must agree on for bullets and
grenades: walls, shop, warehouse and tenement shells, cars, street lights, tree trunks, oil barrels and forklifts. Defined once as
`solidColliders(map)` in `shared/src/sim/mapLayout.ts`, with fixed sizes next
to the specs. `GameRoom` sweeps against it; the client's world colliders stop
cosmetic bullets on it. Crates are solid too but live (HP, destruction), so
they are tracked separately on both ends.

**Movement-only obstacle.** Geometry that blocks the Local player's movement
but lets bullets pass: bushes, traffic cones, trash bags. Movement is client-owned, so
only the client consults these; their sizes still live in the shared map so
every client agrees.

**World colliders (client).** `app/src/environment/WorldColliders.ts`: the
client's mirror of the server's collision world, built from the shared
`MapLayout` and never from meshes: solid geometry, live crates, movement-only
obstacles. Answers `blocksMovement` and `stopsBullet`; the debug overlay draws
exactly what it holds. Players are not in it; they come from the Local player
and Replication and are composed in by the bullet-stop check.

**Renderer (client).** A client class whose only job is to mirror server state
in the scene: `RemotePlayerManager`, `GrenadeRenderer`, `CrateSync`,
`PickupManager` (for server-owned pickups), `MoneyRunRenderer` (bags and bank
rings), `MatchPhaseUi` (the round clock, countdown and round-end board).
Renderers read from `Replication` or react to
outcome events; they never decide anything.

**Local player.** `PlayerController` + `WeaponSystem`. Owns movement and
sends intents. Ignores its own entry in snapshots (its position is
authoritative locally) but accepts its own HP/status from outcome events and
its team and spawn from `game:state`.

**Nameplate.** The floating name and health bar over a remote player
(`PlayerNameplates`). Coloured by team and tagged for teammates; the character
model is the same on both sides, so the nameplate is how you tell friend from
foe.

## Art assets

**Texture set.** One surface material as files the game and Blender both
read: `app/public/textures/<slug>/<slug>_{basecolor,roughness,ao}.jpg` and
`<slug>_{normal,height}.png`, plus a `<slug>.texture.json` sidecar recording
how it was made. The basecolor is generated (GPT-Image-2.6, via the
`generate-game-textures` skill); the other maps are derived from it, never
generated separately, so they always line up. Tileable by contract. The
basecolor is a lighting-neutral mid-tone albedo (how the material looks in
flat daylight); the noir mood comes from the scene lighting, not from the
texture.

**Decal.** A single transparent PNG sprite in `app/public/decals/<slug>.png`
laid onto a surface: impact marks, stains, posters. Not tileable, no PBR maps.

**Model.** A prop modelled in Blender (`assets/blender/<name>.blend`, including
the combined `noir-assets.blend` workshop, image
paths relative to the repo) and exported as `app/public/models/<name>.glb`
with geometry, UVs and material *slots* but no images. Material slot names
match texture-set slugs (`crate-planks`); the client attaches the texture set
itself, so re-deriving maps never needs a re-export. Modelled at game scale,
1 unit = 1 m. Exported props have their origin at ground level; the character
is centred on its controller hitbox. Workshop placement does not affect exports.

**Yard prop.** A static trash bag, oil barrel or forklift. `shared/src/sim/props.ts`
owns its type and collision dimensions; the level document owns its placement.
These props do not have HP or destruction behavior.

## Arena

The default map is a 5v5 arena, laid out by `generateMap()` in
`shared/src/sim/mapLayout.ts` and serialized to `shared/levels/default.json`.
Both ends load the JSON; `generateMap()` is the source of truth you regenerate
from (`npm run generate:default-level`).

**Mirrored.** Everything is authored once for the south team (negative Z) and
rotated 180° about the centre for the north team (`ArenaBuilder.both`), so both
sides play the same map. Only the shop at the origin is its own twin. Tests
enforce the symmetry and that hand-placed cover does not interpenetrate.

**Spawn street.** Each team's safe strip along its wall (`z < -28` for south):
its five `SPAWN_POINTS` (the team's spawn zone: blue south, red north), lamps
and litter, nothing to hide behind and nothing to fight over.

**Cover line.** The row at `z ≈ -27` that shields the spawn street from mid: a
car parked across the middle exit, crate bunkers and crate walls on the sides,
each with a spawn point tucked behind it. The gaps between them are the exits.

**Yard.** The approach between the cover line and mid (`-27 < z < -12`): a
crate wall, a forklift and barrels to leapfrog between. Chain-link at
`x = ±19` fences it off from the flanks (bullets cross, players do not).

**Mid.** `|z| < 12`. The shop splits it into a west and an east lane, each with
a crate pyramid at one end and low cover at the other; a loading dock hugs the
shop. Forklifts wedged in the fence gaps are the gates to the flanks.

**Flanks.** The outer lanes along the walls (`|x| > 19`), running the full
length of the map: a wreck, a crate tower and trees for cover. The long way
round mid, with long sightlines and sparse cover.

**Bunker / pyramid / crate wall / tower.** Named crate formations from
`ArenaBuilder`: a 2×2 with one on top you cannot see over; seven crates in
three tiers, the tallest cover on the map; a row with a staggered second row;
oversized crates stacked three high, the flank landmark.

**Style anchor.** A small material-only crop of `mockup-001.png` in the
skill's `refs/style/`, attached to every material generation so palette and
grime level stay consistent. It carries look, not subject; if a material starts
growing crates, the anchor is leaking and is dropped for that call.

## Things that are deliberately client-trusted (for now)

Position and rotation, ammo counts and reloads, weapon switching, dropped
weapon pickups. See "Out of scope" in ADR 0001. Bots are clients, so all of
this is bot-trusted too: a bot that clips a corner is a bot bug the room will
not catch (the nav grid inflation and the "never inside a solid box" test are
the guard). See ADR 0003.

**Character presentation.** `CharacterAnimator` plays Blender-authored actions on
an independently cloned skeleton. `CharacterVisual` places the skin under the
existing controller mesh and translates movement into animation state. The
`PlayerPose` carried with position snapshots describes crouch, grounded state,
reload and dodge roll progress for remote presentation. `crouched` is the one
field with a gameplay effect: it lowers the hitbox (see **Crouch**). The legs turn
towards travel while the spine turns back onto the aim, and footsteps sound when
the playing clip lands a foot. Death animates the skin, and respawn resets the mixer and
controller dimensions. Held weapons follow `WeaponSocket`, with an off-hand IK
constraint and an exact `Muzzle` marker for shot origin and flash placement.

### Movement and gun handling

**Locomotion.** `shared/src/sim/locomotion.ts`: the Local player's velocity; bots
walk by the same speeds (`targetSpeed`).
Input sets a target speed and velocity accelerates towards it. Sprint is a
forward gait; sideways, backwards and while firing are slower.

**Dodge roll.** Space. A 0.42 s burst along the movement direction with a cooldown,
during which the player cannot shoot or throw. It changes position only: the
hitbox stays that of a standing player.

**Aim point.** What the crosshair is on (`aim.ts`). Over open ground it is a point
at muzzle height, so shots fly level and carry on past the crosshair. Over a
player, a crate or low cover it is a point on that thing.

**Crouch.** C. Lowers the hitbox to `CROUCH_HITBOX_HEIGHT`, below a standing
player's muzzle: level fire passes over, and a one-metre crate is real cover.

**Weapon feel.** `weaponFeel.ts`: spread and camera kick, as opposed to the shared
`WEAPONS` stats. The shooter applies spread before sending the shoot intent, so
the direction in the intent is the direction fired; the crosshair shows the cone.

**Fire schedule.** Shots are timed from when the previous one was due, not from
the frame or packet it arrived in. The server accepts a shot up to
`FIRE_JITTER_MS` early without letting the average rate rise.

**Aim camera.** `CameraController.aimCamera`, the view without shake and recoil.
Anything turning the mouse into a world position uses it.

### Interactive yard props

Shared `InteractiveWorld` owns the state machine for tire stacks, timber cover,
explosive barrels, smoke generators, alarms and lift gates. `GameRoom` accepts
`world:interact` only from a living nearby player during combat, resolves projectile
and grenade damage, and sends state in both full syncs and snapshots. Round resets
restore cover, timers and closed gates. `world:blast` carries the cosmetic explosion;
player damage and kill credit still use the normal combat path.

V opens/closes a nearby gate, releases smoke or switches an alarm to your side. Gates lift 3 m in one second and
reopen if someone occupies the passage during closing. Smoke lasts 7 seconds with
a 22-second activation cooldown. Fuel drums have 45 HP and an 80-damage maximum
blast falling off to zero at 4 m; chains detonate each drum once and leave 8 seconds
of smoke. Tire stacks have 120 HP; timber panels have 80 HP. Burning drums
and warning lamps are ambient dressing. Smoke also hides nameplates behind it.
Players and bullets differ about gates: a closed one stops people, not shots or sight.

**Alarm.** Works for a team (`InteractionState.team`, authored as `team` on the level
object). It goes off when somebody of the *other* team comes within 3 m standing or
running; crouching gets you past. For 5 seconds it rings, shows everybody it noticed on
the other team's minimap (`InteractiveWorld.caught`, which `lookAround` and the bots
treat like being seen by a teammate) and holds the gates it is linked to (`gates`) shut;
it rests until 12 seconds after it went off. V on the box itself switches it to your side
and silences it. Without a team it is off until somebody switches it on. A gate never
comes down on a player, held or not.

**Stash.** An open weapons case (`stash` prop) with a loot weapon or 50 armor in it, an
ordinary pickup that never expires and does not count towards `PICKUP_MAX_COUNT`. Full
when a round starts, full again 40 seconds after somebody took it.

`WorldColliders` mirrors the shared dynamic boxes. Editor spawn validation includes
closed gates and intact cover. The default arena places the new props in mirrored
pairs, and every new prop type is available in the level editor.

### Loot weapons and dedicated ammunition

Players start with the existing pistol/rifle/shotgun. Crates can drop **any**
weapon (the loot rocket launcher, flamethrower, precision rifle and arc gun, or one
of the starting three), each with a loaded magazine and a modest matching ammo
bundle, and **any throwable** (below). `CRATE_DROP_ODDS` (`shared/src/sim/pickups.ts`)
splits a successful crate drop 30% weapon / 20% throwable / 25% health / 25% ammo.
Ammo pickups use weapon-specific quantities: 2 rockets, 40 fuel, 8 .308 rounds or 12
arc cells. Unowned-weapon ammo is banked locally until acquisition, and duplicate
weapon loot becomes matching ammo. Inventory supports seven slots (1–7 or Q/E);
remote players equip by weapon ID so acquisition order does not affect what others
see. Pickup claiming remains server owned; inventory, ammunition and throwable
counts retain the existing client-trusted authority model.

**Inventory.** `shared/src/sim/inventory.ts`: everything a player carries and
the rules for using it, as one pure model: weapon slots (magazine, reserve,
fire-rate window, reload timer), ammo banked for weapons not yet owned,
throwable counts, the selected grenade kind and the throw cooldown. Time comes
in as milliseconds on the caller's clock. Client-trusted, so the local player
(`WeaponSystem.inventory`, `PlayerController`) and every bot run the same
class; `WeaponSystem` only adds the cosmetics (held models, bullets, sounds).

**Throwable pickup.** `PickupSpec { kind: "throwable", grenadeKind, amount }`,
rendered as a pair of that kind's casing on a ring (`ThrowablePickup`). On
`pickup:taken` the claimant adds `amount` to its count for that kind; the server
only removes the pickup and broadcasts, as for ammo.

Rocket impacts/ground hits/range expiry detonate with 120 maximum damage falling to
zero at 5.5 m, including self-damage; solid cover blocks player splash. Flames are
three short-lived projectiles per fuel unit with a seven-metre range. Precision
rifles fire fast 85-damage rounds with a long refire delay. Arc shots deal 32 damage
and can jump to two additional players within four metres for 20/12 damage; solid
cover blocks jumps. Server-selected arc endpoints and blast events drive effects.

### Grenade kinds

**Grenade kind.** `GrenadeKind = "frag" | "smoke" | "flash" | "gas" | "molotov"`
(`shared/src/sim/grenade.ts`). Every kind flies and bounces identically
(`GRENADE`) and shares the one throw cooldown; they differ in what sets them off
(the fuse, or for the molotov the first impact: `shattersOnImpact`) and in what
the detonation does (`GRENADE_EFFECTS`). `grenade:throw` carries the kind, the
server validates it (`isGrenadeKind`) and echoes it on the grenade's snapshots
and on `grenade:exploded`. The client selects the kind with X and throws with F.

**Throwable loadout.** `GRENADE_LOADOUT[kind] = { start, pickup }`: how many of
each kind a player spawns with (2 frag, 1 smoke, 1 flash; gas and molotovs are
loot only) and how many a throwable pickup grants. Counts live on the client
(`PlayerController.throwables`), are client-trusted like ammo, drop by one per
throw, top back up to `start` on respawn (loot already carried is kept), and show
in the HUD's throwable slot. X cycles only through kinds with something left;
throwing the last one moves the selection on.

- **Frag**: the blast (`blastDamage`, 90 falling to zero at 5 m); hits travel
  as `combat:hit` with source `grenade` and damage crates and yard props.
- **Smoke**: leaves a **cloud** (below) of radius 3.5 m for 9 s that hides
  nameplates behind it (`cloudObscures`, joining the yard smoke test). No damage.
- **Flash**: blinds everyone alive within 9 m who has a clear line to it, the
  thrower included, harder up close (`flashIntensity`, linear to zero at the
  radius; solid cover blocks it like rocket splash). `grenade:exploded.flashed`
  lists `{ targetId, intensity }`; a blinded client whites out its own screen
  for up to 3.5 s (`FlashOverlay`). Blindness is presentation only: no HP, no
  server-side state.
- **Gas**: leaves a cloud of radius 3 m for 8 s that poisons anyone whose body
  centre stands inside it (`cloudContains`) at 12 damage per second, applied in
  whole points like car contact, with source `gas` and kill credit to the
  thrower.
- **Molotov**: a bottle that shatters on the first surface it touches (ground,
  wall, crate) instead of waiting for a fuse, and leaves a **fire** cloud of
  radius 2.5 m for 6 s that burns anyone standing in it at 25 damage per
  second, applied like gas, with source `fire` and kill credit to the thrower.
  Fire hides nothing. Standing in overlapping gas and fire takes only the
  harsher rate; hazards do not stack.

**Cloud.** `Cloud { id, kind: CloudKind, ownerId, position, remaining }` with
`CloudKind = "smoke" | "gas" | "fire"`, server-owned, spawned where a smoke, gas
or molotov grenade went off (on the ground) and ticked down each tick; gone at
zero. `cloudKindOf(grenadeKind)` names the cloud a kind leaves (null for frag
and flash); `CLOUD_EFFECTS[cloudKind]` holds its radius, duration and damage per
second (0 for smoke). Snapshots carry `clouds` as `{ id, kind, position,
remaining }`; clouds do not move, so the client draws the newest snapshot's list
without interpolation (`GrenadeClouds`). Round resets clear them. Clouds are not
colliders and are unrelated to the yard's `smoke-zone` prop, which stays an
interactive prop.

### Team silhouettes and district surroundings

Blue uses the Team A reference silhouette (fedora, layered waistcoat, long split
coat); red uses Team B (mohawk, short hooded jacket with a painted crown on the back,
harness and pouches, thigh rigs, kneepads, red scarf/armband/hip rag). Team model changes are asynchronous and generation
guarded so stale loads cannot replace the latest team. Gameplay hitboxes and all
nine movement clips are preserved; shared geometry/materials and per-player rigs
keep the browser cost bounded.

`CityAtmosphere` adds instanced distant buildings/windows, a bounded 180-streak
rain field and 16 drifting paper scraps. Dressing stays outside the collision
map, which remains authoritative.

**Street dressing.** `StreetDressing` draws the clutter: painted adverts and
graffiti, posters, rain stains, manholes, litter, cables, neon signs, wall lamps
and air conditioners. What goes where is data (`rivertonDressing.ts`), keyed by
the level object's id, so it moves with its building; an unknown id is a failing
test. Dressing has no collision, so nothing in it may look solid: it is flat,
thin against a wall, or above head height. A sheet of pictures is one draw call
(`QuadSheet`). The pictures come from `scripts/textures/paint-street-atlas.py`
(needs Pillow and numpy), which also writes their index, `street-atlas.json`;
change the script, not the images.

**Lit windows.** `litWindows` lays a picture of a room (curtains, blinds, shelves,
a figure) over the flat glass of the building models. Its pane positions are
measured from those models, so a remodelled building needs new ones; a test
checks that the picture sits in front of the glass.

### The night look

The target is the mockups: a near-black street, warm lamps, about 15% cold
colour, and highlights as broken glints instead of lit pools.

**Long lens.** `CAMERA_FOV` (`Scene.ts`, 24°) and `CAMERA_HEIGHT` /
`CAMERA_DISTANCE` (`CameraController.ts`) belong together: they keep the framing
and pitch of the earlier, wider lens from further away. Change one and the
others have to follow, or players see more or less of the map. The linear fog
(`FOG_NEAR`/`FOG_FAR`) is measured from the camera, so it depends on them too.
Particles use `worldPointsMaterial`, because three's own points ignore the lens.

**Wet ground.** `Ground` draws a 400 m asphalt plane (slabs, seams, cracks,
puddles) with a mirror pass over it that fades with distance. Both read the same
`wetSurfaceGLSL`, so puddles and reflections line up. `bakeWetDetail` renders the
fine relief once at startup into a tiling texture; mipmaps are what keep it from
sparkling as the camera moves.

**Pavement.** Ground that is one kerb (15 cm) higher than the street. In a level
it is a set of plain rectangles; `layPavement` (`shared/src/sim/pavement.ts`)
joins those that touch and works out one kerb round the lot, with rounded
corners. A *dropped kerb* lowers the nearest straight kerb to a ramp.
`pavementOf(map).heightAt(x, z)` is the height of the ground for everything:
players, bots, grenades, clouds, bags, pickups, scorch marks, decals. It is never a
collider. Heights in a level document are above the ground at that spot;
`mapFromLevel` adds the pavement, so heights in a `MapLayout` are absolute. New
code that puts something at a fixed height has to add `heightAt` itself.

**Kerbs and gutters.** `pavementGeometry` builds kerb stones, slabs and ramps as
one mesh; `paving.ts` draws their surface. `bakeKerbDistance` gives the asphalt
the distance to the nearest kerb, which is where water and dirt collect. The
pavement borrows the street's mirror pass, shifted for its height, so it costs no
second one.

**Reflected bulb.** `reflectedBulb(color)` is a very bright sphere on
`REFLECTION_LAYER`, which only the mirror's camera sees. It gives a lamp its
streak on the street without a glaring ball in the player's view. A new kind of
lamp needs one to show up in the wet ground.

**Baked street light.** `installBakedLight(map)` works out the lighting of the
empty street once at load (`streetBake.ts`, pure and tested) and patches every
`MeshStandardMaterial` to receive it. Three maps over the yard: *contact* (how
much open sky each spot sees: darker at the foot of walls and under cars),
*spill* (light straight from shop windows) and *bounce* (light scattered off the
street, which goes around walls but not through them). It reads the same
colliders as the simulation, so moving something in the level moves its shading.
Materials with their own `onBeforeCompile` (the ground) add their part by hand.

**Wall lamps are not lights.** Live lights are budgeted (`LocalLights`). Wall
lamps and signs are baked into the *spill* map (`dressingLight`, `unlit`), with a
painted glow on the wall and a reflected bulb in the street.

**Weathering.** Brick, concrete, plaster and corrugated materials set the
`WEATHERED` define (`wallGrime.ts`), which adds soot, rain runs, lime and a damp
foot in world space, so repeated models do not repeat their dirt. Paint and lamp
glow on walls multiply what is under them, which keeps the brickwork visible.

**Glossy things.** Materials with the `GLOSSY` define (`bakedLight.ts`: car paint and
glass) mirror the baked light of the street and a dim night sky. Without it, dark
paint on a dark street loses its shape. Lamps that a parked vehicle has on light
the street through the bake too (`VEHICLE_LAMPS`), not with live lights.

**Contact shadows.** `ContactShadows` draws soft patches under players and
crates, which move or break and so cannot be baked. Only two lamps cast real
shadows at a time.

**Player rim.** Players wear dark clothes on a dark street, so the same patch
gives skinned meshes a cool edge on the side of the moon and keeps corners from
darkening them. It is there for play, not decoration: check players in the
darkest alley after any lighting change.

**Blasts, smoke and fire.** `BlastEffects` draws frag, flash and molotov
explosions from one pool of particles and lights and leaves a scorch mark that
fades. Its smoke is gone within 1.5 s, so it never works as cover; only smoke
clouds do. Smoke and gas read the baked street light: bright under a lamp, dim in
an alley. Fire adds light, so keep its strength low or it turns to cream.

**Night sky.** `NightSky` is dim moving clouds with no moon disc. The game camera
never sees it directly, only mirrored in the wet ground, where it supplies the
cold colour in the shadows and the sheen players stand out against. Its
brightness is the knob for both; `wetMirror` dims it once more in the water, so
puddles are dark but still show lamps. The moon light and `scene.environment` leave no
highlight on the ground: the camera sits near the moon's mirror angle, which
turned every bump into crumpled foil.

**Output.** `Scene` renders into multisampled composer targets
(`ANTIALIAS_SAMPLES`); the renderer's own `antialias` flag has no effect behind
an `EffectComposer`. `GradedOutputPass` then does AgX tone mapping and the colour
grade (contrast, split tone, vignette, grain) in one pass, because each extra
full-screen pass costs time on retina displays. The editor and character
workshop have their own lighting and do not use this look.

### Armor and loot visuals

Armor is a server-owned pickup (`kind: armor`), restoring 25 points up to 50.
It absorbs incoming damage one-for-one before HP across the combat resolver,
including area/hazard damage, and resets to zero on respawn/round reset.
Snapshots, hit events and pickup-taken events replicate the remaining value;
the HUD displays it beside health. Random spawns include 15% armor; crate
contents include 10% armor after the existing chance to drop anything.
The loot GLBs live in `app/public/models/noir-ammo-*`, `noir-health-pickup`,
`noir-armor-pickup`, and `noir-projectile-*`; the source is `noir-loot.blend`.
Flame remains a lightweight translucent particle; solid projectiles use cached
GLBs with tracers. Pickup hover animates a child so server spawn height is stable.

### Riverton district art pass

Building textures have a fixed real-world size (`BRICK_TILE`, `CONCRETE_TILE`, and
`TILE_METRES` in the Blender scripts); `tiledBox` applies it to boxes made in
code. Shop fronts must face south or east, the only sides the camera sees.

The default serialized level is written by `scripts/levels/build-riverton.mjs`:
four streets round a market square, the same for both teams (half-turn symmetry).
`docs/levels/riverton.md` explains the plan and the camera rules behind it.
The vehicles are sculpts of their own (`assets/blender/scripts/vehicles/`) that
share one texture atlas and fill the same collision boxes.
The shared PropType union owns all thirteen new model types and collision, and
the editor supports their placement and serialization. The pawn neon
flickers using local emissive material and one unshadowed practical light.
Buildings and vehicles are static cover.
