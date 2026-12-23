import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { mapFromLevel, parseLevelDocument, solidColliders, type AABB } from '@threejs-shooter/shared';
import { panesOf } from './litWindows';
import { PAINTED, POSTERS, SIGNS, WALL_LIGHTS } from './rivertonDressing';
import { streetArt, windowArt } from './streetAtlas';
import { dressingLight } from './StreetDressing';

const map = mapFromLevel(parseLevelDocument(JSON.parse(readFileSync(new URL('../../../shared/levels/default.json', import.meta.url), 'utf8'))));
const boxes = new Map(solidColliders(map).map(({ box, tag }): [string, AABB] => [tag.id.replace(/:0$/, ''), box]));
/** Half the length of the wall something is on, and its height. */
const wall = ({ on, side }: { on: string; side: 'south' | 'east' }) => {
  const { min, max } = boxes.get(on)!;
  return { half: (side === 'south' ? max.x - min.x : max.z - min.z) / 2, top: max.y };
};

describe('dressing of Riverton', () => {
  it('only hangs things on objects the level has', () => {
    const missing = [...PAINTED, ...POSTERS, ...SIGNS, ...WALL_LIGHTS].filter(({ on }) => !boxes.has(on)).map(({ on }) => on);
    expect(missing).toEqual([]);
  });

  it('keeps pictures inside the walls they are on', () => {
    const pictures = [
      ...PAINTED.map(p => ({ ...p, width: streetArt(p.art).size[0] * (p.scale ?? 1), tall: streetArt(p.art).size[1] * (p.scale ?? 1) })),
      ...POSTERS.map(p => ({ ...p, art: 'posters', width: p.count * .8, tall: 1.04 })),
    ];
    for (const { on, side, art, along = 0, height, width, tall } of pictures) {
      const { half, top } = wall({ on, side });
      const where = `${art} on ${on}`;
      expect(Math.abs(along) + width / 2, where).toBeLessThanOrEqual(half + .05);
      expect(height + tall / 2, where).toBeLessThanOrEqual(top + .05);
      expect(height - tall / 2, where).toBeGreaterThanOrEqual(-.05);
    }
  });

  it('has nothing solid-looking within reach of a player', () => {
    // No collision backs any of this up, so it has to hang overhead or lie flat.
    for (const { height, on } of WALL_LIGHTS) expect(height, on).toBeGreaterThan(2.3);
    for (const { art, width, height, off = .17 } of SIGNS) {
      const bottom = height - width / windowArt(art).aspect / 2;
      expect(bottom > 2 || off < .1, art).toBe(true);
    }
  });

  it('lights the street from outside the buildings', () => {
    const { lamps, panels } = dressingLight(map);
    expect(lamps).toHaveLength(WALL_LIGHTS.length);
    expect(panels).toHaveLength(SIGNS.length);
    for (const { position: { x, y, z } } of [...lamps, ...panels]) {
      const inside = [...boxes.values()].some(({ min, max }) => x > min.x && x < max.x && z > min.z && z < max.z && y > min.y && y < max.y);
      expect(inside, `${x}, ${y}, ${z}`).toBe(false);
    }
  });
});

describe('lit windows', () => {
  const glass = /^(district-window|smoked-window-glass|smoked-glass)/;
  for (const kind of ['bank', 'pawn-store', 'tenement', 'warehouse', 'shop']) {
    it(`lie just in front of the glass of the ${kind} model`, async () => {
      const bytes = readFileSync(new URL(`../../public/models/noir-${kind}.glb`, import.meta.url));
      const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
      scene.updateMatrixWorld(true);
      const panes: THREE.Mesh[] = [];
      scene.traverse(object => { if (object instanceof THREE.Mesh && glass.test((object.material as THREE.Material).name)) panes.push(object); });
      const windows = panesOf(kind, { position: { x: 0, y: 0, z: 0 } });
      expect(windows.length).toBeGreaterThan(1);
      for (const { centre, right } of windows) {
        const out = new THREE.Vector3().crossVectors(right, THREE.Object3D.DEFAULT_UP);
        // Beside the middle, where many windows have a glazing bar.
        const from = centre.clone().addScaledVector(right, .2).addScaledVector(out, .001);
        const [hit] = new THREE.Raycaster(from, out.negate(), 0, .1).intersectObjects(panes, false);
        expect(hit, `${kind} window at ${centre.toArray().map(n => n.toFixed(2))}`).toBeDefined();
      }
    });
  }
});
