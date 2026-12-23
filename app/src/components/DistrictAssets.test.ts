import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
for (const name of ['bank','pawn-store','stairs','shipping-container','sedan','minivan','minibus','signpost','tarp-crates','roadblock','concrete-wall','graffiti-wall','pallet']) {
  it(`loads ${name} as a bounded static asset`,async()=>{
    const bytes=readFileSync(new URL(`../../public/models/noir-${name}.glb`,import.meta.url));
    const asset=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
    let triangles=0,primitives=0;
    asset.scene.traverse(o=>{if(o instanceof THREE.Mesh){primitives++;triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;expect(o.geometry.attributes.uv).toBeDefined();}});
    expect(primitives).toBeLessThanOrEqual(8);expect(triangles).toBeLessThan(6000);
    const bounds=new THREE.Box3().setFromObject(asset.scene);
    expect(bounds.min.y).toBeGreaterThan(-.2);expect(bounds.getSize(new THREE.Vector3()).length()).toBeLessThan(20);
    expect(bytes.byteLength).toBeLessThan(600000);
  });
}
