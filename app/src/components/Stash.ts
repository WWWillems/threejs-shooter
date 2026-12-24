import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const LENGTH = 1.3, DEPTH = .7, HEIGHT = .4, WALL = .05;
/** How far the lid is thrown open, radians past upright. */
const LID_LEAN = .32;

const slab = (width: number, height: number, depth: number, x: number, y: number, z: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(width, height, depth).translate(x, y, z);

/** On the opened lid: `up` along it from the hinge, `out` from its inside. */
const onLid = (geometry: THREE.BufferGeometry): THREE.BufferGeometry =>
  geometry.rotateX(-LID_LEAN).translate(0, HEIGHT, -DEPTH / 2);

/** An open steel weapons case, lid towards -Z. What is in it floats over it as a pickup. */
export function createStash(): THREE.Group {
  const steel = new THREE.MeshStandardMaterial({ color: 0x6b7654, roughness: .55, metalness: .15 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xa8976a, roughness: .5, metalness: .3 });
  const lining = new THREE.MeshStandardMaterial({ color: 0x4a2a22, roughness: 1 });
  const lamp = new THREE.MeshBasicMaterial({ color: 0xffc27a });
  const side = DEPTH / 2 - WALL / 2, end = LENGTH / 2 - WALL / 2;
  const parts: [THREE.Material, THREE.BufferGeometry[]][] = [
    [steel, [
      slab(LENGTH, WALL, DEPTH, 0, .06 + WALL / 2, 0),
      slab(LENGTH, HEIGHT - .06, WALL, 0, (HEIGHT + .06) / 2, side), slab(LENGTH, HEIGHT - .06, WALL, 0, (HEIGHT + .06) / 2, -side),
      slab(WALL, HEIGHT - .06, DEPTH, end, (HEIGHT + .06) / 2, 0), slab(WALL, HEIGHT - .06, DEPTH, -end, (HEIGHT + .06) / 2, 0),
      onLid(slab(LENGTH, DEPTH, WALL, 0, DEPTH / 2, 0)),
    ]],
    [trim, [
      ...[-1, 1].flatMap(x => [-1, 1].map(z => slab(.1, HEIGHT + .02, .1, x * (LENGTH / 2 - .04), HEIGHT / 2 + .01, z * (DEPTH / 2 - .04)))),
      ...[-.32, .32].map(x => slab(.12, .14, .03, x, HEIGHT - .09, DEPTH / 2 + .015)),
      ...[-1, 1].map(x => onLid(slab(.07, DEPTH + .02, .09, x * (LENGTH / 2 - .03), DEPTH / 2, 0))),
    ]],
    [lining, [slab(LENGTH - .1, .02, DEPTH - .1, 0, .2, 0), onLid(slab(LENGTH - .16, DEPTH - .1, .02, 0, DEPTH / 2, WALL / 2 + .01))]],
    [lamp, [onLid(slab(LENGTH - .4, .03, .03, 0, DEPTH - .1, WALL / 2 + .03))]],
  ];
  const group = new THREE.Group();
  for (const [material, geometries] of parts) {
    const mesh = new THREE.Mesh(mergeGeometries(geometries), material);
    mesh.castShadow = mesh.receiveShadow = material !== lamp;
    group.add(mesh);
  }
  return group;
}
