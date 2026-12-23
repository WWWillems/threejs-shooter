import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { propBoxes, type PropType } from '@threejs-shooter/shared';

const VEHICLES = ['sedan', 'minivan', 'minibus'] as const satisfies readonly PropType[];
for (const name of ['bank','pawn-store','stairs','shipping-container','sedan','minivan','minibus','signpost','tarp-crates','roadblock','concrete-wall','graffiti-wall','pallet']) {
  it(`loads ${name} as a bounded static asset`,async()=>{
    const bytes=readFileSync(new URL(`../../public/models/noir-${name}.glb`,import.meta.url));
    const asset=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
    let triangles=0,primitives=0;
    asset.scene.traverse(o=>{if(o instanceof THREE.Mesh){primitives++;triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;expect(o.geometry.attributes.uv).toBeDefined();
      // A second set means the default per-face UVs came first, stretching one brick tile over a whole wall.
      expect(o.geometry.attributes.uv1).toBeUndefined();}});
    expect(primitives).toBeLessThanOrEqual(8);expect(triangles).toBeLessThan(VEHICLES.some(v=>v===name)?8500:6000);
    const bounds=new THREE.Box3().setFromObject(asset.scene);
    expect(bounds.min.y).toBeGreaterThan(-.2);expect(bounds.getSize(new THREE.Vector3()).length()).toBeLessThan(20);
    expect(bytes.byteLength).toBeLessThan(600000);
  });
}

for (const name of VEHICLES) {
  it(`fits ${name} in the box that players and bullets collide with`, async () => {
    const bytes = readFileSync(new URL(`../../public/models/noir-${name}.glb`, import.meta.url));
    const asset = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const model = new THREE.Box3().setFromObject(asset.scene);
    const [box] = propBoxes({ id: name, type: name, position: { x: 0, y: 0, z: 0 }, rotation: 0, scale: 1 });
    expect(model.min.y).toBeCloseTo(0, 1);
    // Not much smaller either, or shots would stop in thin air.
    for (const axis of ['y', 'z'] as const) {
      expect(model.max[axis], axis).toBeLessThanOrEqual(box.max[axis] + .01);
      expect(model.max[axis], axis).toBeGreaterThan(box.max[axis] - .1);
    }
    // Only the mirrors stick out sideways.
    expect(model.max.x).toBeLessThan(box.max.x + .15);
    const materials: string[] = [];
    asset.scene.traverse(o => { if (o instanceof THREE.Mesh) materials.push(o.material.name); });
    expect(materials.sort()).toEqual(['noir-vehicle-lamps', 'noir-vehicles']);
  });
}
