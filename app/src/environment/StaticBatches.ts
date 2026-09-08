import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Merge only explicitly immutable scenery, by material and spatial cell.
 * Small cells retain useful main-camera/reflection/shadow frustum culling.
 * Animated, transparent and interactive meshes keep their original ownership.
 */
export function batchStaticScenery(scene: THREE.Scene): number {
  scene.updateMatrixWorld(true);
  const buckets = new Map<string, THREE.Mesh[]>();
  const position = new THREE.Vector3();
  const emptyCallback = THREE.Object3D.prototype.onBeforeRender;
  const visit = (object: THREE.Object3D, immutable = false): void => {
    if (!object.visible) return;
    immutable ||= object.userData.staticScenery === true;
    if (immutable && object instanceof THREE.Mesh && !(object instanceof THREE.SkinnedMesh)
      && !(object instanceof THREE.InstancedMesh) && !Array.isArray(object.material)
      && !object.material.transparent && object.onBeforeRender === emptyCallback
      && !object.morphTargetInfluences) {
      object.getWorldPosition(position);
      const geometry = object.geometry;
      const layout = Object.keys(geometry.attributes).sort().map(k => `${k}:${geometry.attributes[k].itemSize}:${geometry.attributes[k].normalized}`).join(',');
      const key = `${Math.floor(position.x/12)},${Math.floor(position.z/12)}:${object.material.uuid}:${object.castShadow}:${object.receiveShadow}:${object.renderOrder}:${object.layers.mask}:${layout}:${!!geometry.index}`;
      const bucket = buckets.get(key) ?? []; bucket.push(object); buckets.set(key, bucket);
    }
    for (const child of object.children) visit(child, immutable);
  };
  visit(scene);
  let saved = 0;
  for (const meshes of buckets.values()) {
    if (meshes.length < 2) continue;
    const geometries = meshes.map(mesh => mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
    const merged = mergeGeometries(geometries, false);
    for (const geometry of geometries) geometry.dispose();
    if (!merged) continue;
    merged.computeBoundingBox(); merged.computeBoundingSphere();
    const first = meshes[0], batch = new THREE.Mesh(merged, first.material);
    batch.name = 'Static scenery cell';
    batch.castShadow = first.castShadow; batch.receiveShadow = first.receiveShadow;
    batch.renderOrder = first.renderOrder; batch.layers.mask = first.layers.mask;
    batch.matrixAutoUpdate = false;
    scene.add(batch);
    // Shared source geometry/materials stay alive for other instances/editor use.
    for (const mesh of meshes) mesh.removeFromParent();
    saved += meshes.length - 1;
  }
  return saved;
}
