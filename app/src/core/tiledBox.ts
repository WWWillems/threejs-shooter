import * as THREE from 'three';

/** Metres covered by one repeat of a building texture, as in the Blender scripts. */
export const BRICK_TILE = 2.4;
export const CONCRETE_TILE = 3;

/** A box whose texture keeps its real-world size on every face, whatever the box's size. */
export function tiledBox(size: THREE.Vector3, metresPerTile: number): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(size.x, size.y, size.z);
  const uv = geometry.attributes.uv;
  // Face order of BoxGeometry: +x, -x, +y, -y, +z, -z, four vertices each.
  const faces = [[size.z, size.y], [size.z, size.y], [size.x, size.z], [size.x, size.z], [size.x, size.y], [size.x, size.y]];
  faces.forEach(([width, height], face) => {
    for (let i = face * 4; i < face * 4 + 4; i++) {
      uv.setXY(i, uv.getX(i) * width / metresPerTile, uv.getY(i) * height / metresPerTile);
    }
  });
  return geometry;
}
