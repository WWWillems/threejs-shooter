import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseLevelDocument, mapFromLevel } from './level';
import { propBoxes } from './props';
import { aabbContains } from './aabb';
const level = JSON.parse(readFileSync(new URL('../../levels/default.json', import.meta.url), 'utf8'));
describe('Riverton district', () => {
  it('compiles new landmarks and cover into shared collision with clear spawns', () => {
    const map = mapFromLevel(parseLevelDocument(level));
    for (const kind of ['bank','pawn-store','stairs','shipping-container','sedan','minivan','minibus','signpost','pallet','tarp-crates','roadblock','concrete-wall','graffiti-wall'])
      expect(map.props.some(p => p.type === kind)).toBe(true);
    const boxes = map.props.flatMap(propBoxes);
    for (const spawn of map.spawnPoints) expect(boxes.some(b => aabbContains(b, spawn.position))).toBe(false);
  });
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
