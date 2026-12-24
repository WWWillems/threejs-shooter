import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseLevelDocument, mapFromLevel } from './level';
import { propBoxes } from './props';
import { aabbContains, aabbIntersects } from './aabb';
import { crateBox, movementOnlyColliders, pavementOf, solidColliders } from './mapLayout';
import { gatePanel, initialInteractions } from './interactions';
import { NavGrid } from './navGrid';
import { isWithinPickupReach } from './pickups';
import { KERB_HEIGHT } from './pavement';
import type { MapLayout } from './mapLayout';
const level = JSON.parse(readFileSync(new URL('../../levels/default.json', import.meta.url), 'utf8'));

/** Every spot a player can walk to from the first spawn, one per cell of the grid. */
function reachable(map: MapLayout): { x: number; y: number; z: number }[] {
  const grid = NavGrid.forMap(map), start = grid.toCell(map.spawnPoints[0].position);
  const queue = [start], seen = new Set([start.cz * grid.width + start.cx]);
  for (let i = 0; i < queue.length; i++) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const cx = queue[i].cx + dx, cz = queue[i].cz + dz;
    if (seen.has(cz * grid.width + cx) || grid.isBlocked(cx, cz)) continue;
    seen.add(cz * grid.width + cx); queue.push({ cx, cz });
  }
  return queue.map(cell => grid.toWorld(cell));
}
describe('Riverton district', () => {
  it('compiles new landmarks and cover into shared collision with clear spawns', () => {
    const map = mapFromLevel(parseLevelDocument(level));
    for (const kind of ['bank','pawn-store','stairs','shipping-container','sedan','minivan','minibus','signpost','pallet','tarp-crates','roadblock','concrete-wall','graffiti-wall'])
      expect(map.props.some(p => p.type === kind)).toBe(true);
    const boxes = map.props.flatMap(propBoxes);
    for (const spawn of map.spawnPoints) expect(boxes.some(b => aabbContains(b, spawn.position))).toBe(false);
  });

  it('turns every shop front towards the camera, which only sees south and east walls', () => {
    const map = mapFromLevel(parseLevelDocument(level));
    for (const { id, type, rotation } of map.props) {
      if (type !== 'bank' && type !== 'pawn-store') continue;
      // The front is the model's -Z side.
      expect(Math.max(-Math.sin(rotation), -Math.cos(rotation)), id).toBeCloseTo(1);
    }
  });

  it('keeps every authored crate centered above the floor, including stacked tops', () => {
    const map = mapFromLevel(parseLevelDocument(level));
    const solids = solidColliders(map);
    for (const crate of map.crates) {
      expect(crate.position.y).toBeGreaterThanOrEqual(crate.size / 2);
      expect(crateBox(crate).min.y).toBeGreaterThanOrEqual(0);
      expect(solids.filter(c => aabbIntersects(c.box, crateBox(crate))), crate.id).toEqual([]);
    }
  });
});

it('encloses a deeply recessed footprint without any escape through perimeter corners', () => {
  const map = mapFromLevel(parseLevelDocument(level));
  const boxes = map.walls.map(w => w.box);
  // Measure only the enclosure, independent of props or buildings placed inside.
  const grid = new NavGrid(
    Math.min(...boxes.map(b => b.min.x)), Math.min(...boxes.map(b => b.min.z)),
    Math.max(...boxes.map(b => b.max.x)), Math.max(...boxes.map(b => b.max.z)),
  );
  for (const box of boxes) grid.markStatic(box);
  const start = grid.toCell(map.spawnPoints[0].position);
  const queue = [start], visited = new Set([`${start.cx},${start.cz}`]);
  for (let i=0; i<queue.length; i++) {
    const {cx,cz} = queue[i];
    expect(cx > 0 && cz > 0 && cx < grid.width-1 && cz < grid.depth-1).toBe(true);
    for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx=cx+dx, nz=cz+dz, key=`${nx},${nz}`;
      if (visited.has(key) || grid.isBlocked(nx,nz)) continue;
      visited.add(key); queue.push({cx:nx,cz:nz});
    }
  }
  // Shaving off corners must not turn this back into a nearly square arena.
  expect(visited.size/(grid.width*grid.depth)).toBeLessThan(.65);
  expect(visited.size/(grid.width*grid.depth)).toBeGreaterThan(.5);
});

it('keeps a walkable route connecting both spawn areas', () => {
  const map=mapFromLevel(parseLevelDocument(level));
  const boxes=[...solidColliders(map).map(c=>c.box),...movementOnlyColliders(map).map(c=>c.box)];
  const blocked=(x:number,z:number)=>boxes.some(b=>b.max.y>.3&&b.min.y<1.8&&x>b.min.x-.4&&x<b.max.x+.4&&z>b.min.z-.4&&z<b.max.z+.4);
  const start=map.spawnPoints[0].position,goal=map.spawnPoints[5].position;
  const queue:[[number,number]]=[[Math.round(start.x),Math.round(start.z)]];
  const seen=new Set<string>();let found=false;
  for(let i=0;i<queue.length;i++){
    const [x,z]=queue[i];if(Math.abs(x-goal.x)+Math.abs(z-goal.z)<2){found=true;break;}
    for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const nx=x+dx,nz=z+dz,key=`${nx},${nz}`;if(Math.abs(nx)>40||Math.abs(nz)>40||seen.has(key)||blocked(nx,nz))continue;seen.add(key);queue.push([nx,nz]);}
  }
  expect(found).toBe(true);
});

it('connects every spawn to both ends of every street and both yards with cover intact', async () => {
  const { aabbFromCenterSize } = await import('./aabb');
  const map = mapFromLevel(parseLevelDocument(level));
  const routePoints = [
    {x:-29,y:1,z:-11}, {x:-15,y:1,z:-11}, {x:-9,y:1,z:-21}, {x:14,y:1,z:-25}, {x:9,y:1,z:0},
    {x:29,y:1,z:11}, {x:15,y:1,z:11}, {x:9,y:1,z:21}, {x:-14,y:1,z:25}, {x:-9,y:1,z:0},
  ];
  for (const spawn of map.spawnPoints) {
    const grid = NavGrid.forMap(map);
    expect(grid.isWalkable(spawn.position), JSON.stringify(spawn.position)).toBe(true);
    for(const destination of routePoints) {
      expect(grid.isWalkable(destination), JSON.stringify(destination)).toBe(true);
      expect(grid.findPath(spawn.position,destination), `${JSON.stringify(spawn.position)} -> ${JSON.stringify(destination)}`).not.toBeNull();
    }
  }
  // Holding a street, the square's edge or a yard must not cut the teams off from each other.
  for (const [centre, size] of [
    [{x:-6.5,y:1,z:-11},{x:6,y:3,z:14}], [{x:6.5,y:1,z:11},{x:6,y:3,z:14}],
    [{x:15,y:1,z:-2.5},{x:14,y:3,z:6}], [{x:-15,y:1,z:2.5},{x:14,y:3,z:6}],
    [{x:-9,y:1,z:-22.5},{x:6,y:3,z:9}], [{x:9,y:1,z:22.5},{x:6,y:3,z:9}],
  ]) {
    const grid = NavGrid.forMap(map);
    grid.markStatic(aabbFromCenterSize(centre, size));
    expect(grid.findPath(map.spawnPoints[0].position,map.spawnPoints[5].position), JSON.stringify(centre)).not.toBeNull();
  }
});

it('screens opposing spawns from direct fire and only drops loot where players can get it', async () => {
  const { findPickupSpawnPosition } = await import('./pickups');
  const { Rng } = await import('./rng');
  const map = mapFromLevel(parseLevelDocument(level)), grid = NavGrid.forMap(map);
  const solid = solidColliders(map).map(c=>c.box);
  for(const a of map.spawnPoints.filter(s=>s.team==='blue')) for(const b of map.spawnPoints.filter(s=>s.team==='red')) {
    const occluded = Array.from({length:200},(_,i)=>({x:a.position.x+(b.position.x-a.position.x)*i/199,y:1.5,z:a.position.z+(b.position.z-a.position.z)*i/199})).some(p=>solid.some(box=>aabbContains(box,p)));
    expect(occluded).toBe(true);
  }
  const allowed=(p: {x:number;y:number;z:number})=>grid.isWalkable(p)&&!!grid.findPath(map.spawnPoints[0].position,p);
  // Inside buildings and in the corners the walls cut off.
  for(const recess of [{x:0,y:1,z:0},{x:-25,y:1,z:3},{x:-8,y:1,z:-31},{x:32,y:1,z:1},{x:30,y:1,z:-10},{x:-30,y:1,z:10},{x:0,y:1,z:29.5}])
    expect(allowed(recess), JSON.stringify(recess)).toBe(false);
  const rng=new Rng(20260913);
  for(let i=0;i<60;i++) {
    const point=findPickupSpawnPosition(rng,solid,[],30,allowed);
    expect(point).not.toBeNull();
    expect(allowed(point!)).toBe(true);
  }
});

describe('Riverton as a playing field', () => {
  const map = mapFromLevel(parseLevelDocument(level));
  const pavement = pavementOf(map);

  it('gives both teams the same ground: the plan is unchanged by half a turn', () => {
    const grid = NavGrid.forMap(map);
    const floor = reachable(map);
    // To within a cell of the grid, which does not lie symmetrically itself.
    const beside = [0, -.5, .5].flatMap(dx => [0, -.5, .5].map(dz => [dx, dz]));
    const lonely = floor.filter(({ x, z }) => !beside.some(([dx, dz]) => grid.isWalkable({ x: dx - x, y: 1, z: dz - z })));
    // A forklift is not quite as big as the crates opposite it.
    expect(lonely.length / floor.length).toBeLessThan(.01);
    for (const { x, z } of floor) expect(pavement.heightAt(-x, -z), `${x}, ${z}`).toBeCloseTo(pavement.heightAt(x, z), 5);
    for (const team of ['blue', 'red'] as const) {
      const own = map.spawnPoints.filter(s => s.team === team), other = map.spawnPoints.filter(s => s.team !== team);
      for (const { position } of own) expect(other.some(s => s.position.x === -position.x && s.position.z === -position.z)).toBe(true);
    }
  });

  it('gives both teams the same gates, alarms, stash and smoke', () => {
    const fixtures = map.props.filter(({ type }) => ['fence-gate', 'alarm-zone', 'stash', 'smoke-zone'].includes(type));
    expect(new Set(fixtures.map(({ type }) => type)).size).toBe(4);
    const swapped = (id: string) => id.replace(/^(blue|red)-/, (_, team) => team === 'blue' ? 'red-' : 'blue-');
    for (const { id, type, position, scale, team, gates } of fixtures) {
      const other = map.props.find(p => p.id === swapped(id))!;
      expect(other, id).toMatchObject({ type, scale });
      expect(other.position.x, id).toBeCloseTo(-position.x);
      expect(other.position.z, id).toBeCloseTo(-position.z);
      if (type !== 'alarm-zone') continue;
      expect(id.startsWith(`${team}-`)).toBe(true);
      expect(other.team).not.toBe(team);
      expect(other.gates).toEqual(gates?.map(swapped));
    }
  });

  it('shuts nobody in or out while the alarms hold every gate', () => {
    const grid = NavGrid.forMap(map);
    const gates = map.props.filter(({ type }) => type === 'fence-gate');
    for (const gate of gates) grid.setProp(gate, { ...initialInteractions([gate])[0], active: 5 });
    const places = map.props.filter(({ type }) => type === 'stash').map(({ position }) => position);
    for (const { position } of map.spawnPoints) for (const place of places)
      expect(grid.findPath(position, place), `${JSON.stringify(position)} -> ${JSON.stringify(place)}`).not.toBeNull();
  });

  it('has no pockets that look like a place to stand but cannot be walked to', () => {
    const grid = NavGrid.forMap(map);
    for (const { id, type } of map.props) if (type === 'fence-gate') grid.clearDynamic(id);
    const start = map.spawnPoints[0].position;
    const floor: string[] = [];
    for (let cz = 0; cz < grid.depth; cz++) for (let cx = 0; cx < grid.width; cx++) {
      if (grid.isBlocked(cx, cz)) continue;
      // Only next to something else can a cell be cut off.
      if ([[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => !grid.isBlocked(cx + dx, cz + dz))) continue;
      const { x, y, z } = grid.toWorld({ cx, cz });
      if (!grid.findPath(start, { x, y, z })) floor.push(`${x.toFixed(1)}, ${z.toFixed(1)}`);
    }
    expect(floor).toEqual([]);
  });

  it('has room to stand within reach of every stash', () => {
    const grid = NavGrid.forMap(map);
    for (const { id, type, position } of map.props) {
      if (type !== 'stash') continue;
      const [place] = grid.findPath(map.spawnPoints[0].position, position)!.slice(-1);
      expect(isWithinPickupReach(place, position), id).toBe(true);
    }
  });

  it('lets every gate go up and down clear of everything else', () => {
    const solids = [...solidColliders(map).map(({ box, tag }) => ({ id: tag.id, box })), ...movementOnlyColliders(map), ...map.crates.map(crate => ({ id: crate.id, box: crateBox(crate) }))];
    for (const gate of map.props.filter(({ type }) => type === 'fence-gate')) {
      const ways = [0, 1].flatMap(open => gatePanel(gate, { ...initialInteractions([gate])[0], open }));
      expect(solids.filter(({ id, box }) => !id.startsWith(gate.id) && ways.some(way => aabbIntersects(way, box))).map(({ id }) => id), gate.id).toEqual([]);
    }
  });

  it('hides next to no ground behind buildings', () => {
    // Towards the camera: `CameraController` looks north-west from 29.2 m up and 39 m away.
    const toCamera = { x: 39 / Math.SQRT2 / 29.2, z: 39 / Math.SQRT2 / 29.2 };
    const boxes = solidColliders(map).map(c => c.box);
    const covered = (x: number, y: number, z: number) => boxes.some(({ min, max }) => {
      // The part of the sight line at the height of the box.
      let from = Math.max(min.y - y, 0), to = max.y - y;
      for (const [at, slope, low, high] of [[x, toCamera.x, min.x, max.x], [z, toCamera.z, min.z, max.z]]) {
        from = Math.max(from, (low - at) / slope); to = Math.min(to, (high - at) / slope);
      }
      return from < to;
    });
    const floor = reachable(map);
    const hidden = floor.filter(({ x, y, z }) => covered(x, y + .9, z) && covered(x, y + 1.75, z));
    expect(hidden.length / floor.length).toBeLessThan(.05);
  });

  it('has a kerb to lower at every crossing and gate', () => {
    expect(map.droppedKerbs!.length).toBeGreaterThan(0);
    expect(pavement.unplaced).toEqual([]);
  });

  it('stands things on the road or on the pavement, never across a kerb', () => {
    const buildings = new Set([map.shop.id, ...map.buildings.map(b => b.id), ...map.props.filter(p => p.type === 'bank' || p.type === 'pawn-store').map(p => p.id)]);
    const walls = new Set(map.walls.map(w => w.id));
    const things = [
      ...solidColliders(map).map(({ box, tag }) => ({ id: tag.id, box })), ...movementOnlyColliders(map),
      ...map.crates.map(crate => ({ id: crate.id, box: crateBox(crate) })),
    ].filter(({ id }) => !walls.has(id) && !buildings.has(id.replace(/:\d+$/, '')));
    for (const { id, box: { min, max } } of things) {
      const heights = [[min.x, min.z], [max.x, min.z], [min.x, max.z], [max.x, max.z]].map(([x, z]) => pavement.heightAt(x, z));
      expect(new Set(heights).size, `${id}: ${heights}`).toBe(1);
    }
    const feet = map.crates.map(({ position, size }) => +(position.y - size / 2).toFixed(3));
    expect(feet).toContain(0);
    expect(feet).toContain(KERB_HEIGHT);
  });
});
