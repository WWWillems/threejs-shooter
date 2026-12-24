# Riverton: Crooked Mile

The default level for 5 v 5: four streets that meet round a market square. A 16-segment wall encloses about 3,300 square metres, 2,000 of them walkable. The editor's square grid is only an enclosing work surface.

## Plan

Each street runs past the square on one side and stops, like the sails of a pinwheel, so the four corners of the square are bends rather than open crossroads. Barricades and roadworks break up the long views, and every street ends in a front or a dead end with cover.

| | Blue side (north-west) | Red side (south-east) |
| --- | --- | --- |
| Spawn | Bank court | Pawn court |
| Long street | Bank Street, along the top of the square | Quay Street, along the bottom |
| Cross street | Mercer Street, up to the bar and the bus stop | Hotel Row, down to the container |
| Yard | Loading yard, between Bank Street and the warehouse | Service yard, between Quay Street and the wall |

- **Point symmetry.** Turn the map half round and it covers itself: every wall, kerb, gate and piece of cover has a twin of about the same size on the other side of (0, 0). Only what it is differs: a bus here is a container there. `build-riverton.mjs` places twins with one call (`twins`), so they cannot drift apart. The lots behind the walls differ, because the camera sees them differently.
- **Three ways across.** The street past the front of the square, the street round the back of it, and the yard, which is the slow, covered way round. Each yard has two ways in from its long street, one from its cross street and one from the court.
- **The market square** is the short way and the exposed one. The shop stands in the middle of it, so it is held corner by corner.

## Yards worth raiding

Before the gates were there nearly everybody died within 9 metres of the square and hardly anybody saw the enemy's yard. So each yard now has something in it, and something in the way:

- **Stash.** An open weapons case at the back of each yard, with a loot weapon or a vest. It fills up again 40 seconds after somebody took it. Your own is a short detour from the spawn; the enemy's is the prize for breaking in.
- **Lift gates.** The two ways in on the enemy's side, from the middle of the long street and from the cross street, have a gate that takes a second to go up and can be heard. The two on the team's own side stay open, so nobody can be shut in or out.
- **Yard alarm**, next to the stash. It drops both gates of the yard behind a raider and shows them on the minimap. Creep past it, switch it over, or be ready to leave through the court.
- **Court alarm**, on the screen inside the front opening of each court. It only tells: nobody walks into a spawn unnoticed.
- **Smoke generator**, at the crossing on each side of the square where most people get shot.

Gates hang inside the wall, clear of the kerb, and stop people but not bullets. Keep the stash 2.5 metres from the outer wall, which hides what is behind it from the camera on the red side, and leave room to walk round it: a gap that looks free but cannot be reached is reported by a test.

## The camera decides where buildings go

The camera looks north-west at a fixed angle. It sees only walls that face south or east, and a building of height H hides the ground for about 0.94 H metres to the north and to the west of it.

- Tall buildings stand along the north and west edges, or with nothing but closed ground behind them. South of the outer wall only low things are allowed.
- What stands between the streets is low: the shop, walls of 2.6 m, vehicles.
- Fronts, signs and adverts go on south and east walls.

In the old layout a player was hidden behind a building on 13% of the walkable ground. Now it is under 4%, and a test keeps it below 5%.

## Pavements and kerbs

A pavement is a plain rectangle. Where rectangles touch or overlap they become one pavement and the kerb runs round the lot, with rounded corners inside and out. There are no kerb pieces to line up.

A *dropped kerb* attaches itself to the nearest straight kerb within 1.5 m and lowers it to a ramp. Crossings and gates have one on each side. If there is no kerb with enough room, the editor warns and nothing is drawn.

Pavements are 15 cm high for everyone: players, bots, grenades, bags and pickups stand on them. They never block movement. Heights in the level document are measured from the ground, so a crate at height 0.5 stands on the street or on the pavement, wherever it is put. Do not put anything across a kerb; a test reports it.

## Rendering and checks

Vehicles are the same size front to back, so turning one half round changes what players see but not the cover: vans and the bus show their front, the sedans their tail lights.

The game lights six street lamps at a time. The eight in the level are placed so that no more than six pools of light are in view; everything else (yards, courts, the square) is lit by wall lamps, which are baked and cost nothing.

Buildings remain exterior collision masses. Stairs are entrance dressing, not a new elevated navigation layer. The level has no interiors or bomb objectives.

Automated checks cover:

- All ten spawns clear of obstacles and connected to both ends of every street, both yards and the square with initial cover intact.
- A route between the spawns when any one street, crossing or yard is held.
- Screened opposing spawn sightlines.
- A closed perimeter without navigable corner leaks and a substantially recessed footprint.
- The half-turn symmetry of walkable ground, pavement heights and spawns.
- The share of ground hidden behind buildings.
- Every dropped kerb placed, and nothing standing across a kerb.
- The same gates, alarms, stash and smoke for both teams, gates that go up and down clear of everything, and a way to both stashes while the alarms hold every gate.
- No pockets between things that look walkable but cannot be reached.
- Random pickups restricted to reachable interior space.
- Crates above the floor and clear of permanent geometry.

The bot match tests exercise movement, combat and respawning on the authored default level. Human playtesting is still needed to assess timing advantages and camping positions; symmetry and route connectivity alone do not establish competitive balance.

## Dressing

Adverts, graffiti, posters, signs, wall lamps and air conditioners hang on level objects by id, in `app/src/environment/rivertonDressing.ts`: which side of the object, how far along it and how high above its foot. They follow an object that moves. Crossings, stop lines, centre lines, manholes and drains are in the same file, but at fixed places: move them along when a street moves. After removing, renaming or resizing one, run `npm test`: it reports dressing without an object, pictures that overhang their wall, and anything solid-looking within reach of players. Dressing is client-only and never blocks movement or shots.

## Editing

The authoritative runtime asset is `shared/levels/default.json`, shared by client and server. Run `node scripts/levels/build-riverton.mjs` with Node 22 to reproduce this layout. Preserve later editor changes in the script before regenerating. The older `generate:default-level` command produces the legacy mirrored map.
