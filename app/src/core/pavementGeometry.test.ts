import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { KERB_HEIGHT, KERB_WIDTH, layPavement, RAMP_DEPTH, type PavementSpec } from '@threejs-shooter/shared';
import { pavementGeometry } from './pavementGeometry';

const piece = (minX: number, minZ: number, maxX: number, maxZ: number, i: number): PavementSpec => ({ id: `piece-${i}`, minX, minZ, maxX, maxZ });
const lay = (rectangles: [number, number, number, number][], dropped: [number, number, number][] = []) =>
  layPavement(rectangles.map((r, i) => piece(...r, i)), dropped.map(([x, z, width], i) => ({ id: `ramp-${i}`, x, z, width })));

/** An L with a yard in it, an island in that yard, and kerbs dropped on both sides of one arm. */
const busy = () => lay(
  [[0, 0, 40, 4], [0, 4, 4, 40], [36, 4, 40, 40], [0, 36, 40, 40], [15, 15, 25, 25], [50, 0, 60, 3]],
  [[20, 0, 3], [20, 4, 4], [10, 40, 2.5], [20, 15, 3]],
);

describe('pavement geometry', () => {
  it('is the height the game says it is, everywhere', () => {
    const pavement = busy();
    expect(pavement.unplaced).toEqual([]);
    const mesh = new THREE.Mesh(pavementGeometry(pavement), new THREE.MeshBasicMaterial());
    const down = new THREE.Vector3(0, -1, 0), ray = new THREE.Raycaster();
    const step = .37;
    for (let x = -.6; x < 61; x += step) for (let z = -.6; z < 41; z += step) {
      // Not on the kerb face itself: it leans by a centimetre.
      if ([-.05, .05].some(d => pavement.heightAt(x + d, z) === 0 !== (pavement.heightAt(x, z) === 0)
        || pavement.heightAt(x, z + d) === 0 !== (pavement.heightAt(x, z) === 0))) continue;
      ray.set(new THREE.Vector3(x, 5, z), down);
      const height = ray.intersectObject(mesh)[0]?.point.y ?? 0;
      expect(Math.abs(height - pavement.heightAt(x, z)), `${x.toFixed(2)}, ${z.toFixed(2)}`).toBeLessThan(.012);
    }
  });

  it('has no gaps along the seams between kerb, slabs and ramps', () => {
    const pavement = busy(), mesh = new THREE.Mesh(pavementGeometry(pavement), new THREE.MeshBasicMaterial());
    // The way the camera looks.
    const look = new THREE.Vector3(-39, -29.2 * Math.SQRT2, -39).normalize(), ray = new THREE.Raycaster();
    for (const { edges } of pavement.loops) for (const { from, to, along, inward } of edges) {
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      for (const depth of [KERB_WIDTH, RAMP_DEPTH]) for (let at = 0; at <= length; at += .05) {
        const x = from.x + along.x * at + inward.x * depth, z = from.z + along.z * at + inward.z * depth;
        const seam = new THREE.Vector3(x, pavement.heightAt(x, z), z);
        ray.set(seam.clone().addScaledVector(look, -10), look);
        const hit = ray.intersectObject(mesh)[0];
        expect(hit, `${x.toFixed(2)}, ${z.toFixed(2)}`).toBeDefined();
        expect(hit.distance).toBeLessThan(10.02);
      }
    }
  });

  it('faces up or outwards, never down', () => {
    const { attributes: { normal } } = pavementGeometry(busy());
    for (let i = 0; i < normal.count; i++) {
      expect(normal.getY(i)).toBeGreaterThanOrEqual(0);
      expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 4);
    }
  });

  it('joins two pieces into exactly the mesh of one', () => {
    const one = pavementGeometry(lay([[0, 0, 30, 4]])), two = pavementGeometry(lay([[0, 0, 11, 4], [11, 0, 30, 4]]));
    expect([...two.attributes.position.array]).toEqual([...one.attributes.position.array]);
    one.computeBoundingBox();
    expect(one.boundingBox!.max.y).toBeCloseTo(KERB_HEIGHT);
  });
});
