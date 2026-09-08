import * as THREE from 'three';

type Part = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
interface Batch { mesh: THREE.InstancedMesh; capacity: number; }
const pools = new WeakMap<THREE.Scene, Map<string, Batch>>();

/** Event-driven instance buffers: no crate render loop or per-frame matrix copying.
 * The original groups remain the gameplay handles; each crate owns buffer slots.
 */
export function instanceCrate(scene: THREE.Scene, root: THREE.Group, destroyed: () => boolean): () => void {
  let pool = pools.get(scene);
  if (!pool) { pool = new Map(); pools.set(scene, pool); }
  root.updateWorldMatrix(true, true);
  const parts: { source: Part; batch: Batch; index: number }[] = [];
  const position = root.getWorldPosition(new THREE.Vector3());
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
    const source = object as Part;
    const key = `${Math.floor(position.x/12)},${Math.floor(position.z/12)}:${source.geometry.uuid}:${source.material.name}`;
    let batch = pool!.get(key);
    if (!batch) {
      const material = source.material.clone(); material.color.set(0xffffff);
      const mesh = new THREE.InstancedMesh(source.geometry, material, 16);
      mesh.name = 'Crate instances'; mesh.count = 0;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      batch = { mesh, capacity: 16 }; pool!.set(key, batch); scene.add(mesh);
    }
    if (batch.mesh.count === batch.capacity) {
      const old = batch.mesh;
      batch.capacity *= 2;
      const mesh = new THREE.InstancedMesh(old.geometry, old.material, batch.capacity);
      mesh.name = old.name; mesh.castShadow = mesh.receiveShadow = true; mesh.count = old.count;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const matrix = new THREE.Matrix4(), color = new THREE.Color();
      for (let i = 0; i < old.count; i++) {
        old.getMatrixAt(i, matrix); mesh.setMatrixAt(i, matrix);
        old.getColorAt(i, color); mesh.setColorAt(i, color);
      }
      old.removeFromParent(); old.dispose(); scene.add(mesh); batch.mesh = mesh;
    }
    parts.push({ source, batch, index: batch.mesh.count++ });
    source.visible = false;
  });
  const matrix = new THREE.Matrix4(), zero = new THREE.Vector3(0,0,0);
  const sync = () => {
    root.updateWorldMatrix(true, true);
    for (const { source, batch, index } of parts) {
      matrix.copy(source.matrixWorld);
      if (destroyed()) matrix.scale(zero);
      batch.mesh.setMatrixAt(index, matrix);
      batch.mesh.setColorAt(index, source.material.color);
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.mesh.instanceColor!.needsUpdate = true;
      batch.mesh.computeBoundingSphere();
    }
  };
  sync();
  return sync;
}
