import { expect, it } from 'vitest';
import * as THREE from 'three';
import { instanceCrate } from './CrateInstances';

it('keeps damage, destruction and restore independent across instances, including buffer growth', () => {
  const scene = new THREE.Scene(), geometry = new THREE.BoxGeometry();
  const crates = Array.from({length: 20}, (_, i) => {
    const root = new THREE.Group(); root.position.x = i * .1; scene.add(root);
    const material = new THREE.MeshStandardMaterial({color: 0x997744});
    const mesh = new THREE.Mesh(geometry, material); root.add(mesh);
    const state = { dead: false };
    const sync = instanceCrate(scene, root, () => state.dead);
    return { root, mesh, state, sync };
  });
  const batches = scene.children.filter(o => o instanceof THREE.InstancedMesh) as THREE.InstancedMesh[];
  expect(batches).toHaveLength(1);
  const batch = batches[0]; expect(batch.count).toBe(20);
  const color = new THREE.Color(), original = crates[1].mesh.material.color.clone();
  crates[0].mesh.material.color.multiplyScalar(.7); crates[0].sync();
  batch.getColorAt(0,color); expect(color.r).toBeCloseTo(original.r * .7);
  batch.getColorAt(1,color); expect(color.r).toBeCloseTo(original.r);
  const matrix = new THREE.Matrix4();
  crates[0].state.dead = true; scene.remove(crates[0].root); crates[0].sync();
  batch.getMatrixAt(0,matrix); expect(matrix.determinant()).toBe(0);
  batch.getMatrixAt(1,matrix); expect(matrix.determinant()).toBeCloseTo(1);
  crates[0].state.dead = false; scene.add(crates[0].root); crates[0].sync();
  batch.getMatrixAt(0,matrix); expect(matrix.determinant()).toBeCloseTo(1);
  expect(crates.every(c => !c.mesh.visible)).toBe(true);
});
