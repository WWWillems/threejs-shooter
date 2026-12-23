import * as THREE from 'three';

/** A flat rectangle in the world, seen from the side it faces. */
export interface Quad {
  centre: THREE.Vector3;
  /** Unit vectors towards the picture's right and top edge. */
  right: THREE.Vector3;
  up: THREE.Vector3;
  size: readonly [width: number, height: number];
  /** Left, bottom, right and top edge in the texture. */
  uv: readonly number[];
  /** Multiplies the picture; what it stands for is up to the material. */
  tint?: readonly [number, number, number];
}

/** Many flat pictures as one mesh, so a street full of them costs one draw call. */
export function quadSheet(quads: readonly Quad[], material: THREE.Material): THREE.Mesh {
  const positions = new Float32Array(quads.length * 12), normals = new Float32Array(quads.length * 12);
  const uvs = new Float32Array(quads.length * 8), tints = new Float32Array(quads.length * 12);
  const index: number[] = [];
  const corner = new THREE.Vector3(), normal = new THREE.Vector3();
  quads.forEach(({ centre, right, up, size: [width, height], uv: [left, bottom, far, top], tint = [1, 1, 1] }, q) => {
    normal.crossVectors(right, up);
    [[-.5, -.5, left, bottom], [.5, -.5, far, bottom], [.5, .5, far, top], [-.5, .5, left, top]].forEach(([x, y, u, v], c) => {
      const i = q * 4 + c;
      corner.copy(centre).addScaledVector(right, x * width).addScaledVector(up, y * height).toArray(positions, i * 3);
      normal.toArray(normals, i * 3);
      uvs.set([u, v], i * 2);
      tints.set(tint, i * 3);
    });
    const first = q * 4;
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(tints, 3));
  geometry.setIndex(index);
  return new THREE.Mesh(geometry, material);
}
