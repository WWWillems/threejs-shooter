import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { batchStaticScenery } from './StaticBatches';

describe('static scenery batching', () => {
  it('preserves world-space bounds and triangle count with transformed parents', () => {
    const scene = new THREE.Scene(), parent = new THREE.Group();
    parent.userData.staticScenery = true; parent.position.set(2, 1, 3); parent.rotation.y = .4;
    parent.scale.setScalar(1.5); scene.add(parent);
    const material = new THREE.MeshStandardMaterial();
    for (const x of [0, 2]) { const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material); mesh.position.x = x; mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh); }
    const before = new THREE.Box3().setFromObject(scene);
    expect(batchStaticScenery(scene)).toBe(1);
    const after = new THREE.Box3().setFromObject(scene);
    expect(before.min.distanceTo(after.min)).toBeLessThan(.00001);
    expect(before.max.distanceTo(after.max)).toBeLessThan(.00001);
    const batch = scene.getObjectByName('Static scenery cell') as THREE.Mesh;
    expect(batch.geometry.index!.count / 3).toBe(24);
    expect(batch.castShadow && batch.receiveShadow).toBe(true);
    expect(batch.material).toBe(material);
  });
  it('leaves interactive, animated and transparent objects untouched', () => {
    const scene = new THREE.Scene(), material = new THREE.MeshStandardMaterial();
    const dynamic = new THREE.Mesh(new THREE.BoxGeometry(), material); scene.add(dynamic);
    const animated = new THREE.Mesh(new THREE.BoxGeometry(), material); animated.userData.staticScenery = true;
    animated.onBeforeRender = () => {}; scene.add(animated);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({transparent:true}));
    glass.userData.staticScenery = true; scene.add(glass);
    expect(batchStaticScenery(scene)).toBe(0);
    expect(scene.children).toEqual([dynamic, animated, glass]);
  });
  it('keeps distant scenery in separate cullable cells', () => {
    const scene = new THREE.Scene(), material = new THREE.MeshStandardMaterial();
    for (const x of [1, 2, 49, 50]) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
      mesh.userData.staticScenery = true; mesh.position.x = x; scene.add(mesh);
    }
    expect(batchStaticScenery(scene)).toBe(2);
    expect(scene.children).toHaveLength(2);
    for (const object of scene.children) expect((object as THREE.Mesh).geometry.boundingSphere!.radius).toBeLessThan(2);
  });
});
