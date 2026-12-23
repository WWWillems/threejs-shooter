# Riverton: Crooked Mile

The default level is a staggered city district for 5 v 5. A 22-segment perimeter encloses 3,228 square metres, about 64% of its bounding rectangle. Deep recesses replace the old shallow corner trims. The editor's square grid is only an enclosing work surface.

## Spaces and routes

- **Bank Court:** Blue starts behind the bank's delivery screens. Players can turn toward the market along the north approach or move past the bank frontage into the southern street.
- **Loading Yard:** A recessed northern court behind the warehouse connects around both sides of the north tenement. Containers, forklift and supplies belong to its loading apron. The tenement screens the approach rather than exposing a straight cross-map sightline.
- **Market Bend:** The shop and an offset container split the middle into crossings with different angles. This is the short connection between the bank side and the quay; vehicles and a roadblock provide cover at the bends.
- **Service Loop:** The southern tenement has a route around its back, with a widened return into the quay street. Pallets, covered crates and a container mark the service court.
- **Pawn Quay:** Red starts in an offset courtyard, with access toward the northern bus stop and west through the service connection. The pawn frontage and parked minibus define the eastern street.

Neighboring tenements sit outside the walls in three recesses so the edge reads as adjacent city blocks. These buildings are deliberately inaccessible. Neither spawn requires a gate to open or cover to be destroyed to reach the rest of the level.

## Rendering and checks

The layout uses 119 placed objects, including the 22 perimeter segments and three neighboring buildings. Existing approved textures and models are reused. Immutable building shells join the existing spatial material batches; this does not reduce material, reflection or shadow quality.

Buildings remain exterior collision masses. Stairs are entrance dressing, not a new elevated navigation layer. This pass does not add interiors or bomb objectives.

Automated checks cover:

- All ten spawns clear of obstacles and connected to all five district areas with initial cover intact.
- Alternative spawn-to-spawn routing when any one of three main crossings is blocked.
- Screened opposing spawn sightlines.
- A closed perimeter without navigable corner leaks and a substantially recessed footprint.
- Random pickups restricted to reachable interior space.
- Crates above the floor and clear of permanent geometry.

The bot match tests exercise movement, combat and respawning on the authored default level. Human playtesting is still needed to assess timing advantages and camping positions; route connectivity alone does not establish competitive balance.

## Editing

The authoritative runtime asset is `shared/levels/default.json`, shared by client and server. Run `node scripts/levels/build-riverton.mjs` with Node 22 to reproduce this layout. Preserve later editor changes in the script before regenerating. The older `generate:default-level` command produces the legacy mirrored map.
