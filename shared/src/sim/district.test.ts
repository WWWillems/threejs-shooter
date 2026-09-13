import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseLevelDocument, mapFromLevel } from './level';
import { propBoxes } from './props';
import { aabbContains, aabbIntersects } from './aabb';
import { crateBox, solidColliders } from './mapLayout';
const level = JSON.parse(readFileSync(new URL('../../levels/default.json', import.meta.url), 'utf8'));
describe('Riverton district', () => {
  it('compiles new landmarks and cover into shared collision with clear spawns', () => {
    const map = mapFromLevel(parseLevelDocument(level));
    for (const kind of ['bank','pawn-store','stairs','shipping-container','sedan','minivan','minibus','signpost','pallet','tarp-crates','roadblock','concrete-wall','graffiti-wall'])
      expect(map.props.some(p => p.type === kind)).toBe(true);
    const boxes = map.props.flatMap(propBoxes);
    for (const spawn of map.spawnPoints) expect(boxes.some(b => aabbContains(b, spawn.position))).toBe(false);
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

it('encloses a deeply recessed footprint without any escape through perimeter corners', async () => {
  const { NavGrid } = await import('./navGrid');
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

it('keeps a walkable route connecting both spawn areas', async () => {
  const {solidColliders,movementOnlyColliders} = await import('./mapLayout');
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

it('connects every spawn to the bank, loading yard, market, service loop and quay with cover intact', async () => {
  const { NavGrid } = await import('./navGrid');
  const { aabbFromCenterSize } = await import('./aabb');
  const map = mapFromLevel(parseLevelDocument(level));
  const routePoints = [
    {x:-22,y:1,z:2}, {x:2,y:1,z:-19}, {x:1,y:1,z:1},
    {x:-5,y:1,z:24}, {x:20,y:1,z:15},
  ];
  for (const spawn of map.spawnPoints) {
    const grid = NavGrid.forMap(map);
    expect(grid.isWalkable(spawn.position), JSON.stringify(spawn.position)).toBe(true);
    for(const destination of routePoints) {
      expect(grid.isWalkable(destination), JSON.stringify(destination)).toBe(true);
      expect(grid.findPath(spawn.position,destination), `${JSON.stringify(spawn.position)} -> ${JSON.stringify(destination)}`).not.toBeNull();
    }
  }
  // A team holding one lane must not sever all spawn-to-spawn rotations.
  for (const centre of [{x:-20,y:1,z:-10},{x:7,y:1,z:-8},{x:1,y:1,z:4}]) {
    const grid = NavGrid.forMap(map);
    grid.markStatic(aabbFromCenterSize(centre,{x:6,y:3,z:6}));
    expect(grid.findPath(map.spawnPoints[0].position,map.spawnPoints[5].position), JSON.stringify(centre)).not.toBeNull();
  }
});

it('screens opposing spawns from direct fire and keeps loot out of the deep perimeter recesses', async () => {
  const { NavGrid } = await import('./navGrid');
  const { solidColliders } = await import('./mapLayout');
  const { findPickupSpawnPosition } = await import('./pickups');
  const { Rng } = await import('./rng');
  const map = mapFromLevel(parseLevelDocument(level)), grid = NavGrid.forMap(map);
  const solid = solidColliders(map).map(c=>c.box);
  for(const a of map.spawnPoints.filter(s=>s.team==='blue')) for(const b of map.spawnPoints.filter(s=>s.team==='red')) {
    const occluded = Array.from({length:200},(_,i)=>({x:a.position.x+(b.position.x-a.position.x)*i/199,y:1.5,z:a.position.z+(b.position.z-a.position.z)*i/199})).some(p=>solid.some(box=>aabbContains(box,p)));
    expect(occluded).toBe(true);
  }
  const allowed=(p: {x:number;y:number;z:number})=>grid.isWalkable(p)&&!!grid.findPath(map.spawnPoints[0].position,p);
  for(const recess of [{x:-20,y:1,z:-29},{x:16,y:1,z:-16},{x:-20,y:1,z:23},{x:7,y:1,z:28},{x:34,y:1,z:22}])
    expect(allowed(recess), JSON.stringify(recess)).toBe(false);
  const rng=new Rng(20260913);
  for(let i=0;i<60;i++) {
    const point=findPickupSpawnPosition(rng,solid,[],30,allowed);
    expect(point).not.toBeNull();
    expect(allowed(point!)).toBe(true);
  }
});
